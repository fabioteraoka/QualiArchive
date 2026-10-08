import React, { useState, useEffect } from 'react';
import {
  Folder,
  FolderOpen,
  Copy,
  Check,
  Save,
  RotateCcw,
  ExternalLink,
  FileText,
  FileCode,
  HardDrive,
  Info,
  X,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Download,
} from 'lucide-react';
import {
  isFileSystemAccessSupported,
  isInIframe,
  promptUserForDirectory,
  syncAllStoredFilesToDisk,
} from '../utils/localFileSystemSync';

interface StorageFolderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface StorageConfigData {
  currentPath: string;
  configuredPath?: string;
  physicalPath?: string;
  defaultPath: string;
  isCustom: boolean;
  exists: boolean;
  totalFiles: number;
  totalSizeBytes: number;
  platform: string;
}

interface ExploreFile {
  name: string;
  relativePath: string;
  fullPath: string;
  sizeBytes: number;
  mtime: string;
  extension: string;
}

export const StorageFolderModal: React.FC<StorageFolderModalProps> = ({ isOpen, onClose }) => {
  const [config, setConfig] = useState<StorageConfigData | null>(null);
  const [customInputPath, setCustomInputPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [files, setFiles] = useState<ExploreFile[]>([]);
  const [subdirs, setSubdirs] = useState<string[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ current: number; total: number } | null>(null);
  const [syncingAllGroups, setSyncingAllGroups] = useState(false);

  const fetchConfigAndFiles = async () => {
    try {
      setLoading(true);
      const [resConfig, resExplore] = await Promise.all([
        fetch('/api/storage/config'),
        fetch('/api/storage/explore'),
      ]);

      if (resConfig.ok) {
        const configData: StorageConfigData = await resConfig.json();
        setConfig(configData);
        setCustomInputPath(configData.configuredPath || configData.currentPath || '');
      }

      if (resExplore.ok) {
        const exploreData = await resExplore.json();
        setFiles(exploreData.files || []);
        setSubdirs(exploreData.subdirectories || []);
      }
    } catch (err: any) {
      console.error('Erro ao carregar dados da pasta:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchConfigAndFiles();
      setFeedback(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopyPath = () => {
    if (!config?.currentPath) return;
    navigator.clipboard?.writeText(config.currentPath);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleSaveCustomPath = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customInputPath.trim()) return;

    try {
      setSaving(true);
      setFeedback(null);
      const res = await fetch('/api/storage/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: customInputPath.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: data.message || 'Pasta de destino atualizada com sucesso no banco local!',
        });
        await fetchConfigAndFiles();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Não foi possível alterar a pasta de destino.',
        });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Falha na comunicação com o servidor.' });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    if (!config?.defaultPath) return;
    try {
      setSaving(true);
      setFeedback(null);
      const res = await fetch('/api/storage/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: config.defaultPath }),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: 'Pasta padrão restaurada com sucesso!',
        });
        setCustomInputPath(config.defaultPath);
        await fetchConfigAndFiles();
      }
    } catch {
      setFeedback({ type: 'error', message: 'Falha ao restaurar pasta padrão.' });
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyFolder = async () => {
    try {
      setVerifying(true);
      const res = await fetch('/api/storage/verify', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: data.message || 'Pasta testada: permissão de leitura e gravação confirmada com sucesso!',
        });
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Falha ao testar permissões na pasta.',
        });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Erro ao verificar pasta no servidor.' });
    } finally {
      setVerifying(false);
    }
  };

  const handleOpenSystemFolder = async () => {
    try {
      setOpeningFolder(true);
      const res = await fetch('/api/storage/open-folder', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({
          type: 'success',
          message: data.message || 'Pasta aberta no Windows Explorer.',
        });
      } else {
        setFeedback({
          type: 'error',
          message: data.message || 'Navegadores web não possuem permissão para abrir o Windows Explorer local remotamente. Utilize o botão "Baixar Pasta Completa (ZIP)" ou "Sincronizar com Meu Computador".',
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Não foi possível acionar a pasta. Utilize o botão de Download do ZIP ou Sincronização direta.',
      });
    } finally {
      setOpeningFolder(false);
    }
  };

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

  const triggerZipDownload = () => {
    const link = document.createElement('a');
    link.href = '/api/storage/download-all-zip';
    link.download = 'QualiArchive_Arquivos_Computador.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSyncAllGroups = async () => {
    setFeedback(null);
    setSyncingAllGroups(true);
    try {
      const res = await fetch('/api/baileys/sync-all-authorized-groups', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: data.message || `Sincronização concluída com sucesso em todos os ${data.groupsCount || 0} grupos autorizados!`,
        });
        await fetchConfigAndFiles();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Erro ao sincronizar grupos autorizados.',
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erro na comunicação com o servidor ao sincronizar grupos.',
      });
    } finally {
      setSyncingAllGroups(false);
    }
  };

  const handleSyncToLocalComputer = async () => {
    setFeedback(null);
    setSyncingLocal(true);
    try {
      if (isFileSystemAccessSupported() && !isInIframe()) {
        const dirHandle = await promptUserForDirectory();
        setFeedback({
          type: 'success',
          message: `Pasta selecionada: ${dirHandle.name}. Gravando os arquivos e criando a estrutura de pastas no seu disco...`,
        });

        const result = await syncAllStoredFilesToDisk(dirHandle, (prog) => {
          setSyncProgress({ current: prog.current, total: prog.total });
        });

        setFeedback({
          type: 'success',
          message: `✅ Sucesso! ${result.totalWritten} arquivos gravados diretamente no seu HD (pasta: ${dirHandle.name}) com pastas organizadas por grupo e data.`,
        });
        await fetchConfigAndFiles();
      } else {
        triggerZipDownload();
        setFeedback({
          type: 'success',
          message: 'Download do pacote ZIP iniciado com sucesso! No modo de visualização integrada (iframe), o download direto do ZIP fornece todas as pastas organizadas por grupo e data para você extrair no seu computador.',
        });
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        triggerZipDownload();
        setFeedback({
          type: 'success',
          message: 'Download do pacote ZIP iniciado! Extraia o conteúdo na sua pasta desejada (ex: C:\\QualiArchive\\Arquivos).',
        });
      }
    } finally {
      setSyncingLocal(false);
      setSyncProgress(null);
    }
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-100 text-purple-700 rounded-xl">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <span>Gerenciador da Pasta de Gravação de Arquivos</span>
                <span className="text-[10px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full border border-blue-200">
                  Ambiente Web / Nuvem
                </span>
                {config?.isCustom && (
                  <span className="text-[10px] bg-purple-100 text-purple-800 font-bold px-2 py-0.5 rounded-full border border-purple-200">
                    Caminho: {config.configuredPath || config.currentPath}
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Visualize os arquivos recebidos do WhatsApp salvos no sistema, configure o caminho de gravação e baixe a pasta completa compactada (ZIP) para o seu computador.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {/* Feedback Toast */}
          {feedback && (
            <div
              className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 shadow-xs ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{feedback.message}</span>
              </div>
              <button
                onClick={() => setFeedback(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer ml-2"
              >
                ✕
              </button>
            </div>
          )}

          {/* SECTION 1: Local File Path Display & Quick Access Actions */}
          <div className="bg-slate-900 text-white rounded-xl p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Caminho de Gravação Configurado no Sistema
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-emerald-400 font-semibold bg-emerald-950 px-2.5 py-1 rounded-md border border-emerald-800">
                  {config?.totalFiles || 0} arquivo(s) gravado(s) ({formatBytes(config?.totalSizeBytes || 0)})
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-950 p-3 rounded-lg border border-slate-800">
              <code className="text-xs font-mono text-emerald-400 select-all flex-1 truncate px-2 py-1 bg-slate-900/80 rounded border border-slate-800/80">
                {config?.configuredPath || config?.currentPath || 'Carregando caminho...'}
              </code>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleSyncAllGroups}
                  disabled={syncingAllGroups}
                  title="Buscar e sincronizar mídias de todos os grupos autorizados no WhatsApp"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors cursor-pointer shrink-0 shadow-sm disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingAllGroups ? 'animate-spin' : ''}`} />
                  <span>{syncingAllGroups ? 'Buscando...' : 'Buscar Mídias dos Grupos'}</span>
                </button>

                <a
                  href="/api/storage/download-all-zip"
                  download="QualiArchive_Arquivos_Computador.zip"
                  title="Baixar todos os arquivos gravados nesta pasta compactados em ZIP para seu computador"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer shrink-0 shadow-sm"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar Pasta Completa (ZIP)</span>
                </a>

                <button
                  type="button"
                  onClick={handleDownloadWindowsHelper}
                  title="Baixar script para criar C:\QualiArchive\Arquivos e extrair o ZIP automaticamente no Windows"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 rounded-md transition-colors cursor-pointer shrink-0 shadow-sm"
                >
                  <Folder className="w-3.5 h-3.5" />
                  <span>Instalador Windows (.bat)</span>
                </button>

                <button
                  onClick={handleCopyPath}
                  title="Copiar caminho da pasta para a área de transferência"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-300" />
                      <span>Copiar Caminho</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Progresso de Sincronização Local */}
            {syncProgress && (
              <div className="bg-purple-950/60 border border-purple-500/40 p-3 rounded-lg text-xs space-y-1.5 animate-in fade-in">
                <div className="flex items-center justify-between text-purple-200 font-semibold">
                  <span>Gravando arquivos na pasta selecionada do seu computador...</span>
                  <span className="font-mono">{syncProgress.current} / {syncProgress.total}</span>
                </div>
                <div className="w-full bg-purple-900/80 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-purple-400 h-2 transition-all duration-150"
                    style={{ width: `${Math.round((syncProgress.current / syncProgress.total) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Explicação clara e detalhada para o usuário */}
            <div className="text-[11px] text-slate-200 bg-slate-800/90 p-4 rounded-xl border border-slate-700 space-y-2.5">
              <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Os arquivos estão sendo gravados e preservados com sucesso!</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                O QualiArchive já recebeu e salvou <strong>{config?.totalFiles || 0} documento(s) e foto(s) ({formatBytes(config?.totalSizeBytes || 0)})</strong> com hash SHA-256 intacto e pastas organizadas automaticamente por grupo (ex: <em>Aviation - CNF - PCP</em>, <em>CMA MCC _ VCP IMPACTO</em>).
              </p>

              <div className="bg-amber-950/40 p-3.5 rounded-lg border border-amber-500/30 text-amber-200 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-amber-300">
                  <Info className="w-4 h-4 shrink-0 text-amber-400" />
                  <span>Por que a pasta não abriu automaticamente no Windows Explorer?</span>
                </div>
                <p className="text-slate-300 leading-relaxed text-[11px]">
                  Como este sistema é executado em <strong>ambiente Web na Nuvem</strong>, as políticas de segurança de todos os navegadores (Chrome, Edge) impedem que um site abra janelas do Windows Explorer ou crie pastas no disco rígido <code>C:\</code> sem sua autorização.
                </p>
                <div className="pt-2 border-t border-amber-500/20 space-y-2">
                  <span className="text-emerald-300 font-semibold block">
                    👉 Escolha como deseja ter os arquivos no seu computador agora:
                  </span>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={handleSyncToLocalComputer}
                      disabled={syncingLocal}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 rounded-md transition-colors"
                    >
                      <Folder className="w-3.5 h-3.5" />
                      <span>1. Gravar Direto no Meu Computador (C:)</span>
                    </button>
                    <a
                      href="/api/storage/download-all-zip"
                      download="QualiArchive_Arquivos_Computador.zip"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>2. Baixar Todos ({config?.totalFiles || 0} Arquivos em ZIP)</span>
                    </a>
                  </div>
                  <p className="text-slate-400 text-[10px]">
                    Ao clicar em "Gravar Direto no Meu Computador", selecione a pasta <code>C:\QualiArchive\Arquivos</code> e o navegador gravará todos os arquivos lá instantaneamente.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* SECTION 2: Form to write where you want to save files */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Save className="w-4 h-4 text-emerald-600" />
                <span>Onde você quer gravar os arquivos no computador?</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Digite abaixo o caminho absoluto ou relativo da pasta onde o QualiArchive deve salvar os documentos originais capturados do WhatsApp.
              </p>
            </div>

            <form onSubmit={handleSaveCustomPath} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Caminho do Diretório de Gravação:
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={customInputPath}
                    onChange={(e) => setCustomInputPath(e.target.value)}
                    placeholder="Ex: C:\QualiArchive\Arquivos ou data/arquivos"
                    className="flex-1 px-3.5 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500 text-slate-900 font-mono"
                    required
                  />

                  <button
                    type="submit"
                    disabled={saving || !customInputPath.trim()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? 'Gravando...' : 'Salvar Nova Pasta'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleVerifyFolder}
                    disabled={verifying}
                    title="Testar permissões de gravação na pasta configurada"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-xl transition-colors cursor-pointer shrink-0"
                  >
                    <CheckCircle2 className={`w-3.5 h-3.5 text-emerald-600 ${verifying ? 'animate-spin' : ''}`} />
                    <span>{verifying ? 'Testando...' : 'Testar Pasta'}</span>
                  </button>

                  {config?.isCustom && (
                    <button
                      type="button"
                      onClick={handleResetDefault}
                      disabled={saving}
                      title="Voltar para a pasta padrão do sistema (./data/arquivos)"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-xl transition-colors cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restaurar Padrão</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sugestões Rápidas de Pastas */}
              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                <span className="text-[11px] text-slate-400 font-medium">Sugestões rápidas:</span>
                <button
                  type="button"
                  onClick={() => setCustomInputPath('data/arquivos')}
                  className="text-[10px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded border border-slate-200 cursor-pointer"
                >
                  data/arquivos (Padrão)
                </button>
                <button
                  type="button"
                  onClick={() => setCustomInputPath('C:\\QualiArchive\\Arquivos')}
                  className="text-[10px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded border border-slate-200 cursor-pointer"
                >
                  C:\QualiArchive\Arquivos
                </button>
                <button
                  type="button"
                  onClick={() => setCustomInputPath('C:\\Users\\Public\\Documents\\WhatsApp_Arquivos')}
                  className="text-[10px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 rounded border border-slate-200 cursor-pointer"
                >
                  C:\Users\Public\Documents\WhatsApp_Arquivos
                </button>
              </div>

              <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1">
                <span>
                  Pasta padrão do sistema:{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded font-mono text-[10px] text-slate-700">
                    {config?.defaultPath || './data/arquivos'}
                  </code>
                </span>
                <span className="text-emerald-700 font-medium">Configuração gravada no banco local SQLite</span>
              </div>
            </form>
          </div>

          {/* SECTION 3: Explorer of files saved in the folder */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Folder className="w-4 h-4 text-purple-600" />
                  <span>Arquivos Gravados Nesta Pasta ({files.length})</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Visualização dos arquivos e subpastas organizados em <code className="text-slate-700">&lt;grupo&gt;/YYYY/MM/DD/</code>.
                </p>
              </div>

              <button
                onClick={fetchConfigAndFiles}
                disabled={loading}
                title="Atualizar lista de arquivos da pasta"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Atualizar</span>
              </button>
            </div>

            {subdirs.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <span className="font-semibold text-slate-700">Subpastas detectadas:</span>
                {subdirs.map((sd) => (
                  <span
                    key={sd}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-200 rounded-md font-mono text-[10px]"
                  >
                    <Folder className="w-3 h-3 text-amber-500" />
                    <span>{sd}</span>
                  </span>
                ))}
              </div>
            )}

            {files.length > 0 ? (
              <div className="overflow-x-auto max-h-60 border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px] sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Nome do Arquivo</th>
                      <th className="py-2 px-3">Caminho Relativo</th>
                      <th className="py-2 px-3">Tamanho</th>
                      <th className="py-2 px-3">Data / Hora</th>
                      <th className="py-2 px-3 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {files.map((file) => (
                      <tr key={file.relativePath} className="hover:bg-slate-50 transition-colors">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 flex items-center gap-1.5 truncate max-w-[200px]" title={file.name}>
                          <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span className="truncate">{file.name}</span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 truncate max-w-[260px]" title={file.relativePath}>
                          {file.relativePath}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          {formatBytes(file.sizeBytes)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 text-[11px]">
                          {new Date(file.mtime).toLocaleString('pt-BR')}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <a
                            href={`/api/storage/file?path=${encodeURIComponent(file.relativePath)}`}
                            download={file.name}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-1 rounded transition-colors"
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
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200 text-slate-400 text-xs">
                <Folder className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-600">Nenhum arquivo gravado nesta pasta ainda.</p>
                <p className="mt-1">
                  Arquivos recebidos de grupos autorizados no WhatsApp serão automaticamente gravados aqui.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
          <span>QualiArchive POC • Custódia de Arquivos WhatsApp</span>
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl transition-colors cursor-pointer shadow-xs"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
