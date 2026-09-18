export type DocumentStatus =
  | 'RECEBIDO'
  | 'DOWNLOAD_INICIADO'
  | 'CAPTURADO'
  | 'ERRO'
  | 'PENDENTE'
  | 'DUPLICADO';

export interface DocumentRecord {
  id: string; // e.g. DOC-000001
  source: 'WHATSAPP_EVOLUTION_API' | 'WHATSAPP';
  whatsappMessageId?: string | null;
  mediaId?: string | null;
  groupId: string;
  groupName: string;
  senderId: string;
  senderName: string;
  originalFileName: string;
  internalFileName: string;
  storedFileName?: string; // backwards compatibility alias
  mimeType: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  receivedAt: string; // ISO String
  capturedAt: string | null; // ISO String
  status: DocumentStatus;
  storagePath: string;
  retryCount: number;
  lastError?: string | null;
  errorMessage?: string | null; // backwards compatibility alias
  duplicateDetected: boolean;
  duplicateOf?: string | null; // ID of first document with same hash
  createdAt: string;
  pageCount?: number;
}

export interface WhitelistGroup {
  id: string;
  jid: string;
  name: string;
  status: 'ATIVO' | 'INATIVO';
  description?: string;
  capturedCount: number;
  createdAt: string;
  updatedAt: string;
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS';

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
}

export interface BaileysStatusInfo {
  status: 'DESCONECTADO' | 'GERANDO_QR' | 'AGUARDANDO_SCAN' | 'CONECTADO' | 'ERRO';
  qrCodeDataUrl: string | null;
  phoneNumber: string | null;
  connectedAt: string | null;
  lastDisconnectReason: string | null;
  detectedGroups: DetectedGroup[];
}

export interface DiagnosticInfo {
  serverStatus: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  serverUptimeSeconds: number;
  nodeVersion: string;
  evolutionApiConfigured: boolean;
  evolutionApiUrl: string | null; // URL only, NO keys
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
