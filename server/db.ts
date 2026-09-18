import fs from 'fs';
import path from 'path';
import { DocumentRecord, WhitelistGroup, CaptureLogEntry, AgentStatusInfo, DetectedGroup } from '../src/types';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'qualiarchive_db.json');

interface DatabaseSchema {
  counter: number;
  documents: DocumentRecord[];
  groups: WhitelistGroup[];
  logs: CaptureLogEntry[];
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
  }

  private load(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }

      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          counter: parsed.counter || 0,
          documents: parsed.documents || [],
          groups: parsed.groups && parsed.groups.length > 0 ? parsed.groups : INITIAL_GROUPS,
          logs: parsed.logs || [],
          agentStartedAt: parsed.agentStartedAt || new Date().toISOString(),
          detectedGroups: parsed.detectedGroups || [],
        };
      }
    } catch (err) {
      console.error('Error loading database file, initializing defaults:', err);
    }

    const defaultData: DatabaseSchema = {
      counter: 0,
      documents: [],
      groups: INITIAL_GROUPS,
      logs: [],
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

  public getNextDocumentId(): string {
    this.data.counter += 1;
    this.scheduleSave();
    const padded = String(this.data.counter).padStart(6, '0');
    return `DOC-${padded}`;
  }

  // Documents
  public getAllDocuments(): DocumentRecord[] {
    // Return newest first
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

  public insertDocument(doc: DocumentRecord) {
    this.data.documents.push(doc);
    // update group counter
    const group = this.data.groups.find((g) => g.id === doc.groupId || g.name === doc.groupName);
    if (group && doc.status !== 'ERRO') {
      group.capturedCount += 1;
      group.updatedAt = new Date().toISOString();
    }
    this.persistSync(this.data);
  }

  public updateDocument(id: string, updates: Partial<DocumentRecord>): DocumentRecord | undefined {
    const doc = this.data.documents.find((d) => d.id === id);
    if (!doc) return undefined;
    Object.assign(doc, updates);
    this.persistSync(this.data);
    return doc;
  }

  // Groups (Whitelist)
  public getGroups(): WhitelistGroup[] {
    return this.data.groups;
  }

  public getGroupByIdOrName(identifier: string): WhitelistGroup | undefined {
    const clean = identifier.trim().toLowerCase();
    return this.data.groups.find(
      (g) =>
        g.id.toLowerCase() === clean ||
        g.name.toLowerCase() === clean ||
        g.jid.toLowerCase() === clean
    );
  }

  public isGroupAuthorized(identifier: string): { authorized: boolean; group?: WhitelistGroup } {
    const group = this.getGroupByIdOrName(identifier);
    if (!group) {
      return { authorized: false };
    }
    return { authorized: group.status === 'ATIVO', group };
  }

  public toggleGroupStatus(id: string): WhitelistGroup | undefined {
    const group = this.data.groups.find((g) => g.id === id);
    if (!group) return undefined;
    group.status = group.status === 'ATIVO' ? 'INATIVO' : 'ATIVO';
    group.updatedAt = new Date().toISOString();
    this.persistSync(this.data);
    return group;
  }

  public addGroup(name: string, description?: string, jid?: string): WhitelistGroup {
    if (jid && jid.trim()) {
      const cleanJid = jid.trim();
      const existing = this.data.groups.find(
        (g) => g.jid.toLowerCase() === cleanJid.toLowerCase()
      );
      if (existing) {
        existing.status = 'ATIVO';
        existing.name = name.trim();
        if (description) existing.description = description;
        existing.updatedAt = new Date().toISOString();
        this.persistSync(this.data);
        return existing;
      }
    }

    const newGroup: WhitelistGroup = {
      id: `grp_${Date.now().toString(36)}`,
      jid: jid && jid.trim() ? jid.trim() : `${Date.now()}@g.us`,
      name: name.trim(),
      status: 'ATIVO',
      description: description || 'Grupo autorizado manualmente no QualiArchive',
      capturedCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.data.groups.push(newGroup);
    this.persistSync(this.data);
    return newGroup;
  }

  // Real exclusion from whitelist (Section Parte 2)
  public deleteGroup(idOrJid: string): { deleted: boolean; group?: WhitelistGroup } {
    const clean = idOrJid.trim().toLowerCase();
    let removedGroup: WhitelistGroup | undefined = undefined;

    for (let i = this.data.groups.length - 1; i >= 0; i--) {
      const g = this.data.groups[i];
      if (g.id.toLowerCase() === clean || g.jid.toLowerCase() === clean) {
        removedGroup = g;
        this.data.groups.splice(i, 1);
      }
    }

    if (!removedGroup) {
      return { deleted: false };
    }

    // Important: DO NOT delete documents, storage files, or logs.
    // Update detectedGroups authorization status
    if (this.data.detectedGroups) {
      const dg = this.data.detectedGroups.find((d) => d.jid === removedGroup.jid);
      if (dg) {
        dg.isAuthorized = false;
        dg.authorized = false;
        dg.active = false;
      }
    }

    this.persistSync(this.data);

    this.addLog({
      step: 'GRUPO_EXCLUIDO_WHITELIST',
      message: `Grupo '${removedGroup.name}' (${removedGroup.jid}) foi excluído da lista autorizada. Documentos e arquivos capturados anteriormente permanecem intactos no storage.`,
      level: 'WARN',
      groupId: removedGroup.jid,
      groupName: removedGroup.name,
    });

    return { deleted: true, group: removedGroup };
  }

  // Edit group metadata (Section Parte 3)
  public updateGroup(
    idOrJid: string,
    updates: { name?: string; description?: string }
  ): WhitelistGroup | undefined {
    const group = this.data.groups.find(
      (g) => g.id === idOrJid || g.jid === idOrJid
    );
    if (!group) return undefined;

    if (updates.name && updates.name.trim()) {
      group.name = updates.name.trim();
    }
    if (updates.description !== undefined) {
      group.description = updates.description.trim();
    }
    group.updatedAt = new Date().toISOString();

    // Sync in detectedGroups if present
    if (this.data.detectedGroups && updates.name) {
      const dg = this.data.detectedGroups.find((d) => d.jid === group.jid);
      if (dg) {
        dg.name = updates.name.trim();
        dg.subject = updates.name.trim();
      }
    }

    this.persistSync(this.data);

    this.addLog({
      step: 'GRUPO_ATUALIZADO',
      message: `Cadastro do grupo '${group.name}' (${group.jid}) atualizado na whitelist.`,
      level: 'INFO',
      groupId: group.jid,
      groupName: group.name,
    });

    return group;
  }

  // Sync real WhatsApp subject across Whitelist and Detected Groups
  public updateGroupNameByJid(jid: string, realSubject: string): boolean {
    if (!jid || !realSubject || !realSubject.trim()) return false;
    const cleanSubject = realSubject.trim();
    let updated = false;

    // Update in whitelist if present
    const group = this.data.groups.find((g) => g.jid === jid);
    if (group && group.name !== cleanSubject) {
      group.name = cleanSubject;
      group.updatedAt = new Date().toISOString();
      updated = true;
    }

    // Update in detectedGroups
    if (!this.data.detectedGroups) {
      this.data.detectedGroups = [];
    }
    const detected = this.data.detectedGroups.find((d) => d.jid === jid);
    if (detected) {
      detected.name = cleanSubject;
      detected.subject = cleanSubject;
      updated = true;
    }

    if (updated) {
      this.scheduleSave();
    }
    return updated;
  }

  // Detected Groups from real WhatsApp traffic
  public recordDetectedGroup(jid: string, name?: string, senderName?: string): DetectedGroup {
    if (!this.data.detectedGroups) {
      this.data.detectedGroups = [];
    }

    const isAuthorized = this.isGroupAuthorized(jid).authorized;
    const existing = this.data.detectedGroups.find((g) => g.jid === jid);

    // Filter out fallback placeholders if a better name is provided
    const validName =
      name && name.trim() && name !== 'Nome indisponível'
        ? name.trim()
        : (existing && existing.name && existing.name !== 'Nome indisponível'
            ? existing.name
            : (name || 'Nome indisponível'));

    if (existing) {
      existing.lastMessageAt = new Date().toISOString();
      existing.messageCount += 1;
      existing.isAuthorized = isAuthorized;
      existing.authorized = isAuthorized;
      existing.active = isAuthorized;
      if (validName && validName !== jid) {
        existing.name = validName;
        existing.subject = validName;
      }
      if (senderName) existing.lastSenderName = senderName;
      this.scheduleSave();
      return existing;
    }

    const newDetected: DetectedGroup = {
      jid,
      name: validName,
      subject: validName,
      lastMessageAt: new Date().toISOString(),
      lastSenderName: senderName,
      messageCount: 1,
      isAuthorized,
      authorized: isAuthorized,
      active: isAuthorized,
    };

    this.data.detectedGroups.unshift(newDetected);
    this.scheduleSave();
    return newDetected;
  }

  public getDetectedGroups(): DetectedGroup[] {
    if (!this.data.detectedGroups) {
      this.data.detectedGroups = [];
    }
    // Update isAuthorized and active flags dynamically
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

    const newGroup = this.addGroup(groupName, 'Grupo detectado automaticamente pelo Baileys e autorizado pelo operador', jid);
    this.persistSync(this.data);
    return newGroup;
  }

  // Logs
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
    // Keep max 1000 logs in memory/disk
    if (this.data.logs.length > 1000) {
      this.data.logs = this.data.logs.slice(-1000);
    }
    this.scheduleSave();
    return log;
  }

  // Agent Status
  public getAgentStatus(): AgentStatusInfo {
    const activeGroups = this.data.groups.filter((g) => g.status === 'ATIVO').length;
    const validDocs = this.data.documents.filter((d) => d.status === 'CAPTURADO');
    const duplicates = this.data.documents.filter((d) => d.status === 'DUPLICADO');
    const errors = this.data.documents.filter((d) => d.status === 'ERRO');

    const lastDoc = this.getAllDocuments()[0];

    return {
      whatsappConnected: true, // Agent is listening to authorized groups/webhooks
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
    };
  }

  public restartAgent(): { previousStartedAt: string; newStartedAt: string } {
    const prev = this.data.agentStartedAt;
    this.data.agentStartedAt = new Date().toISOString();
    this.addLog({
      step: 'RESTART',
      message: 'Agente QualiArchive reiniciado com sucesso. Base de dados e arquivos preservados intactos.',
      level: 'INFO',
    });
    this.persistSync(this.data);
    return {
      previousStartedAt: prev,
      newStartedAt: this.data.agentStartedAt,
    };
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
