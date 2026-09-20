import {
  DocumentRecord,
  WhitelistGroup,
  CaptureLogEntry,
  ExportPackageRecord,
  AgentStatusInfo,
} from '../../src/types';
import { DatabaseAdapter } from './interfaces';
import { LocalDatabaseAdapter } from './LocalDatabaseAdapter';
import { firebaseService } from '../firebase';

export class FirebaseDatabaseAdapter extends LocalDatabaseAdapter implements DatabaseAdapter {
  public override readonly mode: 'local' | 'firebase' = 'firebase';

  constructor() {
    super();
    this.syncInitialGroupsToFirestore();
  }

  private async syncInitialGroupsToFirestore() {
    const firestore = firebaseService.getFirestore();
    if (!firestore) return;
    try {
      const batch = firestore.batch();
      for (const group of this.data.groups) {
        const ref = firestore.collection('groups').doc(group.id);
        batch.set(ref, group, { merge: true });
      }
      await batch.commit();
    } catch {
      // Non-blocking sync
    }
  }

  public override async insertDocument(doc: DocumentRecord): Promise<void> {
    await super.insertDocument(doc);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('documents').doc(doc.id).set(doc);
        const group = this.data.groups.find((g) => g.id === doc.groupId || g.name === doc.groupName);
        if (group) {
          await firestore.collection('groups').doc(group.id).set(group, { merge: true });
        }
      } catch (cloudErr) {
        console.warn(`[FirebaseDatabaseAdapter] Erro ao sincronizar documento ${doc.id} no Firestore:`, cloudErr);
      }
    }
  }

  public override async updateDocument(
    id: string,
    updates: Partial<DocumentRecord>
  ): Promise<DocumentRecord | undefined> {
    const doc = await super.updateDocument(id, updates);
    if (!doc) return undefined;

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('documents').doc(id).set(updates, { merge: true });
      } catch (cloudErr) {
        console.warn(`[FirebaseDatabaseAdapter] Erro ao atualizar documento ${id} no Firestore:`, cloudErr);
      }
    }
    return doc;
  }

  public override async deleteDocument(id: string): Promise<boolean> {
    const deleted = await super.deleteDocument(id);
    if (!deleted) return false;

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('documents').doc(id).delete();
      } catch (cloudErr) {
        console.warn(`[FirebaseDatabaseAdapter] Erro ao deletar documento ${id} no Firestore:`, cloudErr);
      }
    }
    return true;
  }

  public override async toggleGroup(idOrJid: string): Promise<WhitelistGroup | undefined> {
    const group = await super.toggleGroup(idOrJid);
    if (!group) return undefined;

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(group.id).set(group, { merge: true });
      } catch {
        // Non-blocking
      }
    }
    return group;
  }

  public override async deleteGroup(idOrJid: string): Promise<{ deleted: boolean; group?: WhitelistGroup }> {
    const res = await super.deleteGroup(idOrJid);
    if (!res.deleted || !res.group) return res;

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(res.group.id).delete();
      } catch {
        // Non-blocking
      }
    }
    return res;
  }

  public override async updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<WhitelistGroup | undefined> {
    const group = await super.updateGroup(idOrJid, updates);
    if (!group) return undefined;

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(group.id).set(group, { merge: true });
      } catch {
        // Non-blocking
      }
    }
    return group;
  }

  public override toggleGroupStatus(idOrJid: string): WhitelistGroup | undefined {
    const group = super.toggleGroupStatus(idOrJid);
    if (group) {
      const firestore = firebaseService.getFirestore();
      if (firestore) {
        firestore.collection('groups').doc(group.id).set(group, { merge: true }).catch(() => {});
      }
    }
    return group;
  }

  public override async deleteDocumentMetadata(id: string): Promise<{ deleted: boolean; document?: DocumentRecord }> {
    const res = await super.deleteDocumentMetadata(id);
    if (res.deleted) {
      const firestore = firebaseService.getFirestore();
      if (firestore) {
        firestore.collection('documents').doc(id).delete().catch(() => {});
      }
    }
    return res;
  }

  public override async authorizeDetectedGroup(jid: string, customName?: string): Promise<WhitelistGroup> {
    const group = await super.authorizeDetectedGroup(jid, customName);
    const firestore = firebaseService.getFirestore();
    if (firestore) {
      firestore.collection('groups').doc(group.id).set(group).catch(() => {});
    }
    return group;
  }

  public override async insertExport(exp: ExportPackageRecord): Promise<void> {
    await super.insertExport(exp);
    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('exports').doc(exp.id).set(exp);
      } catch (err) {
        console.warn('[FirebaseDatabaseAdapter] Erro ao gravar export no Firestore:', err);
      }
    }
  }

  public override addLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp' | 'timeFormatted'>): CaptureLogEntry {
    const log = super.addLog(entry);
    const firestore = firebaseService.getFirestore();
    if (firestore) {
      firestore.collection('logs').doc(log.id).set(log).catch(() => {});
    }
    return log;
  }

  public override getAgentStatus(): AgentStatusInfo {
    const status = super.getAgentStatus();
    status.firebase = firebaseService.getStatus({
      documents: this.data.documents.length,
      groups: this.data.groups.length,
      logs: this.data.logs.length,
      exports: (this.data.exports || []).length,
    });
    return status;
  }
}
