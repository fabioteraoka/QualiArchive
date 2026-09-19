import fs from 'fs';
import path from 'path';
import {
  DocumentRecord,
  WhitelistGroup,
  CaptureLogEntry,
  AgentStatusInfo,
  DetectedGroup,
  ExportPackageRecord,
  IdentificationStatus,
  IdentificationMethod,
} from '../src/types';
import { firebaseService } from './firebase';
import { resolveConfigPath } from './pathUtils';

const DB_FILE = resolveConfigPath(process.env.DATABASE_PATH, 'data/qualiarchive_db.json');
const DATA_DIR = path.dirname(DB_FILE);

interface DatabaseSchema {
  counter: number;
  documents: DocumentRecord[];
  groups: WhitelistGroup[];
  logs: CaptureLogEntry[];
  exports: ExportPackageRecord[];
  agentStartedAt: string;
  detectedGroups?: DetectedGroup[];
}

const INITIAL_GROUPS: WhitelistGroup[] = [
  {
    id: 'grp_01',
    jid: '120363024829384729@g.us',
    name: 'IMPACTO - TESTE',
    status: 'ATIVO',
    description: 'Grupo principal de homologação e testes de campo',
    capturedCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'grp_02',
    jid: '120363024829384730@g.us',
    name: 'IMPACTO - MANUTENÇÃO',
    status: 'INATIVO',
    description: 'Grupo operacional das equipes técnicas de manutenção de campo',
    capturedCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'grp_03',
    jid: '120363024829384731@g.us',
    name: 'IMPACTO - QUALIDADE',
    status: 'INATIVO',
    description: 'Grupo de auditoria e registros do SGQ / QualiGest',
    capturedCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

class Database {
  private data: DatabaseSchema;
  private saveTimeout: NodeJS.Timeout | null = null;

  constructor() {
    this.data = this.load();
    this.syncInitialGroupsToFirestore();
  }

  private load(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }

      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (!parsed.exports) parsed.exports = [];
        if (!parsed.detectedGroups) parsed.detectedGroups = [];
        
        // Ensure new classification fields exist on older documents
        parsed.documents = parsed.documents.map((d: any) => ({
          documentType: d.documentType || 'NAO_CLASSIFICADO',
          documentNumber: d.documentNumber !== undefined ? d.documentNumber : null,
          identificationStatus: d.identificationStatus || 'PENDENTE',
          identificationMethod: d.identificationMethod || 'PADRAO_NOME_ARQUIVO',
          identificationConfidence: d.identificationConfidence !== undefined ? d.identificationConfidence : 0.0,
          createdAt: d.createdAt || d.receivedAt,
          ...d,
        }));

        return parsed;
      }
    } catch (err) {
      console.error('Failed to load database file, creating fresh:', err);
    }

    const defaultData: DatabaseSchema = {
      counter: 0,
      documents: [],
      groups: INITIAL_GROUPS,
      logs: [],
      exports: [],
      agentStartedAt: new Date().toISOString(),
      detectedGroups: [],
    };
    this.persistSync(defaultData);
    return defaultData;
  }

  private persistSync(data: DatabaseSchema) {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to write database file:', err);
    }
  }

  private scheduleSave() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }
    this.saveTimeout = setTimeout(() => {
      this.persistSync(this.data);
    }, 150);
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
    } catch (err) {
      // Non-blocking sync
    }
  }

  public getNextDocumentId(): string {
    this.data.counter += 1;
    this.scheduleSave();
    const padded = String(this.data.counter).padStart(6, '0');
    return `DOC-${padded}`;
  }

  // ==========================================
  // DOCUMENTS
  // ==========================================

  public getAllDocuments(): DocumentRecord[] {
    return [...this.data.documents].sort(
      (a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime()
    );
  }

  public getDocumentById(id: string): DocumentRecord | undefined {
    return this.data.documents.find((d) => d.id === id);
  }

  public findDocumentByHash(hash: string): DocumentRecord | undefined {
    return this.data.documents.find((d) => d.sha256 === hash && d.status !== 'ERRO');
  }

  /**
   * Filtered query by group, month (YYYY-MM), date, SHA-256, docType, docNumber, status
   */
  public queryDocuments(filters: {
    groupId?: string;
    month?: string; // YYYY-MM
    date?: string; // YYYY-MM-DD
    sha256?: string;
    documentType?: string;
    documentNumber?: string;
    status?: string;
  }): DocumentRecord[] {
    return this.data.documents.filter((doc) => {
      if (filters.groupId && doc.groupId !== filters.groupId && doc.groupName !== filters.groupId) {
        return false;
      }
      if (filters.month) {
        const docMonth = doc.receivedAt ? doc.receivedAt.substring(0, 7) : '';
        if (docMonth !== filters.month) return false;
      }
      if (filters.date) {
        const docDate = doc.receivedAt ? doc.receivedAt.substring(0, 10) : '';
        if (docDate !== filters.date) return false;
      }
      if (filters.sha256 && doc.sha256.toLowerCase() !== filters.sha256.toLowerCase()) {
        return false;
      }
      if (filters.documentType && doc.documentType !== filters.documentType) {
        return false;
      }
      if (filters.documentNumber && doc.documentNumber !== filters.documentNumber) {
        return false;
      }
      if (filters.status && doc.status !== filters.status) {
        return false;
      }
      return true;
    }).sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }

  /**
   * Inserts document into both local storage and Cloud Firestore
   */
  public async insertDocument(doc: DocumentRecord): Promise<void> {
    this.data.documents.push(doc);

    // Update group counter
    const group = this.data.groups.find((g) => g.id === doc.groupId || g.name === doc.groupName);
    if (group && doc.status !== 'ERRO') {
      group.capturedCount += 1;
      group.updatedAt = new Date().toISOString();
    }
    this.persistSync(this.data);

    // Async write to Cloud Firestore
    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('documents').doc(doc.id).set(doc);
        if (group) {
          await firestore.collection('groups').doc(group.id).set(group, { merge: true });
        }
      } catch (cloudErr) {
        console.warn(`[Database] Erro ao sincronizar documento ${doc.id} no Firestore:`, cloudErr);
      }
    }
  }

  public async updateDocument(id: string, updates: Partial<DocumentRecord>): Promise<DocumentRecord | undefined> {
    const doc = this.data.documents.find((d) => d.id === id);
    if (!doc) return undefined;
    Object.assign(doc, updates);
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('documents').doc(id).set(updates, { merge: true });
      } catch (err) {
        console.warn(`[Database] Erro ao atualizar documento ${id} no Firestore:`, err);
      }
    }
    return doc;
  }

  /**
   * Exclusão SOMENTE dos metadados do Firestore e do banco,
   * preservando intactos os arquivos físicos do Storage conforme especificado.
   */
  public async deleteDocumentMetadata(id: string): Promise<{ deleted: boolean; document?: DocumentRecord }> {
    const index = this.data.documents.findIndex((d) => d.id === id);
    if (index === -1) {
      return { deleted: false };
    }

    const removed = this.data.documents.splice(index, 1)[0];
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('documents').doc(id).delete();
      } catch (err) {
        console.warn(`[Database] Falha ao deletar documento ${id} do Firestore:`, err);
      }
    }

    this.addLog({
      step: 'METADADOS_EXCLUIDOS',
      message: `Metadados do documento '${id}' excluídos do banco/Firestore. Arquivos originais no Storage NÃO foram tocados.`,
      level: 'WARN',
      documentId: id,
      groupId: removed.groupId,
      groupName: removed.groupName,
    });

    return { deleted: true, document: removed };
  }

  // ==========================================
  // GROUPS
  // ==========================================

  public getGroups(): WhitelistGroup[] {
    return [...this.data.groups];
  }

  public getGroupByIdOrName(idOrName: string): WhitelistGroup | undefined {
    return this.data.groups.find(
      (g) => g.id === idOrName || g.name.toLowerCase() === idOrName.toLowerCase() || g.jid === idOrName
    );
  }

  public isGroupAuthorized(idOrName: string): { authorized: boolean; group?: WhitelistGroup } {
    const group = this.getGroupByIdOrName(idOrName);
    if (!group) return { authorized: false };
    return { authorized: group.status === 'ATIVO', group };
  }

  public async addGroup(name: string, description?: string, jid?: string): Promise<WhitelistGroup> {
    const id = `grp_${String(this.data.groups.length + 1).padStart(2, '0')}`;
    const newGroup: WhitelistGroup = {
      id,
      jid: jid || `${Date.now()}@g.us`,
      name: name.trim(),
      status: 'ATIVO',
      description: description?.trim() || '',
      capturedCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.data.groups.push(newGroup);
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(newGroup.id).set(newGroup);
      } catch (err) {
        console.warn('[Database] Erro ao sincronizar grupo no Firestore:', err);
      }
    }

    this.addLog({
      step: 'GRUPO_CRIADO',
      message: `Novo grupo autorizado adicionado: '${newGroup.name}' (${newGroup.id})`,
      level: 'SUCCESS',
      groupId: newGroup.id,
      groupName: newGroup.name,
    });

    return newGroup;
  }

  public async toggleGroupStatus(idOrJid: string): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupByIdOrName(idOrJid);
    if (!group) return undefined;
    group.status = group.status === 'ATIVO' ? 'INATIVO' : 'ATIVO';
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(group.id).set(group, { merge: true });
      } catch (err) {}
    }

    this.addLog({
      step: 'GRUPO_ALTERADO',
      message: `Status do grupo '${group.name}' alterado para ${group.status}`,
      level: 'INFO',
      groupId: group.id,
      groupName: group.name,
    });

    return group;
  }

  public async deleteGroup(idOrJid: string): Promise<{ deleted: boolean; group?: WhitelistGroup }> {
    const index = this.data.groups.findIndex((g) => g.id === idOrJid || g.jid === idOrJid);
    if (index === -1) return { deleted: false };
    const removed = this.data.groups.splice(index, 1)[0];
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(removed.id).delete();
      } catch (err) {}
    }

    this.addLog({
      step: 'GRUPO_EXCLUIDO',
      message: `Grupo '${removed.name}' (${removed.jid}) foi removido da lista branca autorizada.`,
      level: 'WARN',
      groupId: removed.id,
      groupName: removed.name,
    });

    return { deleted: true, group: removed };
  }

  public async updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string; status?: 'ATIVO' | 'INATIVO' }
  ): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupByIdOrName(idOrJid);
    if (!group) return undefined;
    if (updates.name && updates.name.trim()) group.name = updates.name.trim();
    if (updates.description !== undefined) group.description = updates.description.trim();
    if (updates.status !== undefined) group.status = updates.status;
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('groups').doc(group.id).set(group, { merge: true });
      } catch (err) {}
    }

    return group;
  }

  // ==========================================
  // DETECTED GROUPS & WHATSAPP METADATA
  // ==========================================

  public recordDetectedGroup(jid: string, name: string, senderName?: string) {
    if (!this.data.detectedGroups) {
      this.data.detectedGroups = [];
    }
    const existing = this.data.detectedGroups.find((d) => d.jid === jid);
    const now = new Date().toISOString();
    if (existing) {
      if (name && name !== 'Nome indisponível') {
        existing.name = name;
        existing.subject = name;
      }
      existing.lastMessageAt = now;
      if (senderName) existing.lastSenderName = senderName;
      existing.messageCount += 1;
    } else {
      this.data.detectedGroups.push({
        jid,
        name: name || 'Nome indisponível',
        subject: name || 'Nome indisponível',
        lastMessageAt: now,
        lastSenderName: senderName,
        messageCount: 1,
        isAuthorized: this.isGroupAuthorized(jid).authorized,
        authorized: this.isGroupAuthorized(jid).authorized,
        active: this.isGroupAuthorized(jid).authorized,
      });
    }
    this.scheduleSave();
  }

  public updateGroupNameByJid(jid: string, newSubject: string): boolean {
    let updated = false;
    const group = this.data.groups.find((g) => g.jid === jid);
    if (group && newSubject && newSubject !== 'Nome indisponível') {
      group.name = newSubject;
      group.updatedAt = new Date().toISOString();
      updated = true;
    }

    if (this.data.detectedGroups) {
      const detected = this.data.detectedGroups.find((d) => d.jid === jid);
      if (detected && newSubject && newSubject !== 'Nome indisponível') {
        detected.name = newSubject;
        detected.subject = newSubject;
        updated = true;
      }
    }

    if (updated) {
      this.persistSync(this.data);
    }
    return updated;
  }

  public getDetectedGroups(): DetectedGroup[] {
    if (!this.data.detectedGroups) {
      this.data.detectedGroups = [];
    }
    return this.data.detectedGroups.map((dg) => {
      const isAuth = this.isGroupAuthorized(dg.jid).authorized;
      return {
        ...dg,
        subject: dg.subject || dg.name,
        isAuthorized: isAuth,
        authorized: isAuth,
        active: isAuth,
      };
    });
  }

  public authorizeDetectedGroup(jid: string, name?: string): WhitelistGroup {
    const existingGroup = this.data.groups.find((g) => g.jid === jid);
    if (existingGroup) {
      existingGroup.status = 'ATIVO';
      if (name) existingGroup.name = name;
      existingGroup.updatedAt = new Date().toISOString();
      this.persistSync(this.data);
      return existingGroup;
    }

    const detected = this.data.detectedGroups?.find((d) => d.jid === jid);
    const groupName = name || detected?.name || `Grupo WhatsApp (${jid.slice(0, 10)})`;
    const newGroup: WhitelistGroup = {
      id: `grp_${String(this.data.groups.length + 1).padStart(2, '0')}`,
      jid,
      name: groupName,
      status: 'ATIVO',
      description: 'Grupo detectado automaticamente pelo WhatsApp e autorizado pelo operador',
      capturedCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.data.groups.push(newGroup);
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      firestore.collection('groups').doc(newGroup.id).set(newGroup).catch(() => {});
    }
    return newGroup;
  }

  // ==========================================
  // EXPORTS
  // ==========================================

  public getExports(): ExportPackageRecord[] {
    return [...(this.data.exports || [])].sort(
      (a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()
    );
  }

  public getExportById(id: string): ExportPackageRecord | undefined {
    return (this.data.exports || []).find((e) => e.id === id);
  }

  public async insertExport(exp: ExportPackageRecord): Promise<void> {
    if (!this.data.exports) this.data.exports = [];
    this.data.exports.push(exp);
    this.persistSync(this.data);

    const firestore = firebaseService.getFirestore();
    if (firestore) {
      try {
        await firestore.collection('exports').doc(exp.id).set(exp);
      } catch (err) {
        console.warn('[Database] Erro ao gravar export no Firestore:', err);
      }
    }
  }

  // ==========================================
  // LOGS
  // ==========================================

  public getLogs(limit = 100): CaptureLogEntry[] {
    return [...this.data.logs].slice(-limit).reverse();
  }

  public addLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp' | 'timeFormatted'>): CaptureLogEntry {
    const now = new Date();
    const timeFormatted = now.toTimeString().split(' ')[0]; // HH:MM:SS
    const log: CaptureLogEntry = {
      id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: now.toISOString(),
      timeFormatted,
      ...entry,
    };
    this.data.logs.push(log);
    if (this.data.logs.length > 1000) {
      this.data.logs = this.data.logs.slice(-1000);
    }
    this.scheduleSave();

    // Async push to Firestore
    const firestore = firebaseService.getFirestore();
    if (firestore) {
      firestore.collection('logs').doc(log.id).set(log).catch(() => {});
    }

    return log;
  }

  // ==========================================
  // AGENT STATUS
  // ==========================================

  public getAgentStatus(): AgentStatusInfo {
    const activeGroups = this.data.groups.filter((g) => g.status === 'ATIVO').length;
    const validDocs = this.data.documents.filter((d) => d.status === 'CAPTURADO');
    const duplicates = this.data.documents.filter((d) => d.status === 'DUPLICADO');
    const errors = this.data.documents.filter((d) => d.status === 'ERRO');

    const lastDoc = this.getAllDocuments()[0];

    const fbStatus = firebaseService.getStatus({
      documents: this.data.documents.length,
      groups: this.data.groups.length,
      logs: this.data.logs.length,
      exports: (this.data.exports || []).length,
    });

    return {
      whatsappConnected: true,
      connectionMethod: 'GATEWAY_WEB',
      agentRunning: true,
      monitoredGroupsCount: activeGroups,
      totalCaptured: validDocs.length + duplicates.length,
      totalDuplicates: duplicates.length,
      totalErrors: errors.length,
      lastReceivedAt: lastDoc ? lastDoc.receivedAt : null,
      lastReceivedFile: lastDoc ? lastDoc.originalFileName : null,
      uptimeSeconds: Math.floor((Date.now() - new Date(this.data.agentStartedAt).getTime()) / 1000),
      startedAt: this.data.agentStartedAt,
      firebase: fbStatus,
    };
  }

  public restartAgent(): { previousStartedAt: string; newStartedAt: string } {
    const prev = this.data.agentStartedAt;
    this.data.agentStartedAt = new Date().toISOString();
    this.addLog({
      step: 'RESTART',
      message: 'Agente QualiArchive reiniciado com sucesso. Cloud Firestore e Storage preservados intactos.',
      level: 'INFO',
    });
    this.persistSync(this.data);
    return {
      previousStartedAt: prev,
      newStartedAt: this.data.agentStartedAt,
    };
  }

  public getDbFilePath(): string {
    return DB_FILE;
  }

  public clearTestArtifacts() {
    this.data.documents = [];
    this.data.counter = 0;
    this.data.logs = [];
    this.data.groups.forEach((g) => {
      g.capturedCount = 0;
    });
    this.persistSync(this.data);
  }
}

export const db = new Database();
