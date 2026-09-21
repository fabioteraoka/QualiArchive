import React, { useState, useEffect } from 'react';
import { QrCode, Smartphone, Wifi, WifiOff, CheckCircle2, AlertTriangle, ShieldCheck, Users, RefreshCw, Power, LogOut, Terminal, ArrowRight, Info } from 'lucide-react';
import { BaileysStatusInfo, DetectedGroup } from '../types';

interface BaileysLocalManagerProps {
  onGroupAuthorized?: () => void;
}

export const BaileysLocalManager: React.FC<BaileysLocalManagerProps> = ({ onGroupAuthorized }) => {
  const [baileys, setBaileys] = useState<BaileysStatusInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [authorizingJid, setAuthorizingJid] = useState<string | null>(null);

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/baileys/status');
      if (res.ok) {
        const data = await res.json();
        setBaileys(data);
      }
    } catch (err) {
      console.error('Falha ao obter status Baileys:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => clearInterval(interval);
  }, []);

  const handleConnect = async () => {
    try {
      setActionLoading(true);
      await fetch('/api/baileys/connect', { method: 'POST' });
      await fetchStatus();
    } catch (err) {
      console.error('Erro ao conectar Baileys:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      setActionLoading(true);
      await fetch('/api/baileys/disconnect', { method: 'POST' });
      await fetchStatus();
    } catch (err) {
      console.error('Erro ao desconectar Baileys:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const handleLogout = async () => {
    if (!confirm('Deseja realmente desconectar e limpar as credenciais salvas? Será necessário escanear um novo QR Code.')) {
      return;
    }
    try {
      setActionLoading(true);
      await fetch('/api/baileys/logout', { method: 'POST' });
      await fetchStatus();
    } catch (err) {
      console.error('Erro ao fazer logout do Baileys:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const [refreshingNameJid, setRefreshingNameJid] = useState<string | null>(null);

  const handleRefreshDetectedGroupName = async (jid: string) => {
    try {
      setRefreshingNameJid(jid);
      const res = await fetch(`/api/groups/${encodeURIComponent(jid)}/refresh-name`, {
        method: 'POST',
      });
      const data = await res.json();
      await fetchStatus();
      if (onGroupAuthorized) onGroupAuthorized();
      if (data.message) {
        setActionMessage(data.message);
        setTimeout(() => setActionMessage(null), 3500);
      }
    } catch (err) {
      console.error('Erro ao atualizar nome do grupo:', err);
    } finally {
      setRefreshingNameJid(null);
    }
  };

  const handleAuthorizeGroup = async (group: DetectedGroup) => {
    try {
      setAuthorizingJid(group.jid);
      const res = await fetch('/api/baileys/authorize-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid: group.jid, name: group.name }),
      });
      if (res.ok) {
        await fetchStatus();
        if (onGroupAuthorized) onGroupAuthorized();
      }
    } catch (err) {
      console.error('Erro ao autorizar grupo detectado:', err);
    } finally {
      setAuthorizingJid(null);
    }
  };

  const isConnected = baileys?.status === 'CONECTADO';
  const isWaitingQR = baileys?.status === 'AGUARDANDO_SCAN' && Boolean(baileys?.qrCodeDataUrl);
  const isGeneratingQR = baileys?.status === 'GERANDO_QR';

  return (
    <div className="space-y-6">
      {/* Toast / Action Message */}
      {actionMessage && (
        <div className="p-3 bg-emerald-600 text-white text-xs font-semibold rounded-lg flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>{actionMessage}</span>
          </div>
          <button
            onClick={() => setActionMessage(null)}
            className="text-white/80 hover:text-white cursor-pointer ml-4"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg">
              <Smartphone className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-bold text-slate-900">Conector Local Direto Baileys (100% Gratuito)</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pareie seu WhatsApp via QR Code diretamente no Node.js local. Sem Evolution API, sem nuvem, sem webhook externo e sem custos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isConnected ? (
            <>
              <button
                onClick={handleDisconnect}
                disabled={actionLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                <span>Desconectar</span>
              </button>
              <button
                onClick={handleLogout}
                disabled={actionLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Limpar Sessão</span>
              </button>
            </>
          ) : (
            <button
              onClick={handleConnect}
              disabled={actionLoading || isGeneratingQR}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-sm transition-all cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              <span>
                {isGeneratingQR
                  ? 'Iniciando Conexão...'
                  : baileys?.hasSavedSession
                  ? 'Reconectar WhatsApp (Sessão Salva)'
                  : 'Conectar WhatsApp / Gerar QR'}
              </span>
            </button>
          )}

          <button
            onClick={fetchStatus}
            title="Atualizar status"
            className="p-2 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Grid: Connection Status & QR Code */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Connection State Card */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 border-b border-slate-100 pb-2">
              Status da Conexão Local Baileys
            </h3>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-3">
                {isConnected ? (
                  <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <Wifi className="w-5 h-5" />
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center">
                    <WifiOff className="w-5 h-5" />
                  </div>
                )}
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-500">Estado:</span>
                    <span
                      className={`text-xs font-extrabold uppercase px-2 py-0.5 rounded ${
                        isConnected
                          ? 'bg-emerald-100 text-emerald-800'
                          : isWaitingQR
                          ? 'bg-amber-100 text-amber-800 animate-pulse'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {baileys?.status || 'DESCONECTADO'}
                    </span>
                    {!isConnected && !isWaitingQR && baileys?.hasSavedSession && (
                      <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                        Sessão Salva no Disco
                      </span>
                    )}
                  </div>
                  {baileys?.phoneNumber && (
                    <p className="text-xs text-slate-600 mt-1 font-mono">
                      Número conectado: <span className="font-bold text-slate-900">+{baileys.phoneNumber}</span>
                    </p>
                  )}
                  {baileys?.connectedAt && (
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Conectado desde: {new Date(baileys.connectedAt).toLocaleTimeString('pt-BR')}
                    </p>
                  )}
                </div>
              </div>

              {!isConnected && !isWaitingQR && (
                <button
                  onClick={handleConnect}
                  disabled={actionLoading}
                  className="px-3 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md cursor-pointer"
                >
                  {baileys?.hasSavedSession ? 'Reconectar' : 'Iniciar'}
                </button>
              )}
            </div>

            {/* Quick instructions */}
            <div className="text-xs text-slate-600 space-y-2 bg-slate-50/80 p-3.5 rounded-lg border border-slate-200">
              <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-blue-600" />
                Como funciona o conector direto Baileys:
              </h4>
              <ol className="list-decimal list-inside space-y-1 text-slate-600">
                <li>O servidor Node.js abre um socket local emulando o WhatsApp Web.</li>
                <li>Você clica em <strong>"Conectar WhatsApp / Gerar QR"</strong> e escaneia o código.</li>
                <li>A sessão é salva localmente na pasta <code className="bg-white px-1 py-0.5 rounded border border-slate-200 text-[11px]">./data/baileys_auth</code>.</li>
                <li>Ao reiniciar o processo, ele se reconecta automaticamente sem exigir novo QR code.</li>
              </ol>
            </div>

            {/* Terminal notice */}
            <div className="flex items-center gap-2 p-3 bg-slate-900 text-slate-200 rounded-lg text-xs font-mono">
              <Terminal className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>O QR Code também é impresso no terminal console do Node.js.</span>
            </div>
          </div>
        </div>

        {/* QR Code Card or Success Display */}
        <div className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col items-center justify-center min-h-[340px] text-center">
            {isConnected ? (
              <div className="space-y-4 py-8">
                <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner">
                  <CheckCircle2 className="w-10 h-10" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">WhatsApp Pareado e Ativo!</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm">
                    O agente está escutando mensagens em tempo real diretamente pelo socket local do Baileys.
                  </p>
                </div>
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 inline-block font-mono">
                  Escuta de grupos e validação de whitelist operacionais
                </div>
              </div>
            ) : isWaitingQR && baileys?.qrCodeDataUrl ? (
              <div className="space-y-3 py-2">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-100 px-2 py-0.5 rounded">
                  Aguardando Leitura pelo WhatsApp
                </span>
                <div className="p-3 bg-white rounded-xl border-2 border-slate-800 shadow-md inline-block">
                  <img
                    src={baileys.qrCodeDataUrl}
                    alt="QR Code WhatsApp"
                    className="w-56 h-56 object-contain"
                  />
                </div>
                <p className="text-xs font-medium text-slate-700">
                  No celular: <strong>WhatsApp &gt; Aparelhos Conectados &gt; Conectar Aparelho</strong>
                </p>
              </div>
            ) : isGeneratingQR ? (
              <div className="space-y-3 py-12 text-slate-500">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto text-emerald-600" />
                <p className="text-xs font-medium">Inicializando Baileys e gerando chave de sessão...</p>
              </div>
            ) : (
              <div className="space-y-3 py-12 text-slate-400">
                <QrCode className="w-12 h-12 mx-auto text-slate-300" />
                <p className="text-xs">Nenhuma sessão ativa. Clique no botão acima para conectar.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Automatic Group Discovery Section (Items 5, 6, 7, 8) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-purple-600" />
              <span>Grupos Detectados Automaticamente pelo Tráfego Real</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Envie qualquer mensagem em um grupo do WhatsApp. O agente captura o JID real e exibe aqui para você autorizá-lo com 1 clique.
            </p>
          </div>
          <span className="text-xs font-mono font-medium text-slate-400 self-start sm:self-auto">
            Total: {baileys?.detectedGroups?.length || 0} grupo(s)
          </span>
        </div>

        {baileys?.detectedGroups && baileys.detectedGroups.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px]">
                <tr>
                  <th className="py-2.5 px-3">Nome / JID do Grupo</th>
                  <th className="py-2.5 px-3">Último Remetente</th>
                  <th className="py-2.5 px-3">Última Mensagem</th>
                  <th className="py-2.5 px-3">Mensagens</th>
                  <th className="py-2.5 px-3">Status na Whitelist</th>
                  <th className="py-2.5 px-3 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {baileys.detectedGroups.map((g) => {
                  const isRefreshingThis = refreshingNameJid === g.jid;
                  const displayName = g.subject || g.name || 'Nome indisponível';
                  const isUnavailable = displayName === 'Nome indisponível';

                  return (
                    <tr key={g.jid} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`font-bold ${
                              isUnavailable ? 'text-amber-700 italic' : 'text-slate-900'
                            }`}
                          >
                            {displayName}
                          </span>
                          <button
                            onClick={() => handleRefreshDetectedGroupName(g.jid)}
                            disabled={isRefreshingThis}
                            title="Atualizar nome oficial no WhatsApp"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-colors cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${isRefreshingThis ? 'animate-spin' : ''}`}
                            />
                            <span>{isRefreshingThis ? 'Buscando...' : 'Atualizar nome'}</span>
                          </button>
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 select-all mt-0.5">{g.jid}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">{g.lastSenderName || 'Desconhecido'}</td>
                      <td className="py-3 px-3 text-slate-500">
                        {new Date(g.lastMessageAt).toLocaleTimeString('pt-BR')}
                      </td>
                      <td className="py-3 px-3 font-mono">{g.messageCount}</td>
                      <td className="py-3 px-3">
                        {g.isAuthorized ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            <CheckCircle2 className="w-3 h-3" /> AUTORIZADO
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            <AlertTriangle className="w-3 h-3" /> NÃO AUTORIZADO
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {g.isAuthorized ? (
                          <span className="text-[11px] text-emerald-600 font-medium">Captura Ativa</span>
                        ) : (
                          <button
                            onClick={() => handleAuthorizeGroup(g)}
                            disabled={authorizingJid === g.jid}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-lg shadow-xs transition-colors cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>{authorizingJid === g.jid ? 'Autorizando...' : 'Autorizar Grupo'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-8 text-center bg-slate-50 rounded-lg border border-dashed border-slate-200 text-slate-400 text-xs">
            <p className="font-medium text-slate-600">Nenhum grupo detectado ainda.</p>
            <p className="mt-1">
              Assim que o WhatsApp estiver conectado, envie qualquer mensagem em um grupo no celular para ele aparecer aqui automaticamente.
            </p>
          </div>
        )}
      </div>

      {/* Limitations and Operational Warnings (Item 25) */}
      <div className="bg-slate-900 text-slate-200 rounded-xl p-5 shadow-sm space-y-3 text-xs">
        <div className="flex items-center gap-2 text-amber-400 font-bold uppercase tracking-wider text-xs">
          <AlertTriangle className="w-4 h-4" />
          <span>Limitações Importantes da Execução Local com Baileys (POC Gratuita)</span>
        </div>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-slate-300">
          <li className="flex items-start gap-1.5">
            <span className="text-amber-400 font-bold">•</span>
            <span><strong>Computador ligado</strong>: O computador/servidor local precisa permanecer ligado.</span>
          </li>
          <li className="flex items-start gap-1.5">
            <span className="text-amber-400 font-bold">•</span>
            <span><strong>Processo ativo</strong>: O comando <code className="text-emerald-400 font-mono">npm run dev</code> ou <code className="text-emerald-400 font-mono">npm start</code> deve continuar em execução no terminal.</span>
          </li>
          <li className="flex items-start gap-1.5">
            <span className="text-amber-400 font-bold">•</span>
            <span><strong>Dependência do WhatsApp Web</strong>: Conexão reversa via WebSocket Baileys que pode expirar se o celular ficar offline por muito tempo.</span>
          </li>
          <li className="flex items-start gap-1.5">
            <span className="text-amber-400 font-bold">•</span>
            <span><strong>Risco de bloqueio de número</strong>: Utilize sempre um chip/número telefônico dedicado para testes, nunca o WhatsApp pessoal de gestores.</span>
          </li>
          <li className="flex items-start gap-1.5 md:col-span-2">
            <span className="text-amber-400 font-bold">•</span>
            <span><strong>Ambiente de Homologação</strong>: Esta configuração é ideal para validar a captura sem custos na fase de POC. Para produção definitiva 24/7 com SLAs corporativos, recomenda-se hospedar o backend Node.js em Cloud Run/VPS com gateway isolado.</span>
          </li>
        </ul>
      </div>
    </div>
  );
};
