import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  DocumentRecord,
  WhitelistGroup,
  CaptureLogEntry,
  AgentStatusInfo,
  DetectedGroup,
  ExportPackageRecord,
  FirebaseConnectionStatus,
  PreservationQueueItem,
  QueueItemStatus,
  AnalysisQueueItem,
  AviationAnalysisStatus,
} from '../../src/types';
import { resolveConfigPath } from '../pathUtils';
import { DatabaseAdapter } from './interfaces';

const DB_FILE = resolveConfigPath(process.env.DATABASE_PATH, 'data/qualiarchive_db.json');
const DATA_DIR = path.dirname(DB_FILE);

export interface DatabaseSchema {
  counter: number;
  documents: DocumentRecord[];
  groups: WhitelistGroup[];
  logs: CaptureLogEntry[];
  exports: ExportPackageRecord[];
  agentStartedAt: string;
  detectedGroups?: DetectedGroup[];
  preservationQueue?: PreservationQueueItem[];
  analysisQueue?: AnalysisQueueItem[];
}

export const INITIAL_GROUPS: WhitelistGroup[] = [];

function sanitizeMediaMessageData(raw?: any): any {
  if (!raw) return raw;
  const cleaned: any = { ...raw };
  if (raw.message && typeof raw.message === 'object') {
    cleaned.message = {};
    for (const [key, val] of Object.entries(raw.message)) {
      if (val !== undefined && val !== null) {
        cleaned.message[key] = val;
      }
    }
  }
  return cleaned;
}

export class LocalDatabaseAdapter implements DatabaseAdapter {
  public readonly mode: 'local' | 'firebase' = 'local';
  protected data: DatabaseSchema;
  private saveTimeout: NodeJS.Timeout | null = null;

  constructor() {
    this.data = this.load();
  }

  protected load(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }

      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (!parsed.exports) parsed.exports = [];
        if (!parsed.detectedGroups) parsed.detectedGroups = [];
        if (!parsed.preservationQueue) parsed.preservationQueue = [];
        if (!parsed.analysisQueue) parsed.analysisQueue = [];
        parsed.preservationQueue = parsed.preservationQueue.map((item: any) => ({
          ...item,
          rawMessageData: sanitizeMediaMessageData(item.rawMessageData),
        }));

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
      preservationQueue: [],
      analysisQueue: [],
    };
    this.persistSync(defaultData);
    return defaultData;
  }

  /**
   * Persistência atômica no disco:
   * Grava primeiro em um arquivo temporário único e executa renameSync atômico.
   * Evita arquivos truncados ou corrupção de JSON em caso de encerramento do processo.
   */
  public persistSync(data: DatabaseSchema) {
    let tempFile: string | null = null;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const randomSuffix = Math.random().toString(36).substring(2, 8);
      tempFile = `${DB_FILE}.tmp.${Date.now()}_${randomSuffix}`;
      fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tempFile, DB_FILE);
    } catch (err) {
      if (tempFile && fs.existsSync(tempFile)) {
        try {
          fs.unlinkSync(tempFile);
        } catch {
          // ignore cleanup error
        }
      }
      console.error('Failed to write database file atomically:', err);
    }
  }

  protected scheduleSave() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }
    this.saveTimeout = setTimeout(() => {
      this.persistSync(this.data);
    }, 150);
  }

  public getNextDocumentId(): string {
    this.data.counter += 1;
    this.scheduleSave();
    const padded = String(this.data.counter).padStart(6, '0');
    return `DOC-${padded}`;
  }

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

  public queryDocuments(filters: {
    groupId?: string;
    month?: string;
    date?: string;
    sha256?: string;
    documentType?: string;
    documentNumber?: string;
    status?: string;
  }): DocumentRecord[] {
    return this.data.documents
      .filter((doc) => {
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
      })
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }

  public async insertDocument(doc: DocumentRecord): Promise<void> {
    this.data.documents.push(doc);

    const group = this.data.groups.find((g) => g.id === doc.groupId || g.name === doc.groupName);
    if (group && doc.status !== 'ERRO') {
      group.capturedCount += 1;
      group.updatedAt = new Date().toISOString();
    }
    this.persistSync(this.data);
  }

  public findDocumentByWhatsAppMessageId(messageId: string): DocumentRecord | undefined {
    if (!messageId) return undefined;
    return this.data.documents.find((d) => d.whatsappMessageId === messageId && d.status !== 'ERRO');
  }

  public getQueueItems(status?: QueueItemStatus): PreservationQueueItem[] {
    this.data.preservationQueue = this.data.preservationQueue || [];
    if (status) {
      return this.data.preservationQueue.filter((item) => item.status === status);
    }
    return [...this.data.preservationQueue];
  }

  public getQueueItemByMessageId(messageId: string): PreservationQueueItem | undefined {
    this.data.preservationQueue = this.data.preservationQueue || [];
    return this.data.preservationQueue.find((item) => item.whatsappMessageId === messageId);
  }

  public async enqueuePreservationItem(
    item: Omit<PreservationQueueItem, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<PreservationQueueItem | null> {
    this.data.preservationQueue = this.data.preservationQueue || [];
    const existing = this.data.preservationQueue.find((q) => q.whatsappMessageId === item.whatsappMessageId);
    if (existing) {
      return null; // Já está na fila
    }
    const now = new Date().toISOString();
    const newItem: PreservationQueueItem = {
      ...item,
      rawMessageData: sanitizeMediaMessageData(item.rawMessageData),
      id: `queue_${item.whatsappMessageId}`,
      createdAt: now,
      updatedAt: now,
    };
    this.data.preservationQueue.push(newItem);
    this.persistSync(this.data);
    return newItem;
  }

  public async updateQueueItemStatus(
    messageId: string,
    status: QueueItemStatus,
    extra?: Partial<PreservationQueueItem>
  ): Promise<void> {
    this.data.preservationQueue = this.data.preservationQueue || [];
    const item = this.data.preservationQueue.find((q) => q.whatsappMessageId === messageId);
    if (!item) return;
    item.status = status;
    item.updatedAt = new Date().toISOString();
    if (extra) {
      Object.assign(item, extra);
    }
    this.persistSync(this.data);
  }

  public isMessageProcessedOrQueued(messageId: string): boolean {
    if (!messageId) return false;
    // 1. Checar se já foi transformado em DocumentRecord válido
    if (this.findDocumentByWhatsAppMessageId(messageId)) {
      return true;
    }
    // 2. Checar se já existe na fila em estado ativo ou preservado
    this.data.preservationQueue = this.data.preservationQueue || [];
    const queueItem = this.data.preservationQueue.find((q) => q.whatsappMessageId === messageId);
    if (queueItem && ['DISCOVERED', 'QUEUED', 'DOWNLOADING', 'PRESERVED'].includes(queueItem.status)) {
      return true;
    }
    return false;
  }

  // ==========================================
  // FILA DE ANÁLISE AERONÁUTICA (FASE 1)
  // ==========================================

  public async enqueueAnalysisItem(item: {
    documentId: string;
    originalFileName: string;
    status?: AviationAnalysisStatus;
  }): Promise<AnalysisQueueItem | null> {
    this.data.analysisQueue = this.data.analysisQueue || [];
    const existing = this.data.analysisQueue.find((q) => q.documentId === item.documentId);
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    const newItem: AnalysisQueueItem = {
      id: `queue_analysis_${item.documentId}`,
      documentId: item.documentId,
      originalFileName: item.originalFileName,
      status: item.status || 'PENDING',
      attempts: 0,
      lastError: null,
      suggestedFileName: null,
      aviationData: null,
      createdAt: now,
      updatedAt: now,
    };
    this.data.analysisQueue.push(newItem);
    this.persistSync(this.data);
    return newItem;
  }

  public getAnalysisQueueItems(status?: AviationAnalysisStatus): AnalysisQueueItem[] {
    this.data.analysisQueue = this.data.analysisQueue || [];
    if (status) {
      return this.data.analysisQueue.filter((item) => item.status === status);
    }
    return [...this.data.analysisQueue];
  }

  public getAnalysisQueueItem(documentId: string): AnalysisQueueItem | undefined {
    this.data.analysisQueue = this.data.analysisQueue || [];
    return this.data.analysisQueue.find((item) => item.documentId === documentId);
  }

  public async updateAnalysisQueueItem(
    documentId: string,
    updates: Partial<AnalysisQueueItem>
  ): Promise<void> {
    this.data.analysisQueue = this.data.analysisQueue || [];
    const item = this.data.analysisQueue.find((q) => q.documentId === documentId);
    if (!item) return;
    Object.assign(item, updates, { updatedAt: new Date().toISOString() });
    this.persistSync(this.data);
  }

  public resetRecoverableAnalysisItems(): number {
    this.data.analysisQueue = this.data.analysisQueue || [];
    let count = 0;
    const now = new Date().toISOString();
    for (const item of this.data.analysisQueue) {
      if (item.status === 'PROCESSING' && item.attempts < 3) {
        item.status = 'PENDING';
        item.lastError = 'Processo reiniciado. Reenfileirado para análise.';
        item.updatedAt = now;
        count++;
      }
    }
    if (count > 0) {
      this.persistSync(this.data);
    }
    return count;
  }

  public async updateDocument(id: string, updates: Partial<DocumentRecord>): Promise<DocumentRecord | undefined> {
    const doc = this.data.documents.find((d) => d.id === id);
    if (!doc) return undefined;
    Object.assign(doc, updates);
    this.persistSync(this.data);
    return doc;
  }

  public async deleteDocument(id: string): Promise<boolean> {
    const idx = this.data.documents.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    this.data.documents.splice(idx, 1);
    this.persistSync(this.data);
    return true;
  }

  public getGroups(): WhitelistGroup[] {
    return [...this.data.groups];
  }

  public getGroupByJid(jid: string): WhitelistGroup | undefined {
    if (!jid) return undefined;
    const cleanJid = jid.trim().toLowerCase();
    return this.data.groups.find((g) => {
      if (g.jid && g.jid.toLowerCase() === cleanJid) return true;
      if (g.knownJids && Array.isArray(g.knownJids) && g.knownJids.some((k) => k.toLowerCase() === cleanJid)) return true;
      return false;
    });
  }

  public getGroupById(id: string): WhitelistGroup | undefined {
    if (!id) return undefined;
    const cleanId = id.trim().toLowerCase();
    return this.data.groups.find((g) => g.id.toLowerCase() === cleanId);
  }

  public getGroupByJidOrId(jidOrId: string): WhitelistGroup | undefined {
    if (!jidOrId) return undefined;
    const clean = jidOrId.trim();
    return this.getGroupByJid(clean) || this.getGroupById(clean);
  }

  public getGroupByIdOrName(idOrName: string): WhitelistGroup | undefined {
    // REGRA DEFINITIVA: O JID é a única identidade do grupo.
    // O nome do grupo NUNCA pode ser usado para identificar ou transferir autorização.
    return this.getGroupByJidOrId(idOrName);
  }

  public isGroupAuthorized(groupIdOrJid: string): { authorized: boolean; group?: WhitelistGroup; reason?: string } {
    const trimmed = (groupIdOrJid || '').trim();
    if (!trimmed) {
      return { authorized: false, reason: 'Identificador do grupo (JID) não fornecido.' };
    }

    // REGRA DEFINITIVA: ID interno (grp_...) NUNCA pode autorizar capturas do WhatsApp
    if (trimmed.startsWith('grp_')) {
      return { authorized: false, reason: 'GRUPO_NAO_AUTORIZADO: ID interno técnico não é identidade WhatsApp válida.' };
    }

    // Busca estritamente pelo JID real do WhatsApp
    const group = this.getGroupByJid(trimmed);

    if (!group) {
      return { authorized: false, reason: 'GRUPO_NAO_AUTORIZADO' };
    }

    if (group.status !== 'ATIVO' || !group.authorized) {
      return { authorized: false, group, reason: 'GRUPO_INATIVO' };
    }

    return { authorized: true, group };
  }

  public async addGroup(name: string, description?: string, jid?: string): Promise<WhitelistGroup> {
    const cleanJid = (jid || '').trim();
    if (!cleanJid || (!cleanJid.endsWith('@g.us') && !cleanJid.includes('@'))) {
      throw new Error('JID real do WhatsApp é obrigatório para cadastrar grupo (ex: 120363001@g.us).');
    }
    const id = `grp_${String(this.data.groups.length + 1).padStart(2, '0')}`;
    const newGroup: WhitelistGroup = {
      id,
      jid: cleanJid,
      name: name.trim(),
      status: 'ATIVO',
      description: description || 'Adicionado via Painel de Configuração',
      capturedCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.data.groups.push(newGroup);
    this.persistSync(this.data);
    return newGroup;
  }

  public async toggleGroup(idOrJid: string): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupByJidOrId(idOrJid);
    if (!group) return undefined;
    group.status = group.status === 'ATIVO' ? 'INATIVO' : 'ATIVO';
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);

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
    const group = this.getGroupByJidOrId(idOrJid);
    if (!group) return undefined;
    if (updates.name && updates.name.trim()) group.name = updates.name.trim();
    if (updates.description !== undefined) group.description = updates.description.trim();
    if (updates.status !== undefined) group.status = updates.status;
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);
    return group;
  }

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

  public getDetectedGroups(): DetectedGroup[] {
    return (this.data.detectedGroups || []).map((dg) => ({
      ...dg,
      isAuthorized: this.isGroupAuthorized(dg.jid).authorized,
      authorized: this.isGroupAuthorized(dg.jid).authorized,
      active: this.isGroupAuthorized(dg.jid).authorized,
    }));
  }

  public async authorizeDetectedGroup(jid: string, customName?: string): Promise<WhitelistGroup> {
    const detected = (this.data.detectedGroups || []).find((d) => d.jid === jid);
    const groupName = customName || detected?.name || 'Grupo WhatsApp';

    const existingAuth = this.data.groups.find((g) => g.jid === jid);
    if (existingAuth) {
      existingAuth.status = 'ATIVO';
      existingAuth.updatedAt = new Date().toISOString();
      this.persistSync(this.data);
      return existingAuth;
    }

    const id = `grp_${String(this.data.groups.length + 1).padStart(2, '0')}`;
    const newGroup: WhitelistGroup = {
      id,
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
    return newGroup;
  }

  public async authorizeAllDetectedGroups(): Promise<{ authorizedCount: number; groups: WhitelistGroup[] }> {
    const detected = this.getDetectedGroups();
    const authorizedList: WhitelistGroup[] = [];
    for (const d of detected) {
      if (!d.isAuthorized && d.jid) {
        const grp = await this.authorizeDetectedGroup(d.jid, d.name);
        authorizedList.push(grp);
      }
    }
    return {
      authorizedCount: authorizedList.length,
      groups: this.getGroups(),
    };
  }

  public syncParticipatingGroup(jid: string, name: string): void {
    const cleanJid = (jid || '').trim();
    if (!cleanJid) return;

    // 1. REGRA: Procurar o grupo SOMENTE pelo JID real (NUNCA por nome)
    const existing = this.getGroupByJid(cleanJid);

    if (existing) {
      if (name && name !== 'Nome indisponível') {
        existing.name = name;
      }
      existing.updatedAt = new Date().toISOString();
      this.persistSync(this.data);
    }
    // IMPORTANTE: NÃO autoriza automaticamente novos grupos ao sincronizar

    this.recordDetectedGroup(cleanJid, name);
  }

  public async deauthorizeDetectedGroup(jid: string): Promise<WhitelistGroup | undefined> {
    const group = this.getGroupByJidOrId(jid);
    if (!group) return undefined;
    group.status = 'INATIVO';
    group.authorized = false;
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);
    return group;
  }

  public isAutoAuthorizeEnabled(): boolean {
    return (this.data as any).autoAuthorizeGroups === true;
  }

  public setAutoAuthorizeEnabled(enabled: boolean): void {
    (this.data as any).autoAuthorizeGroups = enabled;
    this.persistSync(this.data);
  }

  public getMeta(key: string): string | undefined {
    return (this.data as any)[`meta_${key}`];
  }

  public setMeta(key: string, value: string): void {
    (this.data as any)[`meta_${key}`] = value;
    this.persistSync(this.data);
  }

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
  }

  public getLogs(limit = 100): CaptureLogEntry[] {
    return [...this.data.logs].slice(-limit).reverse();
  }

  public addLog(entry: Omit<CaptureLogEntry, 'id' | 'timestamp' | 'timeFormatted'>): CaptureLogEntry {
    const now = new Date();
    const timeFormatted = now.toTimeString().split(' ')[0];
    const log: CaptureLogEntry = {
      id: `log_${Date.now()}_${process.hrtime.bigint()}_${crypto.randomUUID()}`,
      timestamp: now.toISOString(),
      timeFormatted,
      ...entry,
    };
    this.data.logs.push(log);
    if (this.data.logs.length > 1000) {
      this.data.logs = this.data.logs.slice(-1000);
    }
    this.scheduleSave();
    return log;
  }

  public getAgentStatus(): AgentStatusInfo {
    const activeGroups = this.data.groups.filter((g) => g.status === 'ATIVO').length;
    const validDocs = this.data.documents.filter((d) => d.status === 'CAPTURADO');
    const duplicates = this.data.documents.filter((d) => d.status === 'DUPLICADO');
    const errors = this.data.documents.filter((d) => d.status === 'ERRO');

    const lastDoc = this.getAllDocuments()[0];

    const fbStatus: FirebaseConnectionStatus = {
      storageMode: 'LOCAL',
      firebaseStatus: 'DESATIVADO',
      storageLocal: 'ATIVO',
      initialized: false,
      projectId: null,
      authMode: 'OFFLINE',
      firestoreConnected: false,
      storageConnected: false,
      storageBucket: null,
      firestoreStatus: 'DESATIVADO',
      storageStatus: 'DESATIVADO',
      localFallbackStatus: 'ATIVO',
      lastError: null,
      lastSyncError: null,
      collections: {
        documentsCount: this.data.documents.length,
        groupsCount: this.data.groups.length,
        logsCount: this.data.logs.length,
        exportsCount: (this.data.exports || []).length,
      },
    };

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
      message: 'Agente QualiArchive reiniciado com sucesso. Banco local preservado intacto.',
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

  public toggleGroupStatus(idOrJid: string): WhitelistGroup | undefined {
    const group = this.getGroupByJidOrId(idOrJid);
    if (!group) return undefined;
    group.status = group.status === 'ATIVO' ? 'INATIVO' : 'ATIVO';
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);

    this.addLog({
      step: 'GRUPO_ALTERADO',
      message: `Status do grupo '${group.name}' alterado para ${group.status}`,
      level: 'INFO',
      groupId: group.id,
      groupName: group.name,
    });

    return group;
  }

  public updateGroupNameByJid(jid: string, name: string): void {
    const group = this.data.groups.find((g) => g.jid === jid);
    if (group && group.name !== name) {
      group.name = name;
      group.updatedAt = new Date().toISOString();
      this.persistSync(this.data);
    }
  }

  public async deleteDocumentMetadata(id: string): Promise<{ deleted: boolean; document?: DocumentRecord }> {
    const idx = this.data.documents.findIndex((d) => d.id === id);
    if (idx === -1) return { deleted: false };
    const doc = this.data.documents.splice(idx, 1)[0];
    this.persistSync(this.data);
    return { deleted: true, document: doc };
  }

  public clearTestArtifacts() {
    this.cleanTestDataForProduction();
  }

  public cleanTestDataForProduction(): {
    deletedGroupsCount: number;
    deletedDocsCount: number;
    deletedExportsCount: number;
  } {
    const initialGroupsCount = this.data.groups.length;
    const initialDocsCount = this.data.documents.length;
    const initialExpCount = this.data.exports.length;

    this.data.groups = this.data.groups.filter((g) => {
      const isTest = /teste/i.test(g.name) || /teste/i.test(g.description || '') || g.jid?.startsWith('120363999') || g.jid?.startsWith('120363000');
      return !isTest;
    });

    this.data.documents = this.data.documents.filter((d) => {
      const isTest = /teste/i.test(d.groupName) || d.groupId?.startsWith('120363999') || d.groupId?.startsWith('120363000') || /teste/i.test(d.originalFileName) || d.id.startsWith('DOC-TEST-');
      return !isTest;
    });

    this.data.exports = this.data.exports.filter((e) => {
      const isTest = /teste/i.test(e.id) || /teste/i.test(e.zipFileName) || e.id.includes('2026-09-10') || e.id.includes('2026-10-09');
      return !isTest;
    });

    if (this.data.preservationQueue) {
      this.data.preservationQueue = this.data.preservationQueue.filter((q) => !q.whatsappMessageId?.includes('test') && !q.groupId?.startsWith('120363999'));
    }

    if (this.data.analysisQueue) {
      this.data.analysisQueue = this.data.analysisQueue.filter((q) => !q.documentId?.startsWith('DOC-TEST-') && !/test/i.test(q.originalFileName));
    }

    this.persistSync(this.data);

    return {
      deletedGroupsCount: initialGroupsCount - this.data.groups.length,
      deletedDocsCount: initialDocsCount - this.data.documents.length,
      deletedExportsCount: initialExpCount - this.data.exports.length,
    };
  }

  public resetDatabaseForProduction(): {
    documentsCleared: number;
    groupsCleared: number;
    exportsCleared: number;
  } {
    const docCount = this.data.documents.length;
    const grpCount = this.data.groups.length;
    const expCount = this.data.exports.length;

    this.data.documents = [];
    this.data.groups = [];
    this.data.exports = [];
    this.data.logs = [];
    this.data.counter = 0;
    this.data.detectedGroups = [];
    this.data.preservationQueue = [];

    this.persistSync(this.data);

    return {
      documentsCleared: docCount,
      groupsCleared: grpCount,
      exportsCleared: expCount,
    };
  }
}
