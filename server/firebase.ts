import path from 'path';
import fs from 'fs';
import { FirebaseConnectionStatus } from '../src/types';

export type StorageMode = 'local' | 'firebase';

class FirebaseService {
  private app: any = null;
  private db: any = null;
  private bucket: any = null;
  private initialized = false;
  private lastError: string | null = null;
  private lastSyncError: string | null = null;
  private authMode: 'SERVICE_ACCOUNT' | 'APPLET_CONFIG' | 'EMULATOR_LOCAL' | 'OFFLINE' = 'OFFLINE';
  private storageMode: StorageMode = 'local';
  private firestoreStatus: 'OPERACIONAL' | 'INDISPONIVEL' | 'DESATIVADO' | 'ERRO_PERMISSAO' = 'DESATIVADO';
  private storageStatus: 'OPERACIONAL' | 'INDISPONIVEL' | 'DESATIVADO' | 'BUCKET_INEXISTENTE' = 'DESATIVADO';
  private localFallbackStatus: 'ATIVO' | 'STANDBY' | 'FALHA' = 'ATIVO';

  constructor() {
    this.refreshMode();
  }

  /**
   * Determine current STORAGE_MODE:
   * Defaults strictly to 'local'.
   */
  public getStorageMode(): StorageMode {
    const envMode = (process.env.STORAGE_MODE || 'local').trim().toLowerCase();
    return envMode === 'firebase' ? 'firebase' : 'local';
  }

  public setLastSyncError(error: string | null) {
    this.lastSyncError = error;
  }

  public getLastSyncError(): string | null {
    return this.lastSyncError;
  }

  /**
   * Refresh mode according to process.env.STORAGE_MODE.
   *
   * 1. Se STORAGE_MODE=local:
   *  - NÃO inicializa o Firebase Admin;
   *  - NÃO valida nem exige credenciais do Firebase;
   *  - NÃO solicita credenciais do Firebase;
   *  - Status: STORAGE_MODE=LOCAL, Firebase=DESATIVADO, Storage local=ATIVO.
   *
   * 2. Se STORAGE_MODE=firebase:
   *  - Exige credenciais no ambiente (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_STORAGE_BUCKET);
   *  - Se ausentes, reporta erro claro sem quebrar a aplicação;
   *  - Se presentes, inicializa e valida Firestore e Cloud Storage.
   */
  public refreshMode() {
    this.storageMode = this.getStorageMode();

    if (this.storageMode === 'local') {
      // Isolamento total: nenhuma credencial verificada ou exigida
      this.initialized = false;
      this.db = null;
      this.bucket = null;
      this.app = null;
      this.authMode = 'OFFLINE';
      this.firestoreStatus = 'DESATIVADO';
      this.storageStatus = 'DESATIVADO';
      this.localFallbackStatus = 'ATIVO';
      this.lastError = null;
      this.lastSyncError = null;
      return;
    }

    // Apenas quando STORAGE_MODE=firebase:
    this.initFirebase();
  }

  private async initFirebase() {
    const envProjectId = process.env.FIREBASE_PROJECT_ID;
    const envClientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const envPrivateKey = process.env.FIREBASE_PRIVATE_KEY;
    const envBucket = process.env.FIREBASE_STORAGE_BUCKET;

    // Validação estrita de credenciais apenas quando STORAGE_MODE=firebase
    const missing: string[] = [];
    if (!envProjectId) missing.push('FIREBASE_PROJECT_ID');
    if (!envClientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
    if (!envPrivateKey) missing.push('FIREBASE_PRIVATE_KEY');
    if (!envBucket) missing.push('FIREBASE_STORAGE_BUCKET');

    if (missing.length > 0) {
      this.initialized = false;
      this.authMode = 'OFFLINE';
      this.firestoreStatus = 'INDISPONIVEL';
      this.storageStatus = 'INDISPONIVEL';
      this.localFallbackStatus = 'ATIVO';
      this.lastError = `Modo Firebase ativo, mas credenciais obrigatórias estão ausentes no ambiente (.env): ${missing.join(', ')}.`;
      return;
    }

    try {
      // Carregamento dinâmico lazy do Firebase Admin para não afetar o modo local
      const { initializeApp, getApps, cert } = await import('firebase-admin/app');
      const { getFirestore } = await import('firebase-admin/firestore');
      const { getStorage } = await import('firebase-admin/storage');

      const existingApps = getApps();
      if (existingApps.length > 0) {
        this.app = existingApps[0]!;
      } else {
        const formattedPrivateKey = envPrivateKey!.replace(/\\n/g, '\n');
        this.app = initializeApp({
          credential: cert({
            projectId: envProjectId!,
            clientEmail: envClientEmail!,
            privateKey: formattedPrivateKey,
          }),
          storageBucket: envBucket,
          projectId: envProjectId,
        });
      }

      this.authMode = 'SERVICE_ACCOUNT';
      this.db = getFirestore(this.app);
      this.db.settings({ ignoreUndefinedProperties: true });
      this.bucket = getStorage(this.app).bucket();

      this.initialized = true;
      this.firestoreStatus = 'OPERACIONAL';
      this.storageStatus = 'OPERACIONAL';
      this.localFallbackStatus = 'ATIVO';
      this.lastError = null;
    } catch (err: any) {
      this.lastError = `Erro ao inicializar Firebase Admin: ${err?.message || String(err)}`;
      this.initialized = false;
      this.authMode = 'OFFLINE';
      this.firestoreStatus = 'INDISPONIVEL';
      this.storageStatus = 'INDISPONIVEL';
      this.localFallbackStatus = 'ATIVO';
    }
  }

  /**
   * Pre-flight connectivity check (somente executado quando STORAGE_MODE=firebase)
   */
  public async testFirebaseConnectivity(): Promise<{
    success: boolean;
    firestoreOk: boolean;
    storageOk: boolean;
    errors: string[];
  }> {
    const errors: string[] = [];
    let firestoreOk = false;
    let storageOk = false;

    if (this.storageMode !== 'firebase') {
      return {
        success: false,
        firestoreOk: false,
        storageOk: false,
        errors: ['STORAGE_MODE está definido como local. Firebase desativado por configuração.'],
      };
    }

    if (!this.initialized || !this.app || !this.db) {
      return {
        success: false,
        firestoreOk: false,
        storageOk: false,
        errors: [this.lastError || 'Firebase Admin não inicializado por ausência de credenciais.'],
      };
    }

    // 1. Test Firestore
    const testDocPath = 'healthchecks/connectivity_test';
    try {
      await this.db.doc(testDocPath).set({
        ping: true,
        checkedAt: new Date().toISOString(),
      });
      const snap = await this.db.doc(testDocPath).get();
      if (snap.exists) {
        firestoreOk = true;
        this.firestoreStatus = 'OPERACIONAL';
      }
      await this.db.doc(testDocPath).delete().catch(() => {});
    } catch (err: any) {
      const msg = err?.message || String(err);
      errors.push(`Firestore: ${msg}`);
      if (msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions')) {
        this.firestoreStatus = 'ERRO_PERMISSAO';
      } else {
        this.firestoreStatus = 'INDISPONIVEL';
      }
    }

    // 2. Test Storage
    if (this.bucket) {
      try {
        const testFile = 'healthchecks/test_ping.txt';
        const [exists] = await this.bucket.exists();
        if (!exists) {
          this.storageStatus = 'BUCKET_INEXISTENTE';
          errors.push(`Storage: Bucket '${this.bucket.name}' não existe ou não está acessível.`);
        } else {
          const file = this.bucket.file(testFile);
          await file.save(Buffer.from('ping'), { resumable: false });
          storageOk = true;
          this.storageStatus = 'OPERACIONAL';
          await file.delete({ ignoreNotFound: true }).catch(() => {});
        }
      } catch (err: any) {
        const msg = err?.message || String(err);
        errors.push(`Storage: ${msg}`);
        this.storageStatus = msg.includes('does not exist') ? 'BUCKET_INEXISTENTE' : 'INDISPONIVEL';
      }
    } else {
      errors.push('Storage: Bucket não configurado.');
      this.storageStatus = 'INDISPONIVEL';
    }

    const success = firestoreOk && storageOk;
    if (!success) {
      this.lastSyncError = errors.join(' | ');
    } else {
      this.lastSyncError = null;
    }

    return {
      success,
      firestoreOk,
      storageOk,
      errors,
    };
  }

  public isAvailable(): boolean {
    return this.storageMode === 'firebase' && this.initialized && !!this.db;
  }

  public getFirestore(): any {
    if (this.storageMode !== 'firebase') return null;
    return this.db;
  }

  public getStorageBucket(): any {
    if (this.storageMode !== 'firebase') return null;
    return this.bucket;
  }

  public getStatus(counts?: { documents: number; groups: number; logs: number; exports: number }): FirebaseConnectionStatus {
    const currentMode = this.getStorageMode();
    const isLocal = currentMode === 'local';

    let fbProjectId: string | null = null;
    let fbBucket: string | null = null;
    if (!isLocal) {
      fbProjectId = process.env.FIREBASE_PROJECT_ID || null;
      fbBucket = process.env.FIREBASE_STORAGE_BUCKET || null;
    }

    return {
      storageMode: isLocal ? 'LOCAL' : 'FIREBASE',
      firebaseStatus: isLocal ? 'DESATIVADO' : (this.initialized ? 'OPERACIONAL' : 'INDISPONIVEL'),
      storageLocal: 'ATIVO',
      initialized: !isLocal && this.initialized,
      projectId: fbProjectId,
      authMode: isLocal ? 'OFFLINE' : this.authMode,
      firestoreConnected: !isLocal && !!this.db && this.firestoreStatus === 'OPERACIONAL',
      storageConnected: !isLocal && !!this.bucket && this.storageStatus === 'OPERACIONAL',
      storageBucket: fbBucket,
      firestoreStatus: isLocal ? 'DESATIVADO' : this.firestoreStatus,
      storageStatus: isLocal ? 'DESATIVADO' : this.storageStatus,
      localFallbackStatus: 'ATIVO',
      lastError: isLocal ? null : this.lastError,
      lastSyncError: isLocal ? null : this.lastSyncError,
      collections: {
        documentsCount: counts?.documents || 0,
        groupsCount: counts?.groups || 0,
        logsCount: counts?.logs || 0,
        exportsCount: counts?.exports || 0,
      },
    };
  }

  /**
   * Uploads a raw buffer to Cloud Storage for Firebase ONLY when STORAGE_MODE=firebase.
   */
  public async uploadToStorage(
    storagePath: string,
    buffer: Buffer,
    contentType: string,
    metadata?: Record<string, string>
  ): Promise<{ success: boolean; path: string; error?: string }> {
    if (this.storageMode !== 'firebase' || !this.bucket) {
      return { success: false, path: storagePath, error: 'Cloud Storage desativado no modo local.' };
    }

    try {
      const file = this.bucket.file(storagePath);
      await file.save(buffer, {
        metadata: {
          contentType,
          metadata: metadata || {},
        },
        resumable: false,
      });

      this.lastSyncError = null;
      return { success: true, path: storagePath };
    } catch (err: any) {
      const msg = err?.message || String(err);
      this.lastSyncError = msg;
      return { success: false, path: storagePath, error: msg };
    }
  }

  /**
   * Downloads a buffer from Cloud Storage for Firebase
   */
  public async downloadFromStorage(storagePath: string): Promise<{ success: boolean; buffer?: Buffer; error?: string }> {
    if (this.storageMode !== 'firebase' || !this.bucket) {
      return { success: false, error: 'Cloud Storage desativado no modo local.' };
    }

    try {
      const file = this.bucket.file(storagePath);
      const [buffer] = await file.download();
      return { success: true, buffer };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  }

  /**
   * Deletes a file from Cloud Storage for Firebase
   */
  public async deleteFromStorage(storagePath: string): Promise<{ success: boolean; error?: string }> {
    if (this.storageMode !== 'firebase' || !this.bucket) {
      return { success: true }; // Sem ação no modo local
    }

    try {
      const file = this.bucket.file(storagePath);
      await file.delete({ ignoreNotFound: true });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  }
}

export const firebaseService = new FirebaseService();
