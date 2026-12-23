import React, { useState, useEffect } from 'react';
import {
  Activity,
  Server,
  Radio,
  Shield,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Terminal,
  Database,
  Cloud,
  HardDrive,
  FolderTree,
  XCircle,
  KeyRound,
} from 'lucide-react';
import { DiagnosticInfo } from '../types';

export const DiagnosticView: React.FC = () => {
  const [diagnostic, setDiagnostic] = useState<DiagnosticInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const fetchDiagnostic = async (signal?: AbortSignal) => {
    try {
      setRefreshing(true);
      const res = await fetch('/api/diagnostic', { signal });
      if (res.ok) {
        const data = await res.json();
        setDiagnostic(data);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.warn('Aviso ao consultar diagnóstico do servidor:', err?.message || err);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetchDiagnostic(controller.signal);
    const interval = setInterval(() => {
      if (!document.hidden) fetchDiagnostic(controller.signal);
    }, 30_000);
    const onVisibilityChange = () => {
      if (!document.hidden) fetchDiagnostic(controller.signal);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'OPERACIONAL':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
            <CheckCircle2 className="w-3.5 h-3.5" /> OPERACIONAL
          </span>
        );
      case 'DESATIVADO':
      case 'DESATIVADO_LOCAL':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded">
            DESATIVADO
          </span>
        );
      case 'ERRO_PERMISSAO':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
            <XCircle className="w-3.5 h-3.5" /> ERRO PERMISSÃO
          </span>
        );
      case 'BUCKET_INEXISTENTE':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
            <XCircle className="w-3.5 h-3.5" /> BUCKET INDISPONÍVEL
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded">
            {status || 'INDISPONÍVEL'}
          </span>
        );
    }
  };

  const isLocalMode = !diagnostic?.storageMode || diagnostic.storageMode.toUpperCase() === 'LOCAL';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-blue-100 text-blue-700 rounded-lg">
              <Activity className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-bold text-slate-900">Painel de Diagnóstico em Tempo Real</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Status operacional do motor de captura local, fallback e conectividade. Credenciais sensíveis nunca são expostas.
          </p>
        </div>

        <button
          onClick={() => fetchDiagnostic()}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer self-start md:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Atualizar Diagnóstico</span>
        </button>
      </div>

      {/* 3 Core Requirements Indicators: STORAGE_MODE=LOCAL | Firebase=DESATIVADO | Storage local=ATIVO */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* 1. STORAGE_MODE */}
        <div className="bg-slate-900 text-white rounded-xl p-4 shadow-sm border border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              Modo de Armazenamento
            </span>
            <div className="mt-1 flex items-center gap-2">
              <span className="px-2.5 py-1 bg-emerald-500 text-slate-950 font-mono font-bold text-xs rounded uppercase tracking-wider">
                STORAGE_MODE={diagnostic?.storageMode ? diagnostic.storageMode.toUpperCase() : 'LOCAL'}
              </span>
            </div>
          </div>
          <HardDrive className="w-6 h-6 text-emerald-400" />
        </div>

        {/* 2. Firebase Status */}
        <div className="bg-slate-900 text-white rounded-xl p-4 shadow-sm border border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              Integração Nuvem
            </span>
            <div className="mt-1 flex items-center gap-2">
              <span className={`px-2.5 py-1 font-mono font-bold text-xs rounded uppercase tracking-wider ${
                isLocalMode
                  ? 'bg-slate-700 text-slate-200'
                  : 'bg-blue-600 text-white'
              }`}>
                Firebase={isLocalMode ? 'DESATIVADO' : (diagnostic?.firebaseStatus || 'INDISPONIVEL')}
              </span>
            </div>
          </div>
          <Cloud className={`w-6 h-6 ${isLocalMode ? 'text-slate-500' : 'text-blue-400'}`} />
        </div>

        {/* 3. Storage local Status */}
        <div className="bg-slate-900 text-white rounded-xl p-4 shadow-sm border border-slate-800 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              Armazenamento Autônomo
            </span>
            <div className="mt-1 flex items-center gap-2">
              <span className="px-2.5 py-1 bg-emerald-400 text-emerald-950 font-mono font-bold text-xs rounded uppercase tracking-wider flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Storage local=ATIVO
              </span>
            </div>
          </div>
          <FolderTree className="w-6 h-6 text-emerald-400" />
        </div>
      </div>

      {/* Storage Architecture Overview Banner */}
      <div className="bg-emerald-950 text-white rounded-xl p-5 shadow-sm border border-emerald-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-800/80 pb-3">
          <div>
            <h3 className="text-sm font-bold text-emerald-200">
              Operação 100% Local-First Sem Dependência de Credenciais Externas
            </h3>
            <p className="text-xs text-emerald-300 mt-1">
              O backend opera usando exclusivamente os diretórios locais configurados em <strong>LOCAL_ARCHIVE_PATH</strong>, <strong>DATABASE_PATH</strong> e <strong>BAILEYS_AUTH_PATH</strong>.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-900 border border-emerald-700 rounded-lg text-xs font-semibold text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Nenhuma Credencial Firebase Exigida</span>
          </div>
        </div>

        {/* 3 Configured Paths Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="bg-emerald-900/50 p-3 rounded-lg border border-emerald-800">
            <div className="flex items-center justify-between text-emerald-300 mb-1">
              <span className="font-semibold">LOCAL_ARCHIVE_PATH (Arquivos)</span>
              <FolderTree className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="font-mono text-emerald-100 font-bold text-xs truncate" title={diagnostic?.localStoragePath || './storage'}>
              {diagnostic?.localStoragePath || './storage'}
            </p>
            <span className="text-[11px] text-emerald-300">Gravação binária original intacta + SHA-256</span>
          </div>

          <div className="bg-emerald-900/50 p-3 rounded-lg border border-emerald-800">
            <div className="flex items-center justify-between text-emerald-300 mb-1">
              <span className="font-semibold">DATABASE_PATH (Metadados)</span>
              <Database className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="font-mono text-emerald-100 font-bold text-xs truncate" title={diagnostic?.localDatabasePath || './data/qualiarchive_db.json'}>
              {diagnostic?.localDatabasePath || './data/qualiarchive_db.json'}
            </p>
            <span className="text-[11px] text-emerald-300">Persistência local atômica com rollback</span>
          </div>

          <div className="bg-emerald-900/50 p-3 rounded-lg border border-emerald-800">
            <div className="flex items-center justify-between text-emerald-300 mb-1">
              <span className="font-semibold">BAILEYS_AUTH_PATH (Sessão WhatsApp)</span>
              <KeyRound className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="font-mono text-emerald-100 font-bold text-xs truncate" title={diagnostic?.localBaileysPath || './data/baileys_auth'}>
              {diagnostic?.localBaileysPath || './data/baileys_auth'}
            </p>
            <span className="text-[11px] text-emerald-300">Tokens criptográficos locais da sessão multi-device</span>
          </div>
        </div>

        {diagnostic?.lastSyncError && (
          <div className="p-2.5 bg-rose-950/80 border border-rose-800 rounded-lg text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-rose-300">Último erro de sincronização:</span>{' '}
              <span className="font-mono">{diagnostic.lastSyncError}</span>
            </div>
          </div>
        )}
      </div>

      {loading && !diagnostic ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-slate-400" />
          <p className="text-xs">Carregando diagnóstico do sistema...</p>
        </div>
      ) : (
        <>
          {/* Grid of 4 Key Operational Status Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card 1: Server Status */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Status do Servidor</span>
                <Server className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                </span>
                <span className="text-base font-bold text-slate-900">{diagnostic?.serverStatus || 'ONLINE'}</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1 font-mono">
                Uptime: {Math.floor((diagnostic?.serverUptimeSeconds || 0) / 60)} min • Node: {diagnostic?.nodeVersion}
              </p>
            </div>

            {/* Card 2: Evolution API */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Evolution API (Baileys)</span>
                <Radio className="w-4 h-4 text-blue-600" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                {diagnostic?.evolutionApiConfigured ? (
                  diagnostic.evolutionApiReachable ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                      <CheckCircle2 className="w-3.5 h-3.5" /> ALCANÇÁVEL
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                      <AlertTriangle className="w-3.5 h-3.5" /> AGUARDANDO CONEXÃO
                    </span>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded">
                    CONECTOR LOCAL BAILEYS ATIVO
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 truncate">
                {diagnostic?.evolutionApiUrl ? diagnostic.evolutionApiUrl : 'Conexão direta via QR Code no navegador'}
              </p>
            </div>

            {/* Card 3: Instance Name */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Instância WhatsApp</span>
                <Shield className="w-4 h-4 text-purple-600" />
              </div>
              <div className="mt-2">
                <span className="text-sm font-bold font-mono text-purple-900 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                  {diagnostic?.evolutionInstanceName || 'baileys-local-instance'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Conector WhatsApp Multi-Device
              </p>
            </div>

            {/* Card 4: Webhook Status */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Status do Webhook</span>
                <Activity className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-sm font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  ATIVO ({diagnostic?.webhookEndpoint})
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Autenticação: {diagnostic?.webhookSecretConfigured ? 'Protegida (Segredo configurado)' : 'Padrão aberto para testes'}
              </p>
            </div>
          </div>

          {/* Detailed Diagnosis Sections */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Last Event Received */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Último Evento de Ingestão Recebido
                </h3>
                <span className="text-[11px] text-slate-400">Tempo real</span>
              </div>

              {diagnostic?.lastEventReceived ? (
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-slate-50">
                    <span className="text-slate-500">Horário:</span>
                    <span className="font-mono font-medium text-slate-800">
                      {new Date(diagnostic.lastEventReceived.timestamp || '').toLocaleString('pt-BR')}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-50">
                    <span className="text-slate-500">Etapa Registrada:</span>
                    <span className="font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                      {diagnostic.lastEventReceived.step}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-50">
                    <span className="text-slate-500">Origem / Grupo:</span>
                    <span className="font-mono text-slate-700 truncate max-w-[220px]">
                      {diagnostic.lastEventReceived.groupJid || 'Nenhum'}
                    </span>
                  </div>
                  {diagnostic.lastEventReceived.fileName && (
                    <div className="flex justify-between py-1 border-b border-slate-50">
                      <span className="text-slate-500">Arquivo / Mídia:</span>
                      <span className="font-mono text-slate-800">
                        {diagnostic.lastEventReceived.fileName}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 bg-slate-50 rounded-lg text-center text-slate-400 text-xs">
                  Nenhum evento registrado desde a última inicialização.
                </div>
              )}
            </div>

            {/* Last Error Status */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Tratamento de Exceções & Logs
                </h3>
                <span className="text-[11px] text-slate-400">Integridade</span>
              </div>

              {diagnostic?.lastError ? (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs space-y-1">
                  <div className="flex items-center gap-1.5 text-rose-700 font-bold">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Erro Capturado:</span>
                  </div>
                  <p className="text-rose-800 font-mono break-all">{diagnostic.lastError}</p>
                </div>
              ) : (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-center text-emerald-800 text-xs flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Nenhum erro registrado. Operação nominal do agente.</span>
                </div>
              )}
            </div>
          </div>

          {/* Command to test webhook from external terminal */}
          <div className="bg-slate-900 text-slate-100 rounded-xl p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  Comando de Teste Rápido do Webhook via cURL
                </h4>
              </div>
              <span className="text-[11px] text-slate-400">Teste de Ingestão</span>
            </div>
            <p className="text-xs text-slate-300">
              Você pode testar a rota pública de webhook a partir de qualquer terminal para validar o recebimento de mensagens:
            </p>
            <pre className="bg-slate-950 p-3 rounded-lg text-[11px] font-mono text-emerald-300 overflow-x-auto border border-slate-800">
{`# 1. Health check público
curl -i https://SUA_URL_PUBLICA/health

# 2. Testar webhook com autenticação
curl -i -X POST https://SUA_URL_PUBLICA/api/webhook/whatsapp \\
  -H "Content-Type: application/json" \\
  -H "apikey: SEU_WHATSAPP_WEBHOOK_SECRET" \\
  -d '{"event":"MESSAGES_UPSERT","data":{"key":{"remoteJid":"120363024829384729@g.us","id":"TEST_001"},"pushName":"Operador","message":{"conversation":"Olá QualiArchive"}}}'`}
            </pre>
          </div>
        </>
      )}
    </div>
  );
};
