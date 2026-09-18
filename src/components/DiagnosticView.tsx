import React, { useState, useEffect } from 'react';
import { Activity, Server, Radio, Shield, AlertTriangle, CheckCircle2, RefreshCw, Terminal, ExternalLink } from 'lucide-react';
import { DiagnosticInfo } from '../types';

export const DiagnosticView: React.FC = () => {
  const [diagnostic, setDiagnostic] = useState<DiagnosticInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const fetchDiagnostic = async () => {
    try {
      setRefreshing(true);
      const res = await fetch('/api/diagnostic');
      if (res.ok) {
        const data = await res.json();
        setDiagnostic(data);
      }
    } catch (err) {
      console.error('Failed to load diagnostic data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchDiagnostic();
    const interval = setInterval(fetchDiagnostic, 5000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-blue-100 text-blue-700 rounded-lg">
              <Activity className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-bold text-slate-900">Modo de Diagnóstico em Tempo Real</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Status operacional do servidor, Evolution API e Webhook do WhatsApp. Nenhuma credencial ou segredo é exposto.
          </p>
        </div>

        <button
          onClick={fetchDiagnostic}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer self-start md:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Atualizar Diagnóstico</span>
        </button>
      </div>

      {/* Aviso de Limitação do Playground (Item 13) */}
      <div className="bg-amber-50 border border-amber-200/90 rounded-xl p-4 shadow-xs flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-900 leading-relaxed">
          <p className="font-semibold text-amber-950">
            O Playground permite testar a aplicação, mas não mantém um endpoint público persistente para receber eventos externos do WhatsApp. A captura real exige publicar o backend em um ambiente externo.
          </p>
          <p className="text-[11px] text-amber-700 mt-1">
            Motivo técnico: a URL de preview do AI Studio (`ais-dev-...run.app`) exige autenticação de sessão e cookies do Google no navegador (redireciona chamadas com HTTP 302 para login), impedindo que servidores de webhook externos sem cookies de navegador consigam entregar eventos POST. Além disso, o contêiner de desenvolvimento é suspenso quando o usuário fecha a aba do navegador.
          </p>
        </div>
      </div>

      {loading && !diagnostic ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-slate-400" />
          <p className="text-xs">Carregando diagnóstico do sistema...</p>
        </div>
      ) : (
        <>
          {/* Grid of 4 Key Status Cards */}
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
                    NÃO CONFIGURADA NO .ENV
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 truncate">
                {diagnostic?.evolutionApiUrl ? diagnostic.evolutionApiUrl : 'Aguardando EVOLUTION_API_URL'}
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
                  {diagnostic?.evolutionInstanceName || 'Não informada'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Definida em EVOLUTION_INSTANCE_NAME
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
                Autenticação Segredo: {diagnostic?.webhookSecretConfigured ? 'Ativada (Protegido)' : 'Opcional / Aberto'}
              </p>
            </div>
          </div>

          {/* Detailed Diagnosis Sections */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Last Event Received */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Último Evento de Webhook Recebido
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
                    <span className="text-slate-500">JID do Grupo / Origem:</span>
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
                  Nenhum evento de webhook registrado desde a última inicialização.
                </div>
              )}
            </div>

            {/* Last Error Status */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Último Erro do Agente
                </h3>
                <span className="text-[11px] text-slate-400">Tratamento de Exceções</span>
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
                  <span>Nenhum erro registrado no agente. Operação nominal.</span>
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
              <span className="text-[11px] text-slate-400">Teste Externo</span>
            </div>
            <p className="text-xs text-slate-300">
              Você pode testar a rota pública de webhook a partir de qualquer terminal para validar conectividade e cabeçalho de autenticação:
            </p>
            <pre className="bg-slate-950 p-3 rounded-lg text-[11px] font-mono text-emerald-300 overflow-x-auto border border-slate-800">
{`# 1. Testar health check público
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
