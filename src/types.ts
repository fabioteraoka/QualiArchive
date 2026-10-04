export type DocumentStatus =
  | 'RECEBIDO'
  | 'DOWNLOAD_INICIADO'
  | 'CAPTURADO'
  | 'ERRO'
  | 'PENDENTE'
  | 'DUPLICADO';

export type IdentificationStatus =
  | 'PENDENTE'
  | 'IDENTIFICADO'
  | 'REVISAO_MANUAL'
  | 'NAO_IDENTIFICADO';

export type IdentificationMethod =
  | 'REGRAS_METADADOS'
  | 'PADRAO_NOME_ARQUIVO'
  | 'MANUAL'
  | 'NAO_APLICADO';

export interface DocumentRecord {
  id: string; // e.g. DOC-000001
  source: 'WHATSAPP_EVOLUTION_API' | 'WHATSAPP';
  groupId: string;
  groupName: string;
  senderId: string;
  senderName: string;
  whatsappMessageId?: string | null;
  whatsappMediaId?: string | null;
  originalFileName: string;
  storedFileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  receivedAt: string; // ISO String
  capturedAt: string | null; // ISO String
  storagePath: string; // documents/YYYY/MM/<groupId>/DOC-XXXXXX/original.ext
  status: DocumentStatus;
  duplicateOf?: string | null; // ID of first document with same hash
  duplicateDetected?: boolean;
  
  // Classificação Documental inicial (sem OCR ou IA)
  documentType: string; // e.g. 'ORDEM_SERVICO', 'RELATORIO', 'FOTO_CAMPO', 'OUTROS', 'NAO_CLASSIFICADO'
  documentNumber: string | null; // e.g. 'OS-2024-912' ou null
  identificationStatus: IdentificationStatus;
  identificationMethod: IdentificationMethod;
  identificationConfidence: number; // 0.0 a 1.0 (ex: 0.0 padrão, 1.0 se manual)
  
  createdAt: string; // ISO String
  
  // Compatibilidade e metadados auxiliares
  physicalPath?: string;
  internalFileName?: string;
  retryCount?: number;
  lastError?: string | null;
  pageCount?: number;
  syncedToFirebase?: boolean;
}

export interface WhitelistGroup {
  id: string;
  jid: string;
  name: string;
  status: 'ATIVO' | 'INATIVO';
  description?: string;
  authorized?: boolean;
  knownJids?: string[];
  capturedCount: number;
  createdAt: string;
  updatedAt: string;
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS';

export type QueueItemStatus = 'DISCOVERED' | 'QUEUED' | 'DOWNLOADING' | 'PRESERVED' | 'FAILED';

export interface MinimalMediaMessageData {
  key: {
    remoteJid?: string | null;
    id?: string | null;
    fromMe?: boolean | null;
    participant?: string | null;
  };
  message: {
    documentMessage?: any;
    imageMessage?: any;
    videoMessage?: any;
    audioMessage?: any;
  };
  messageTimestamp?: number | string | null;
}

export interface PreservationQueueItem {
  id: string; // queue_<whatsappMessageId>
  whatsappMessageId: string;
  groupId: string;
  groupName: string;
  senderId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  receivedAt: string; // ISO String
  status: QueueItemStatus;
  attempts: number;
  lastError?: string | null;
  documentId?: string | null;
  rawMessageData?: MinimalMediaMessageData | null;
  createdAt: string; // ISO String
  updatedAt: string; // ISO String
}

export interface CaptureLogEntry {
  id: string;
  timestamp: string;
  timeFormatted: string;
  documentId?: string;
  groupId?: string;
  groupName?: string;
  step: string;
  message: string;
  level: LogLevel;
  details?: Record<string, unknown>;
}

export interface ExportPackageRecord {
  id: string; // EXP-YYYY-MM-XXXX
  year: number;
  month: number;
  periodFormatted: string; // YYYY/MM
  totalDocuments: number;
  totalSizeBytes: number;
  zipStoragePath: string;
  zipFileName: string;
  zipSizeBytes: number;
  checksumSha256: string;
  generatedAt: string;
  status: 'CONCLUIDO' | 'PROCESSANDO' | 'ERRO';
  validation: {
    documentsValidated: number;
    hashesMatched: number;
    allMatch: boolean;
    validatedAt: string;
  };
  summary: {
    typesCount: Record<string, number>;
    groupsCount: Record<string, number>;
  };
}

export interface FirebaseConnectionStatus {
  storageMode: 'LOCAL' | 'FIREBASE' | 'local' | 'firebase';
  firebaseStatus?: 'DESATIVADO' | 'OPERACIONAL' | 'INDISPONIVEL' | 'ERRO_PERMISSAO';
  storageLocal?: 'ATIVO' | 'STANDBY' | 'FALHA';
  initialized: boolean;
  projectId: string | null;
  storageBucket: string | null;
  firestoreConnected: boolean;
  storageConnected: boolean;
  authMode: 'SERVICE_ACCOUNT' | 'APPLET_CONFIG' | 'EMULATOR_LOCAL' | 'OFFLINE';
  lastError?: string | null;
  lastSyncError?: string | null;
  firestoreStatus?: 'OPERACIONAL' | 'INDISPONIVEL' | 'DESATIVADO' | 'DESATIVADO_LOCAL' | 'ERRO_PERMISSAO';
  storageStatus?: 'OPERACIONAL' | 'INDISPONIVEL' | 'DESATIVADO' | 'DESATIVADO_LOCAL' | 'BUCKET_INEXISTENTE';
  localFallbackStatus?: 'ATIVO' | 'STANDBY' | 'FALHA';
  collections: {
    documentsCount: number;
    groupsCount: number;
    logsCount: number;
    exportsCount: number;
  };
}

export interface AgentStatusInfo {
  whatsappConnected: boolean;
  connectionMethod: 'GATEWAY_WEB' | 'CLOUD_API_MOCK' | 'WEBHOOK';
  agentRunning: boolean;
  monitoredGroupsCount: number;
  totalCaptured: number;
  totalDuplicates: number;
  totalErrors: number;
  lastReceivedAt: string | null;
  lastReceivedFile: string | null;
  uptimeSeconds: number;
  startedAt: string;
  baileys?: BaileysStatusInfo;
  firebase?: FirebaseConnectionStatus;
}

export interface DetectedGroup {
  jid: string;
  name: string;
  subject?: string;
  lastMessageAt: string;
  lastSenderName?: string;
  messageCount: number;
  isAuthorized: boolean;
  authorized?: boolean;
  active?: boolean;
  detectedAt?: string;
  lastSeenAt?: string;
  participantsCount?: number;
  description?: string;
}

export interface BaileysStatusInfo {
  status: 'DESCONECTADO' | 'GERANDO_QR' | 'AGUARDANDO_SCAN' | 'CONECTADO' | 'ERRO';
  qrCodeDataUrl: string | null;
  phoneNumber: string | null;
  connectedAt: string | null;
  lastDisconnectReason: string | null;
  detectedGroups: DetectedGroup[];
  hasSavedSession?: boolean;
  queueStats?: {
    total: number;
    preserved: number;
    downloading: number;
    queued: number;
    failed: number;
  };
}

export interface DiagnosticInfo {
  serverStatus: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  serverUptimeSeconds: number;
  nodeVersion: string;
  storageMode: 'LOCAL' | 'FIREBASE' | 'local' | 'firebase';
  firebaseStatus: 'DESATIVADO' | 'OPERACIONAL' | 'INDISPONIVEL' | 'ERRO_PERMISSAO';
  storageLocalStatus: 'ATIVO' | 'STANDBY' | 'FALHA';
  statusFirestore: 'OPERACIONAL' | 'INDISPONIVEL' | 'DESATIVADO' | 'DESATIVADO_LOCAL' | 'ERRO_PERMISSAO';
  statusStorage: 'OPERACIONAL' | 'INDISPONIVEL' | 'DESATIVADO' | 'DESATIVADO_LOCAL' | 'BUCKET_INEXISTENTE';
  statusLocalFallback: 'ATIVO' | 'STANDBY' | 'FALHA';
  lastSyncError: string | null;
  localStoragePath: string;
  localDatabasePath: string;
  localBaileysPath: string;
  evolutionApiConfigured: boolean;
  evolutionApiUrl: string | null;
  evolutionInstanceName: string | null;
  evolutionApiReachable: boolean;
  webhookEndpoint: string;
  webhookSecretConfigured: boolean;
  lastEventReceived: {
    timestamp: string | null;
    step: string | null;
    groupJid: string | null;
    fileName: string | null;
  } | null;
  lastError: string | null;
}

export interface MandatoryTestCase {
  id: number;
  name: string;
  description: string;
  fileSample: string;
  fileType: string;
  targetGroup: string;
  expectedResult: string;
  status: 'PENDING' | 'RUNNING' | 'PASSED' | 'FAILED';
  resultDetails?: string;
  documentId?: string;
  executionTimestamp?: string;
}
