import React, { useState, useEffect } from 'react';
import {
  QrCode,
  Smartphone,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Users,
  RefreshCw,
  Power,
  LogOut,
  Terminal,
  ArrowRight,
  Info,
  Database,
  Sparkles,
  CheckCheck,
  Save,
  Check,
  FolderOpen,
  HardDrive,
  Copy,
  XCircle,
  Download,
  FileText,
  ExternalLink,
  Folder,
  Clock,
  FileCode,
  FolderArchive,
  Trash2,
} from 'lucide-react';
import { BaileysStatusInfo, DetectedGroup } from '../types';

interface BaileysLocalManagerProps {
  onGroupAuthorized?: () => void;
  onOpenStorageFolder?: () => void;
}

export const BaileysLocalManager: React.FC<BaileysLocalManagerProps> = ({
  onGroupAuthorized,
  onOpenStorageFolder,
}) => {
  const [baileys, setBaileys] = useState<BaileysStatusInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [authorizingJid, setAuthorizingJid] = useState<string | null>(null);
  const [deauthorizingJid, setDeauthorizingJid] = useState<string | null>(null);
  const [isAuthorizingAll, setIsAuthorizingAll] = useState<boolean>(false);
  const [isSyncingGroups, setIsSyncingGroups] = useState<boolean>(false);
  const [autoAuthorize, setAutoAuthorize] = useState<boolean>(false);
  const [isTogglingAutoAuth, setIsTogglingAutoAuth] = useState<boolean>(false);

  // Storage path state
  const [storagePath, setStoragePath] = useState<string>('');
  const [customPathInput, setCustomPathInput] = useState<string>('');
  const [isSavingPath, setIsSavingPath] = useState<boolean>(false);
  const [isVerifyingPath, setIsVerifyingPath] = useState<boolean>(false);
  const [copiedPath, setCopiedPath] = useState<boolean>(false);
  const [openingFolder, setOpeningFolder] = useState<boolean>(false);
  const [storageFeedback, setStorageFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // ZIP Batch Threshold & Granularity state (configuração pré-login/conexão)
  const [zipThresholdMb, setZipThresholdMb] = useState<number>(50);
  const [zipGranularity, setZipGranularity] = useState<'daily' | 'monthly'>('daily');
  const [customZipInputMb, setCustomZipInputMb] = useState<string>('50');
  const [isSavingZipThreshold, setIsSavingZipThreshold] = useState<boolean>(false);
  const [zipConfigFeedback, setZipConfigFeedback] = useState<string | null>(null);

  const fetchZipConfig = async () => {
    try {
      const res = await fetch('/api/exports/auto-status');
      if (res.ok) {
        const data = await res.json();
        const mb = Math.round((data.thresholdBytes || 52428800) / (1024 * 1024));
        setZipThresholdMb(mb);
        setCustomZipInputMb(String(mb));
        if (data.granularity === 'daily' || data.granularity === 'monthly') {
          setZipGranularity(data.granularity);
        }
      }
    } catch {}
  };

  const handleSelectZipThreshold = async (mb: number, gran: 'daily' | 'monthly' = zipGranularity) => {
    try {
      setIsSavingZipThreshold(true);
      setCustomZipInputMb(String(mb));
      const bytes = mb * 1024 * 1024;
      const res = await fetch('/api/exports/auto-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thresholdBytes: bytes, granularity: gran }),
      });
      if (res.ok) {
        setZipThresholdMb(mb);
        setZipGranularity(gran);
        const granLabel = gran === 'daily' ? 'diário' : 'mensal';
        setZipConfigFeedback(`Configurado: ${mb} MB (${granLabel})!`);
        setTimeout(() => setZipConfigFeedback(null), 3500);
      }
    } catch {
      setZipConfigFeedback('Erro ao salvar tamanho do ZIP.');
    } finally {
      setIsSavingZipThreshold(false);
    }
  };
  const [storedFiles, setStoredFiles] = useState<any[]>([]);
  const [totalStorageBytes, setTotalStorageBytes] = useState<number>(0);
  const [queueItems, setQueueItems] = useState<any[]>([]);
  const [isRetryingQueue, setIsRetryingQueue] = useState<boolean>(false);
  const [syncingLocal, setSyncingLocal] = useState<boolean>(false);
  const [showQueueDetails, setShowQueueDetails] = useState<boolean>(false);

  const fetchStatus = async (signal?: AbortSignal) => {
    try {
      const resStatus = await fetch('/api/baileys/status', { signal });
      if (resStatus.ok) {
        const data = await resStatus.json();
        setBaileys(data);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.warn('Aviso ao consultar status do Baileys:', err?.message || err);
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchQueue = async () => {
    try {
      const res = await fetch('/api/baileys/queue');
      if (res.ok) {
        const data = await res.json();
        setQueueItems(data.items || []);
      }
    } catch (_) {}
  };

  const handleRetryFailedQueue = async () => {
    try {
      setIsRetryingQueue(true);
      const res = await fetch('/api/baileys/queue/retry-failed', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setActionMessage(data.message || 'Itens reenfileirados para download com sucesso!');
        await fetchStatus();
        await fetchQueue();
      } else {
        setActionMessage(data.error || 'Erro ao reprocessar fila.');
      }
    } catch (err: any) {
      setActionMessage(`Falha: ${err.message || err}`);
    } finally {
      setIsRetryingQueue(false);
    }
  };

  const fetchStorageConfig = async () => {
    try {
      const res = await fetch('/api/storage/config');
      if (res.ok) {
        const data = await res.json();
        const activePath = data.configuredPath || data.currentPath || '';
        setStoragePath(activePath);
        // Só atualiza input se estiver vazio para não sobrescrever enquanto o usuário digita
        setCustomPathInput((prev) => prev ? prev : activePath);
      }
    } catch (_) {}
  };

  const fetchStoredFiles = async () => {
    try {
      const res = await fetch('/api/storage/explore');
      if (res.ok) {
        const data = await res.json();
        setStoredFiles(data.files || []);
        setTotalStorageBytes(data.totalSizeBytes || 0);
      }
    } catch (_) {}
  };

  const formatBytes = (bytes: number): string => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const fetchAutoAuthorize = async () => {
    try {
      const res = await fetch('/api/baileys/auto-authorize');
      if (res.ok) {
        const data = await res.json();
        setAutoAuthorize(Boolean(data.autoAuthorize));
      }
    } catch (_) {}
  };

  const handleToggleAutoAuthorize = async () => {
    try {
      setIsTogglingAutoAuth(true);
      const newState = !autoAuthorize;
      const res = await fetch('/api/baileys/auto-authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: newState }),
      });
      const data = await res.json();
      if (res.ok) {
        setAutoAuthorize(newState);
        setActionMessage(data.message || (newState ? 'Auto-autorização ativada: novos grupos detectados serão autorizados automaticamente.' : 'Auto-autorização desativada.'));
        setTimeout(() => setActionMessage(null), 4000);
        if (newState) {
          handleAuthorizeAllDetected();
        }
      }
    } catch (err: any) {
      console.error('Erro ao alternar auto-autorização:', err);
    } finally {
      setIsTogglingAutoAuth(false);
    }
  };

  const handleAuthorizeAllDetected = async () => {
    try {
      setIsAuthorizingAll(true);
      const res = await fetch('/api/baileys/authorize-all-groups', {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        setActionMessage(data.message || 'Todos os grupos detectados foram autorizados e gravados no SQLite com sucesso!');
        setTimeout(() => setActionMessage(null), 4500);
        await fetchStatus();
        if (onGroupAuthorized) onGroupAuthorized();
      } else {
        setActionMessage(data.error || 'Falha ao autorizar grupos detectados.');
      }
    } catch (err) {
      console.error('Erro ao autorizar todos os grupos:', err);
    } finally {
      setIsAuthorizingAll(false);
    }
  };

  const triggerZipDownload = () => {
    const link = document.createElement('a');
    link.href = '/api/storage/download-all-zip';
    link.download = 'QualiArchive_Arquivos_Computador.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  useEffect(() => {
    const controller = new AbortController();
    fetchStatus(controller.signal);
    fetchStorageConfig();
    fetchStoredFiles();
    fetchQueue();
    fetchAutoAuthorize();
    fetchZipConfig();
    const refresh = () => {
      if (document.hidden) return;
      fetchStatus(controller.signal);
      fetchStoredFiles();
      fetchQueue();
    };
    const interval = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const handleDownloadWindowsHelper = () => {
    const batContent = `@echo off
chcp 65001 >nul
echo ====================================================
echo  QualiArchive - Instalador da Pasta de Arquivos
echo ====================================================
echo.
set "DEST_DIR=C:\\QualiArchive\\Arquivos"
if not exist "%DEST_DIR%" (
    echo [1/3] Criando pasta: %DEST_DIR% ...
    mkdir "%DEST_DIR%"
) else (
    echo [1/3] Pasta %DEST_DIR% ja existe.
)

echo.
set "ZIP_PATH=%USERPROFILE%\\Downloads\\QualiArchive_Arquivos_Computador.zip"
if exist "%ZIP_PATH%" (
    echo [2/3] Localizado %ZIP_PATH%
    echo Extraindo arquivos para %DEST_DIR% ...
    powershell -NoProfile -Command "Expand-Archive -Path '%ZIP_PATH%' -DestinationPath '%DEST_DIR%' -Force"
    echo [3/3] Arquivos extraidos com sucesso para %DEST_DIR%!
) else (
    echo [2/3] Arquivo ZIP ainda nao baixado em Downloads.
    echo Baixe o ZIP pelo botao 'Baixar Pasta Completa (ZIP)' no QualiArchive e rode este script novamente.
)

echo.
echo Abrindo a pasta no Windows Explorer...
explorer "%DEST_DIR%"
echo Concluido!
pause
`;
    const blob = new Blob([batContent], { type: 'application/x-bat' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Instalar_Pasta_QualiArchive_Windows.bat';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const [isSyncingAllGroups, setIsSyncingAllGroups] = useState(false);

  const handleSyncToLocalComputer = async () => {
    setStorageFeedback(null);
    setSyncingLocal(true);
    try {
      triggerZipDownload();
      setStorageFeedback({
        type: 'success',
        message: 'Download do pacote ZIP iniciado com sucesso! Todos os arquivos estão organizados por grupo e data. Para mantê-los no caminho C:\\QualiArchive\\Arquivos, basta extrair o arquivo ZIP no seu computador.',
      });
    } catch (err: any) {
      triggerZipDownload();
      setStorageFeedback({
        type: 'success',
        message: 'Download do pacote ZIP iniciado! Extraia o conteúdo na pasta C:\\QualiArchive\\Arquivos.',
      });
    } finally {
      setSyncingLocal(false);
    }
  };

  const handleSyncAllAuthorizedGroups = async () => {
    setIsSyncingAllGroups(true);
    setStorageFeedback(null);
    try {
      const res = await fetch('/api/baileys/sync-all-authorized-groups', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setStorageFeedback({
          type: 'success',
          message: data.message || `Varredura concluída com sucesso em todos os ${data.groupsCount || 0} grupos autorizados!`,
        });
        await fetchStatus();
        await fetchQueue();
        await fetchStoredFiles();
      } else {
        setStorageFeedback({
          type: 'error',
          message: data.error || 'Falha ao sincronizar grupos autorizados.',
        });
      }
    } catch {
      setStorageFeedback({
        type: 'error',
        message: 'Erro na comunicação com o servidor ao sincronizar grupos.',
      });
    } finally {
      setIsSyncingAllGroups(false);
    }
  };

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

  const [isCleaningTestData, setIsCleaningTestData] = useState(false);

  const handleCleanTestData = async () => {
    try {
      setIsCleaningTestData(true);
      const res = await fetch('/api/maintenance/clean-test-data', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setActionMessage(data.message || 'Ambiente limpo e preparado para produção com 0 grupos/arquivos de teste!');
        setTimeout(() => setActionMessage(null), 4000);
        await fetchStatus();
        await fetchStoredFiles();
        if (onGroupAuthorized) onGroupAuthorized();
      } else {
        setActionMessage(data.error || 'Erro ao limpar dados de teste.');
      }
    } catch {
      setActionMessage('Falha ao conectar com o servidor.');
    } finally {
      setIsCleaningTestData(false);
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
        setActionMessage(`Grupo "${group.name || group.jid}" registrado com sucesso no banco local SQLite!`);
        setTimeout(() => setActionMessage(null), 3500);
        await fetchStatus();
        if (onGroupAuthorized) onGroupAuthorized();
      }
    } catch (err) {
      console.error('Erro ao autorizar grupo detectado:', err);
    } finally {
      setAuthorizingJid(null);
    }
  };

  const handleDeauthorizeGroup = async (group: DetectedGroup) => {
    try {
      setDeauthorizingJid(group.jid);
      const res = await fetch('/api/baileys/deauthorize-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid: group.jid }),
      });
      if (res.ok) {
        setActionMessage(`Grupo "${group.name || group.jid}" desautorizado com sucesso.`);
        setTimeout(() => setActionMessage(null), 3500);
        await fetchStatus();
        if (onGroupAuthorized) onGroupAuthorized();
      }
    } catch (err) {
      console.error('Erro ao desautorizar grupo:', err);
    } finally {
      setDeauthorizingJid(null);
    }
  };

  const handleOpenStorageFolder = async () => {
    if (onOpenStorageFolder) {
      onOpenStorageFolder();
    }
    try {
      setOpeningFolder(true);
      const res = await fetch('/api/storage/open-folder', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setActionMessage(`Pasta: ${data.currentPath}. Visualização aberta na tela.`);
        setTimeout(() => setActionMessage(null), 4000);
      }
    } catch (_) {
      setActionMessage('Você pode visualizar e baixar os arquivos diretamente na tela.');
      setTimeout(() => setActionMessage(null), 4000);
    } finally {
      setOpeningFolder(false);
    }
  };

  const handleSaveStoragePath = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPathInput.trim()) return;
    try {
      setIsSavingPath(true);
      setStorageFeedback(null);
      const res = await fetch('/api/storage/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: customPathInput.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        const saved = data.configuredPath || data.currentPath;
        setStoragePath(saved);
        setCustomPathInput(saved);
        setStorageFeedback({
          type: 'success',
          message: data.message || `Pasta de gravação atualizada com sucesso para: ${saved}`,
        });
        await fetchStoredFiles();
        setTimeout(() => setStorageFeedback(null), 5000);
      } else {
        setStorageFeedback({
          type: 'error',
          message: data.error || 'Erro ao alterar pasta.',
        });
      }
    } catch (_) {
      setStorageFeedback({
        type: 'error',
        message: 'Erro na comunicação com o servidor.',
      });
    } finally {
      setIsSavingPath(false);
    }
  };

  const handleVerifyStoragePath = async () => {
    try {
      setIsVerifyingPath(true);
      setStorageFeedback(null);
      const res = await fetch('/api/storage/verify', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setStorageFeedback({
          type: 'success',
          message: data.message || 'Pasta testada: permissão de leitura e gravação confirmada com sucesso!',
        });
        setTimeout(() => setStorageFeedback(null), 5000);
      } else {
        setStorageFeedback({
          type: 'error',
          message: data.error || 'Falha ao testar permissões na pasta.',
        });
      }
    } catch (_) {
      setStorageFeedback({
        type: 'error',
        message: 'Erro ao verificar pasta no servidor.',
      });
    } finally {
      setIsVerifyingPath(false);
    }
  };

  const handleCopyStoragePath = () => {
    if (!storagePath) return;
    navigator.clipboard?.writeText(storagePath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 2000);
  };

  const handleSyncActiveGroups = async () => {
    try {
      setIsSyncingGroups(true);
      const res = await fetch('/api/baileys/sync-groups', {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        setActionMessage('Grupos do WhatsApp sincronizados com o banco local com sucesso.');
        setTimeout(() => setActionMessage(null), 3500);
        await fetchStatus();
        if (onGroupAuthorized) onGroupAuthorized();
      }
    } catch (err) {
      console.error('Erro ao sincronizar grupos:', err);
    } finally {
      setIsSyncingGroups(false);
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

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleCleanTestData}
            disabled={isCleaningTestData}
            title="Limpar todos os grupos e documentos de teste para entrar em produção"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className={`w-3.5 h-3.5 ${isCleaningTestData ? 'animate-spin' : ''}`} />
            <span>{isCleaningTestData ? 'Limpando...' : 'Limpar Testes (Produção)'}</span>
          </button>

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
            onClick={() => fetchStatus()}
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
          {/* Card: Configuração Prévia do Tamanho do ZIP */}
          <div className="bg-white border-2 border-emerald-500/30 rounded-xl p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg">
                  <FolderArchive className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Modo e Tamanho do Pacote ZIP (Lotes de Exportação)
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Configure antes de conectar para agrupar por dia ou mês no tamanho desejado
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                {zipThresholdMb} MB ({zipGranularity === 'daily' ? 'Diário' : 'Mensal'})
              </span>
            </div>

            {/* Granularity Choice: Por Dia vs Por Mês */}
            <div className="space-y-1">
              <span className="text-[11px] font-bold text-slate-700 block">
                Frequência de empacotamento:
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectZipThreshold(zipThresholdMb, 'daily')}
                  disabled={isSavingZipThreshold}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all text-center border cursor-pointer flex items-center justify-center gap-1.5 ${
                    zipGranularity === 'daily'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs ring-1 ring-emerald-400'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50'
                  }`}
                >
                  <span>📅 Empacotar por Dia</span>
                  {zipGranularity === 'daily' && <span className="text-[10px] bg-emerald-700 px-1 rounded">Ativo</span>}
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectZipThreshold(zipThresholdMb, 'monthly')}
                  disabled={isSavingZipThreshold}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all text-center border cursor-pointer flex items-center justify-center gap-1.5 ${
                    zipGranularity === 'monthly'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs ring-1 ring-emerald-400'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50'
                  }`}
                >
                  <span>🗓️ Empacotar por Mês</span>
                  {zipGranularity === 'monthly' && <span className="text-[10px] bg-emerald-700 px-1 rounded">Ativo</span>}
                </button>
              </div>
            </div>

            {/* Presets */}
            <div className="space-y-1.5 pt-1">
              <span className="text-[11px] font-semibold text-slate-600 block">
                Tamanho de corte do arquivo ZIP:
              </span>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                {[5, 10, 25, 50, 100, 250, 500].map((mb) => {
                  const isSelected = zipThresholdMb === mb;
                  return (
                    <button
                      key={mb}
                      type="button"
                      onClick={() => handleSelectZipThreshold(mb, zipGranularity)}
                      disabled={isSavingZipThreshold}
                      className={`py-1.5 px-1 rounded-lg text-xs font-bold transition-all text-center border cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs ring-1 ring-emerald-400'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50'
                      }`}
                    >
                      {mb} MB
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Input */}
            <div className="flex items-center gap-2 pt-1">
              <div className="relative flex-1">
                <input
                  type="number"
                  min="1"
                  max="5000"
                  value={customZipInputMb}
                  onChange={(e) => setCustomZipInputMb(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono pr-10"
                  placeholder="Outro valor..."
                />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400 pointer-events-none">
                  MB
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const parsed = parseInt(customZipInputMb, 10);
                  if (!isNaN(parsed) && parsed > 0) {
                    handleSelectZipThreshold(parsed, zipGranularity);
                  }
                }}
                disabled={isSavingZipThreshold}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Salvar
              </button>
            </div>

            {zipConfigFeedback && (
              <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 p-2 rounded border border-emerald-200">
                ✓ {zipConfigFeedback}
              </p>
            )}
          </div>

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

            {!isConnected && baileys?.connectionNotice && (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
                {baileys.connectionNotice}
              </div>
            )}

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

      {/* Card: Onde Gravar os Arquivos no Computador (Item solicitado pelo usuário) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-100 text-emerald-700 rounded-lg">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <span>Pasta de Gravação e Custódia dos Arquivos</span>
                <span className="text-[10px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full border border-blue-200">
                  Ambiente Web / Nuvem
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Defina o caminho de organização (ex: <code className="font-mono text-slate-700 bg-slate-100 px-1 rounded">C:\QualiArchive\Arquivos</code>). Os arquivos recebidos são preservados no servidor e você pode baixá-los para o seu Windows a qualquer momento.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <a
              href="/api/storage/download-all-zip"
              download="QualiArchive_Arquivos_Computador.zip"
              title="Baixar toda a pasta de arquivos compactada em ZIP para extrair no seu computador"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg shadow-xs transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar Pasta Completa (ZIP)</span>
            </a>

            <button
              onClick={handleOpenStorageFolder}
              title="Abrir gerenciador de arquivos e pastas gravadas"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Gerenciador Avançado</span>
            </button>
          </div>
        </div>

        {/* Input para escrever onde quer gravar os arquivos */}
        <form onSubmit={handleSaveStoragePath} className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            Escreva o caminho da pasta onde quer gravar os arquivos:
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={customPathInput}
                onChange={(e) => setCustomPathInput(e.target.value)}
                placeholder="Ex: C:\MeusDocumentos\WhatsApp_Arquivos ou /home/usuario/arquivos"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={isSavingPath || !customPathInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingPath ? 'Salvando...' : 'Salvar Local de Gravação'}</span>
            </button>
            <button
              type="button"
              onClick={handleVerifyStoragePath}
              disabled={isVerifyingPath}
              title="Testar permissões de gravação na pasta"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <CheckCircle2 className={`w-3.5 h-3.5 text-emerald-600 ${isVerifyingPath ? 'animate-spin' : ''}`} />
              <span>{isVerifyingPath ? 'Testando...' : 'Testar Pasta'}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyStoragePath}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              {copiedPath ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700 font-bold">Copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copiar Caminho</span>
                </>
              )}
            </button>
          </div>

          {/* Sugestões Rápidas de Pastas */}
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            <span className="text-[11px] text-slate-400 font-medium">Sugestões rápidas:</span>
            <button
              type="button"
              onClick={() => setCustomPathInput('data/arquivos')}
              className="text-[10px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded border border-slate-200 cursor-pointer"
            >
              data/arquivos (Padrão)
            </button>
            <button
              type="button"
              onClick={() => setCustomPathInput('C:\\QualiArchive\\Arquivos')}
              className="text-[10px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded border border-slate-200 cursor-pointer"
            >
              C:\QualiArchive\Arquivos
            </button>
            <button
              type="button"
              onClick={() => setCustomPathInput('C:\\Users\\Public\\Documents\\WhatsApp_Arquivos')}
              className="text-[10px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded border border-slate-200 cursor-pointer"
            >
              C:\Users\Public\Documents\WhatsApp_Arquivos
            </button>
          </div>
          {storagePath && (
            <p className="text-[11px] text-slate-500 font-mono">
              Caminho ativo atualmente:{' '}
              <span className="text-slate-800 font-semibold bg-slate-100 px-1 py-0.5 rounded border border-slate-200 select-all">
                {storagePath}
              </span>
            </p>
          )}

          {storageFeedback && (
            <div
              className={`p-3 rounded-lg text-xs flex items-center justify-between gap-2 shadow-xs transition-all ${
                storageFeedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {storageFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span className="font-medium">{storageFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setStorageFeedback(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}
        </form>

        {/* Visualizador de Arquivos Salvos na Pasta */}
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-emerald-600" />
              <h4 className="text-xs font-bold text-slate-800">
                Arquivos Salvos no Armazenamento ({storedFiles.length})
              </h4>
              <span className="text-[11px] text-slate-400">
                • {formatBytes(totalStorageBytes)}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <a
                href="/api/storage/download-all-zip"
                download="QualiArchive_Arquivos_Computador.zip"
                title="Baixar todos os arquivos gravados nesta pasta compactados em ZIP para seu computador"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg shadow-xs transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar Pasta Completa (ZIP)</span>
              </a>

              <button
                type="button"
                onClick={handleDownloadWindowsHelper}
                title="Baixar script para criar C:\QualiArchive\Arquivos e extrair o ZIP automaticamente no Windows"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 rounded-lg shadow-xs transition-colors cursor-pointer"
              >
                <Folder className="w-3.5 h-3.5" />
                <span>Instalador Windows (.bat)</span>
              </button>

              {onOpenStorageFolder && (
                <button
                  type="button"
                  onClick={onOpenStorageFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3 text-slate-500" />
                  <span>Gerenciador da Pasta</span>
                </button>
              )}
            </div>
          </div>

          {/* Dica amigável sobre gravação física direta no HD */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-[11px] text-slate-600 flex items-start gap-2">
            <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-800">
                Armazenamento Direto no Windows (Processo Local Node.js)
              </p>
              <p className="text-slate-500 mt-0.5 leading-relaxed">
                O backend grava diretamente na pasta configurada em <code>LOCAL_ARCHIVE_PATH</code> (padrão: <code>C:\QualiArchive\arquivos\&lt;GRUPO&gt;\YYYY\MM\DD\&lt;ARQUIVO&gt;</code>) no momento da recepção de cada mídia. Não depende de APIs experimentais de navegador.
              </p>
            </div>
          </div>

          {storedFiles.length > 0 ? (
            <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px] sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Arquivo Preservado</th>
                    <th className="py-2 px-3">Pasta / Obra</th>
                    <th className="py-2 px-3">Tamanho</th>
                    <th className="py-2 px-3">Recebido em</th>
                    <th className="py-2 px-3 text-right">Download</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {storedFiles.map((file: any) => (
                    <tr key={file.relativePath} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2 px-3 font-semibold text-slate-900 flex items-center gap-1.5 truncate max-w-[200px]" title={file.name}>
                        <FileText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate">{file.name}</span>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500 truncate max-w-[220px]" title={file.relativePath}>
                        {file.relativePath}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px]">
                        {formatBytes(file.sizeBytes)}
                      </td>
                      <td className="py-2 px-3 text-slate-500 text-[11px]">
                        {new Date(file.mtime).toLocaleString('pt-BR')}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <a
                          href={`/api/storage/file?path=${encodeURIComponent(file.relativePath)}`}
                          download={file.name}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded transition-colors"
                        >
                          <Download className="w-3 h-3" />
                          <span>Baixar</span>
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-center py-6 border border-dashed border-slate-200 rounded-lg bg-slate-50/50 text-slate-400 text-xs">
              <p className="font-semibold text-slate-600">Nenhum arquivo gravado nesta pasta ainda.</p>
              <p className="text-[11px] mt-0.5">
                Assim que um documento for enviado nos grupos autorizados do WhatsApp (ou pelo simulador), ele aparecerá imediatamente aqui.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Card: Fila de Downloads e Preservação de Mídias (WhatsApp) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              <span>Fila de Downloads &amp; Preservação de Mídias</span>
              {baileys?.queueStats?.failed && baileys.queueStats.failed > 0 ? (
                <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-full border border-amber-200">
                  {baileys.queueStats.failed} pendente(s) / expirada(s)
                </span>
              ) : null}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {baileys?.passageMode === 'on' ? 'Modo passagem LIGADO: arquivo definitivo vai para o destino externo (Drive); storage local zerado é esperado. ' : ''}Controle de ingestão idempotente dos grupos autorizados. Item com falha fica visível aguardando retry/reenvio, nunca é descartado.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleSyncAllAuthorizedGroups}
              disabled={isSyncingAllGroups}
              title="Buscar mídias e histórico de todos os grupos autorizados na whitelist"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingAllGroups ? 'animate-spin' : ''}`} />
              <span>{isSyncingAllGroups ? 'Buscando em Todos os Grupos...' : 'Buscar em Todos os Grupos Autorizados'}</span>
            </button>

            {(baileys?.queueStats?.failed || 0) > 0 && (
              <button
                type="button"
                onClick={handleRetryFailedQueue}
                disabled={isRetryingQueue}
                title="Tentar baixar novamente as mídias pendentes da fila"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRetryingQueue ? 'animate-spin' : ''}`} />
                <span>{isRetryingQueue ? 'Reenfileirando...' : `Tentar Baixar Novamente (${baileys?.queueStats?.failed})`}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setShowQueueDetails(!showQueueDetails);
                if (!showQueueDetails) fetchQueue();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer"
            >
              <span>{showQueueDetails ? 'Ocultar Detalhes' : `Ver Detalhes (${baileys?.queueStats?.total || queueItems.length} itens)`}</span>
            </button>
          </div>
        </div>

        {/* Resumo em Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Total Identificado</span>
            <span className="text-lg font-bold text-slate-900 font-mono">{baileys?.queueStats?.total || 0}</span>
          </div>

          <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">Preservados / Gravados</span>
            <span className="text-lg font-bold text-emerald-800 font-mono">{baileys?.queueStats?.preserved || 0}</span>
          </div>

          <div className="p-3 bg-blue-50 rounded-xl border border-blue-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 block">Em Download Ativo</span>
            <span className="text-lg font-bold text-blue-800 font-mono">{baileys?.queueStats?.downloading || 0}</span>
          </div>

          <div className="p-3 bg-amber-50 rounded-xl border border-amber-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">Na Fila / Aguardando Retry</span>
            <span className="text-lg font-bold text-amber-800 font-mono">{baileys?.queueStats?.queued || 0}{baileys?.queueStats?.pendingRetry ? ` (${baileys.queueStats.pendingRetry} c/ erro)` : ''}</span>
          </div>

          <div className="p-3 bg-rose-50 rounded-xl border border-rose-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">Expiradas / Falhas</span>
            <span className="text-lg font-bold text-rose-800 font-mono">{baileys?.queueStats?.failed || 0}</span>
          </div>
        </div>

        {(baileys?.queueStats?.byGroup?.length || 0) > 0 && (
          <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px] sticky top-0">
                <tr><th className="py-2 px-3">Grupo</th><th className="py-2 px-3">Total</th><th className="py-2 px-3">Gravados</th><th className="py-2 px-3">Baixando</th><th className="py-2 px-3">Na fila</th><th className="py-2 px-3">C/ erro</th><th className="py-2 px-3">Falhas</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {baileys!.queueStats!.byGroup!.map((g: any) => (
                  <tr key={g.groupId || g.groupName}><td className="py-2 px-3 font-semibold text-slate-900">{g.groupName}</td><td className="py-2 px-3 font-mono">{g.total}</td><td className="py-2 px-3 font-mono">{g.preserved}</td><td className="py-2 px-3 font-mono">{g.downloading}</td><td className="py-2 px-3 font-mono">{g.queued}</td><td className="py-2 px-3 font-mono">{g.pendingRetry}</td><td className="py-2 px-3 font-mono">{g.failed}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Informação sobre links expirados de histórico */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600 flex items-start gap-2.5">
          <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Como funciona a captura dos grupos:</strong> Ao conectar o WhatsApp, o agente examina os grupos autorizados. Arquivos já baixados são reconhecidos e preservados sem duplicidade. Mídias antigas enviadas há várias semanas cujos links expiraram nos servidores oficiais do WhatsApp são registradas para que você saiba exatamente o que foi enviado no grupo. Todas as <strong>novas fotos e documentos enviados a partir da conexão são gravados imediatamente na sua pasta local</strong>.
          </p>
        </div>

        {/* Tabela de Detalhes da Fila (Expansível) */}
        {showQueueDetails && (
          <div className="pt-2 space-y-2 border-t border-slate-100 animate-in fade-in">
            <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
              <span>Últimos itens processados pela fila:</span>
              <button
                type="button"
                onClick={fetchQueue}
                className="text-blue-600 hover:text-blue-800 font-semibold cursor-pointer"
              >
                Atualizar Fila
              </button>
            </div>

            {queueItems.length > 0 ? (
              <div className="border border-slate-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px] sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Arquivo / Mensagem</th>
                      <th className="py-2 px-3">Grupo</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Detalhes / Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {queueItems.slice(0, 50).map((item: any) => (
                      <tr key={item.whatsappMessageId || item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2 px-3 font-semibold text-slate-900 truncate max-w-[200px]" title={item.fileName}>
                          {item.fileName}
                        </td>
                        <td className="py-2 px-3 text-slate-600 truncate max-w-[160px]" title={item.groupName}>
                          {item.groupName}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded ${
                              item.status === 'PRESERVED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : item.status === 'DOWNLOADING'
                                ? 'bg-blue-100 text-blue-800'
                                : item.status === 'QUEUED'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {item.status === 'PRESERVED'
                              ? 'GRAVADO'
                              : item.status === 'DOWNLOADING'
                              ? 'BAIXANDO'
                              : item.status === 'QUEUED'
                              ? 'NA FILA'
                              : 'EXPIRADO'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-[11px] text-slate-500 truncate max-w-[260px]" title={item.lastError || 'Gravado com sucesso'}>
                          {item.lastError ? item.lastError : item.status === 'PRESERVED' ? 'Preservado com sucesso.' : item.status === 'DOWNLOADING' ? 'Baixando…' : 'Aguardando na fila.'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-4 bg-slate-50 rounded-lg border border-slate-200 text-slate-400 text-xs">
                Nenhum item na fila no momento.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Automatic Group Discovery Section (Items 5, 6, 7, 8) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        {/* Section Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-purple-600" />
              <span>Grupos do WhatsApp Detectados &amp; Whitelist Local</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Identificação permanente por JID único. Grupos autorizados são gravados no banco SQLite e nunca somem ao deslogar.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-mono font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
              Total: {baileys?.detectedGroups?.length || 0} grupo(s)
            </span>

            <button
              onClick={handleAuthorizeAllDetected}
              disabled={isAuthorizingAll || !baileys?.detectedGroups?.length}
              title="Autorizar todos os grupos detectados com 1 clique e gravá-los permanentemente no banco local SQLite"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:opacity-50 rounded-lg shadow-xs transition-colors cursor-pointer"
            >
              <Sparkles className={`w-3.5 h-3.5 ${isAuthorizingAll ? 'animate-spin' : ''}`} />
              <span>{isAuthorizingAll ? 'Gravando no SQLite...' : 'Autorizar Todos os Grupos'}</span>
            </button>

            <button
              onClick={handleSyncActiveGroups}
              disabled={isSyncingGroups || !isConnected}
              title="Sincronizar grupos diretamente da conta WhatsApp conectada"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingGroups ? 'animate-spin' : ''}`} />
              <span>{isSyncingGroups ? 'Sincronizando...' : 'Atualizar Grupos'}</span>
            </button>
          </div>
        </div>

        {/* Barra de controle: Auto-autorização & Persistência de JID */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-purple-50/60 border border-purple-200 rounded-xl text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-purple-700 shrink-0" />
            <div>
              <span className="font-bold text-purple-950">Auto-autorizar novos grupos detectados:</span>
              <p className="text-[11px] text-purple-800">
                {autoAuthorize
                  ? 'Ativado: qualquer grupo novo no WhatsApp é automaticamente gravado como ATIVO no banco SQLite.'
                  : 'Desativado: autorize individualmente ou use o botão "Autorizar Todos os Grupos".'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleAutoAuthorize}
            disabled={isTogglingAutoAuth}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors cursor-pointer shrink-0 ${
              autoAuthorize
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
            }`}
          >
            {isTogglingAutoAuth ? 'Salvando...' : autoAuthorize ? '✓ Auto-autorização Ativa' : 'Ativar Auto-autorização'}
          </button>
        </div>

        {/* Informação sobre persistência permanente do JID */}
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 flex items-start gap-3">
          <div className="p-1 bg-emerald-100 text-emerald-800 rounded-md shrink-0 mt-0.5">
            <CheckCheck className="w-4 h-4" />
          </div>
          <div className="text-xs text-emerald-950 space-y-0.5">
            <p className="font-bold">
              JIDs e Grupos Permanentes no Banco Local SQLite:
            </p>
            <p className="text-emerald-800 leading-relaxed">
              Todos os grupos autorizados permanecem gravados de forma definitiva no arquivo SQLite (<code>data/qualiarchive.db</code>). Mesmo que você deslogue do WhatsApp, troque de número ou reconecte outro aparelho, os grupos continuam salvos e ativos sem precisar autorizar novamente.
            </p>
          </div>
        </div>

        {baileys?.detectedGroups && baileys.detectedGroups.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px]">
                <tr>
                  <th className="py-2.5 px-3">Nome / JID do Grupo</th>
                  <th className="py-2.5 px-3">Último Remetente</th>
                  <th className="py-2.5 px-3">Última Mensagem</th>
                  <th className="py-2.5 px-3">Status no Banco Local</th>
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
                        <div className="font-mono text-[11px] text-slate-400 select-all mt-0.5 flex items-center gap-1">
                          <span>{g.jid}</span>
                          <span className="text-[9px] bg-slate-100 text-slate-500 px-1 py-0.2 rounded border border-slate-200">
                            JID WhatsApp
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">{g.lastSenderName || 'Desconhecido'}</td>
                      <td className="py-3 px-3 text-slate-500">
                        {g.lastMessageAt ? new Date(g.lastMessageAt).toLocaleTimeString('pt-BR') : '-'}
                      </td>
                      <td className="py-3 px-3">
                        {g.isAuthorized ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded w-fit">
                              <CheckCircle2 className="w-3 h-3" /> AUTORIZADO
                            </span>
                            <span className="text-[10px] text-emerald-600 font-mono flex items-center gap-0.5">
                              <Save className="w-2.5 h-2.5" /> Salvo no SQLite Local
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            <AlertTriangle className="w-3 h-3" /> NÃO AUTORIZADO
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {g.isAuthorized ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold bg-emerald-50 px-2.5 py-1 rounded border border-emerald-200">
                              <Check className="w-3 h-3" /> Captura Ativa
                            </span>
                            <button
                              onClick={() => handleDeauthorizeGroup(g)}
                              disabled={deauthorizingJid === g.jid}
                              title="Desautorizar este grupo na Whitelist local"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>{deauthorizingJid === g.jid ? 'Desautorizando...' : 'Desautorizar'}</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => handleAuthorizeGroup(g)}
                            disabled={authorizingJid === g.jid}
                            title="Autorizar exclusivamente este grupo no banco local SQLite"
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-lg shadow-xs transition-colors cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>{authorizingJid === g.jid ? 'Gravando...' : 'Autorizar Somente Este'}</span>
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
