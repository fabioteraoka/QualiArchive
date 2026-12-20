import React, { useState, useEffect } from 'react';
import { PassagemPackageCard } from './PassagemPackageCard';
import {
  Archive,
  Download,
  ShieldCheck,
  FileCheck,
  FolderArchive,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Layers,
  Database,
  Calendar,
  Lock,
  ExternalLink,
  Info,
  Copy,
  Check,
  X,
  Loader2,
  HardDrive,
  UploadCloud,
  Plus,
  FileText,
  FolderOpen,
  Zap,
  Sliders,
  Sparkles,
  CheckSquare,
  Square,
  Search,
} from 'lucide-react';
import {
  ExportPackageRecord,
  FirebaseConnectionStatus,
  WhitelistGroup,
  AutoExportStatus,
  AiPackageResult,
  AiPackageDaySummary,
} from '../types';

interface ExportsManagerProps {
  firebaseStatus?: FirebaseConnectionStatus;
  onRefreshDocs: () => void;
}

export const ExportsManager: React.FC<ExportsManagerProps> = ({
  firebaseStatus,
  onRefreshDocs,
}) => {
  const [exports, setExports] = useState<ExportPackageRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [selectedDay, setSelectedDay] = useState(new Date().getDate());
  const [exportMode, setExportMode] = useState<'daily' | 'monthly' | 'all'>('daily');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // States for custody modal (Guardar localmente e ao mesmo tempo empacotar)
  const [isCustodyModalOpen, setIsCustodyModalOpen] = useState(false);
  const [custodyFile, setCustodyFile] = useState<File | null>(null);
  const [custodyGroupId, setCustodyGroupId] = useState<string>('');
  const [custodyPackageNow, setCustodyPackageNow] = useState<boolean>(true);
  const [isCustodySaving, setIsCustodySaving] = useState<boolean>(false);
  const [groups, setGroups] = useState<WhitelistGroup[]>([]);
  const [totalDocsCount, setTotalDocsCount] = useState<number>(0);
  const [monthDocsCount, setMonthDocsCount] = useState<number>(0);
  const [dayDocsCount, setDayDocsCount] = useState<number>(0);

  // States for download management and iframe resilience
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{ percent: number; received: number; total: number } | null>(null);
  const [activeModalExport, setActiveModalExport] = useState<ExportPackageRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modelo 2: Auto-exportação em lotes configuráveis (Por Dia ou Por Mês)
  const [autoStatus, setAutoStatus] = useState<AutoExportStatus | null>(null);
  const [isClosingBatch, setIsClosingBatch] = useState<boolean>(false);
  const [isTogglingAuto, setIsTogglingAuto] = useState<boolean>(false);

  // Estados para Empacotamento Inteligente por IA (Varredura Multi-Grupos e Fechamento Diário)
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);
  const [selectedAiGroupIds, setSelectedAiGroupIds] = useState<string[]>([]);
  const [aiThresholdMb, setAiThresholdMb] = useState<number>(50);
  const [aiSyncWhatsApp, setAiSyncWhatsApp] = useState<boolean>(true);
  const [isAiProcessing, setIsAiProcessing] = useState<boolean>(false);
  const [aiProcessingStep, setAiProcessingStep] = useState<string>('');
  const [aiResult, setAiResult] = useState<AiPackageResult | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiGroupSearch, setAiGroupSearch] = useState<string>('');

  const handleOpenAiModal = () => {
    setIsAiModalOpen(true);
    setAiResult(null);
    setAiError(null);
    if (selectedAiGroupIds.length === 0 && groups.length > 0) {
      setSelectedAiGroupIds(groups.map((g) => g.id || g.jid || ''));
    }
    if (autoStatus?.thresholdBytes) {
      setAiThresholdMb(Math.round(autoStatus.thresholdBytes / (1024 * 1024)));
    }
  };

  const handleToggleAiGroup = (groupId: string) => {
    setSelectedAiGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    );
  };

  const handleSelectAllAiGroups = () => {
    setSelectedAiGroupIds(groups.map((g) => g.id || g.jid || ''));
  };

  const handleDeselectAllAiGroups = () => {
    setSelectedAiGroupIds([]);
  };

  const handleStartAiPackaging = async () => {
    if (selectedAiGroupIds.length === 0) {
      setAiError('Selecione pelo menos um grupo para iniciar o empacotamento por IA.');
      return;
    }

    setIsAiProcessing(true);
    setAiError(null);
    setAiResult(null);
    setAiProcessingStep('Iniciando varredura nos grupos selecionados, buscando arquivos de todas as datas...');

    try {
      const res = await fetch('/api/exports/ai-package', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupIds: selectedAiGroupIds,
          thresholdBytes: aiThresholdMb * 1024 * 1024,
          syncWhatsApp: aiSyncWhatsApp,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setAiResult(data);
        await fetchExports();
        await fetchDocCounts();
        await fetchAutoStatus();
        if (onRefreshDocs) onRefreshDocs();
      } else {
        setAiError(data.error || 'Erro ao processar empacotamento por IA.');
      }
    } catch (err: any) {
      setAiError(err?.message || 'Falha de comunicação ao conectar com o servidor.');
    } finally {
      setIsAiProcessing(false);
    }
  };

  const fetchAutoStatus = async () => {
    try {
      const res = await fetch(`/api/exports/auto-status?year=${selectedYear}&month=${selectedMonth}&day=${selectedDay}`);
      if (res.ok) {
        const data = await res.json();
        setAutoStatus(data);
      }
    } catch {}
  };

  const handleToggleAutoExport = async () => {
    if (!autoStatus) return;
    setIsTogglingAuto(true);
    try {
      const newEnabled = !autoStatus.enabled;
      const res = await fetch('/api/exports/auto-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: newEnabled }),
      });
      if (res.ok) {
        await fetchAutoStatus();
      }
    } catch (err) {
      console.warn('Erro ao alternar auto-exportação:', err);
    } finally {
      setIsTogglingAuto(false);
    }
  };

  const handleUpdateGranularity = async (gran: 'daily' | 'monthly') => {
    try {
      const res = await fetch('/api/exports/auto-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ granularity: gran }),
      });
      if (res.ok) {
        await fetchAutoStatus();
      }
    } catch (err) {
      console.warn('Erro ao atualizar frequência de empacotamento:', err);
    }
  };

  const handleCloseBatchNow = async () => {
    setIsClosingBatch(true);
    setFeedback(null);
    try {
      const isDaily = autoStatus?.granularity === 'daily' || exportMode === 'daily';
      const res = await fetch('/api/exports/close-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year: selectedYear,
          month: selectedMonth,
          day: isDaily ? selectedDay : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({
          type: 'success',
          message: data.message || 'Lote fechado com sucesso!',
        });
        await fetchExports();
        await fetchAutoStatus();
        await fetchDocCounts();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Não foi possível fechar o lote no momento.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Erro ao fechar lote.',
      });
    } finally {
      setIsClosingBatch(false);
    }
  };

  const handleUpdateThresholdMb = async (mb: number) => {
    try {
      const bytes = mb * 1024 * 1024;
      const res = await fetch('/api/exports/auto-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thresholdBytes: bytes }),
      });
      if (res.ok) {
        await fetchAutoStatus();
      }
    } catch (err) {
      console.warn('Erro ao atualizar limite de MB:', err);
    }
  };

  const fetchDocCounts = async () => {
    try {
      const [resDocs, resGroups] = await Promise.all([
        fetch('/api/documents'),
        fetch('/api/groups'),
      ]);
      if (resDocs.ok) {
        const allDocs = await resDocs.json();
        const list = Array.isArray(allDocs) ? allDocs : (allDocs.documents || []);
        setTotalDocsCount(list.length);
        const paddedMonth = String(selectedMonth).padStart(2, '0');
        const paddedDay = String(selectedDay).padStart(2, '0');
        const monthPeriodStr = `${selectedYear}-${paddedMonth}`;
        const dayPeriodStr = `${selectedYear}-${paddedMonth}-${paddedDay}`;

        const monthMatch = list.filter((d: any) =>
          (d.receivedAt && d.receivedAt.startsWith(monthPeriodStr)) ||
          (d.createdAt && d.createdAt.startsWith(monthPeriodStr)) ||
          (d.capturedAt && d.capturedAt.startsWith(monthPeriodStr))
        ).length;
        setMonthDocsCount(monthMatch);

        const dayMatch = list.filter((d: any) =>
          (d.receivedAt && d.receivedAt.startsWith(dayPeriodStr)) ||
          (d.createdAt && d.createdAt.startsWith(dayPeriodStr)) ||
          (d.capturedAt && d.capturedAt.startsWith(dayPeriodStr))
        ).length;
        setDayDocsCount(dayMatch);
      }
      if (resGroups.ok) {
        const grps = await resGroups.json();
        const groupList = Array.isArray(grps) ? grps : [];
        setGroups(groupList);
        if (groupList.length > 0 && !custodyGroupId) {
          const activeGrp = groupList.find((g: any) => g.status === 'ATIVO') || groupList[0];
          setCustodyGroupId(activeGrp.id);
        }
      }
    } catch {}
  };

  const fetchExports = async () => {
    setLoading(true);
    try {
      // Tenta rota principal /api/exports ou /api/v1/exports com validação estrita de JSON
      let res = await fetch('/api/exports');
      const contentType = res.headers.get('content-type') || '';

      if (!res.ok || !contentType.includes('application/json')) {
        // Tenta rota versionada /api/v1/exports como fallback resiliente
        const fallbackRes = await fetch('/api/v1/exports');
        const fallbackContentType = fallbackRes.headers.get('content-type') || '';
        if (fallbackRes.ok && fallbackContentType.includes('application/json')) {
          res = fallbackRes;
        } else {
          // Servidor em aquecimento ou resposta HTML inesperada
          return;
        }
      }

      const json = await res.json();
      setExports(json.data || []);
    } catch (err) {
      console.warn('Falha temporária ao consultar pacotes de exportação:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExports();
    fetchDocCounts();
    fetchAutoStatus();
  }, []);

  useEffect(() => {
    fetchDocCounts();
    fetchAutoStatus();
  }, [selectedYear, selectedMonth, selectedDay]);

  const handleGenerate = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      const isAll = exportMode === 'all';
      const isDaily = exportMode === 'daily';
      const payload = JSON.stringify({
        year: selectedYear,
        month: selectedMonth,
        day: isDaily ? selectedDay : undefined,
        allDocuments: isAll,
      });

      let res = await fetch('/api/exports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });

      let contentType = res.headers.get('content-type') || '';

      // Se rota primária falhou ou retornou não-JSON, tenta /api/v1/exports como fallback resiliente
      if (!res.ok || !contentType.includes('application/json')) {
        try {
          const fallbackRes = await fetch('/api/v1/exports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
          const fallbackContentType = fallbackRes.headers.get('content-type') || '';
          if (fallbackRes.ok && fallbackContentType.includes('application/json')) {
            res = fallbackRes;
            contentType = fallbackContentType;
          }
        } catch (_) {
          // Mantém res original se fallback falhar
        }
      }

      let data: any = null;
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        const text = await res.text();
        console.warn('[Exports] Resposta não-JSON do servidor:', res.status, text.slice(0, 150));
        throw new Error(`O servidor retornou status ${res.status} (${res.statusText || 'Não-JSON'}). O serviço pode estar reiniciando; aguarde alguns instantes e tente novamente.`);
      }

      if (res.ok) {
        if (data.export?.totalDocuments === 0) {
          const periodText = isDaily
            ? `${selectedYear}/${String(selectedMonth).padStart(2, '0')}/${String(selectedDay).padStart(2, '0')}`
            : `${selectedYear}/${String(selectedMonth).padStart(2, '0')}`;
          setFeedback({
            type: 'error',
            message: `Pacote ${data.export?.id} foi gerado, mas não continha nenhum documento arquivado para o período selecionado (${periodText}). Alterne para outro dia/mês, "Acervo Completo (Todos os Meses)" ou use o botão "Guardar Arquivo Localmente e Empacotar" para adicionar documentos.`,
          });
        } else {
          setFeedback({
            type: 'success',
            message: `Pacote ${data.export?.id} gerado com sucesso contendo ${data.export?.totalDocuments} documento(s) com pastas identificadas por grupo e integridade SHA-256!`,
          });
        }
        await fetchExports();
        await fetchDocCounts();
        if (onRefreshDocs) onRefreshDocs();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Falha ao gerar pacote de exportação.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err.message || 'Erro de comunicação ao gerar pacote.',
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleCustodySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custodyFile) {
      setFeedback({ type: 'error', message: 'Selecione um arquivo para guardar no computador.' });
      return;
    }

    try {
      setIsCustodySaving(true);
      const selectedGroup = groups.find((g) => g.id === custodyGroupId) || groups[0];
      const formData = new FormData();
      formData.append('file', custodyFile);
      formData.append('groupId', selectedGroup?.id || 'grp_01');
      formData.append('groupName', selectedGroup?.name || 'IMPACTO - TESTE');
      formData.append('senderName', 'Operador Local QualiArchive');
      formData.append('packageNow', custodyPackageNow ? 'true' : 'false');

      const res = await fetch('/api/documents/custody-and-package', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: data.message || 'Arquivo guardado com sucesso no computador e adicionado ao pacote!',
        });
        setIsCustodyModalOpen(false);
        setCustodyFile(null);
        await fetchExports();
        await fetchDocCounts();
        if (onRefreshDocs) onRefreshDocs();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Falha ao guardar arquivo no computador.',
        });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Falha de comunicação ao guardar documento.' });
    } finally {
      setIsCustodySaving(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (!bytes) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const copyDownloadLink = (exp: ExportPackageRecord) => {
    const url = `${window.location.origin}/api/exports/${exp.id}/download`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(exp.id);
      setTimeout(() => setCopiedId(null), 2500);
    });
  };

  const triggerDirectDownload = (url: string, filename: string) => {
    try {
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.download = filename || 'QualiArchive_Export.zip';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        if (document.body.contains(a)) {
          document.body.removeChild(a);
        }
      }, 5000);
    } catch (e) {
      console.warn('Trigger direct download error:', e);
    }
  };

  const handleStreamDownload = async (exp: ExportPackageRecord) => {
    setDownloadingId(exp.id);
    setDownloadProgress({ percent: 0, received: 0, total: exp.zipSizeBytes || 0 });
    setDownloadFeedback(null);

    const downloadUrl = `/api/exports/${exp.id}/download`;

    // Arquivos grandes (> 40MB) devem ser baixados diretamente pelo navegador para evitar
    // estouro de memória heap (OOM) no JavaScript do iframe ao acumular centenas de megabytes em Blob.
    if ((exp.zipSizeBytes || 0) > 40 * 1024 * 1024) {
      triggerDirectDownload(downloadUrl, exp.zipFileName);
      setDownloadFeedback({
        type: 'success',
        message: `Download do pacote (${formatBytes(exp.zipSizeBytes)}) iniciado com sucesso pelo navegador!`,
      });
      setDownloadingId(null);
      return;
    }

    try {
      const response = await fetch(downloadUrl);

      if (!response.ok) {
        // Fallback imediato para download nativo via elemento <a>
        console.warn(`[Download] Stream retornou status HTTP ${response.status}. Acionando download direto.`);
        triggerDirectDownload(downloadUrl, exp.zipFileName);
        setDownloadFeedback({
          type: 'success',
          message: 'Download iniciado através do navegador.',
        });
        return;
      }

      const contentLengthHeader = response.headers.get('content-length');
      const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : (exp.zipSizeBytes || 0);

      const reader = response.body?.getReader();
      if (!reader) {
        const blob = await response.blob();
        saveBlobToDisk(blob, exp.zipFileName);
        setDownloadFeedback({
          type: 'success',
          message: `Download concluído com sucesso (${formatBytes(blob.size)})!`,
        });
        return;
      }

      const chunks: Uint8Array[] = [];
      let receivedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          receivedBytes += value.length;
          const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
          setDownloadProgress({
            percent,
            received: receivedBytes,
            total: totalBytes,
          });
        }
      }

      const blob = new Blob(chunks as BlobPart[], { type: 'application/zip' });
      saveBlobToDisk(blob, exp.zipFileName);
      setDownloadFeedback({
        type: 'success',
        message: `Download concluído com sucesso (${formatBytes(receivedBytes)})! O arquivo foi salvo no seu computador.`,
      });
    } catch (err: any) {
      console.warn('Transmissão via stream interrompida, acionando download nativo:', err);
      triggerDirectDownload(downloadUrl, exp.zipFileName);
      setDownloadFeedback({
        type: 'success',
        message: 'Download direcionado para o navegador com sucesso.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const saveBlobToDisk = (blob: Blob, filename: string) => {
    try {
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }, 15000);
    } catch (err) {
      console.warn('Bloqueio local do browser ao acionar download:', err);
    }
  };

  return (
    <div className="space-y-6">
      <PassagemPackageCard />
      {/* Header / Info Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-200 rounded">
                Preservação Digital ISO / SGQ
              </span>
              <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border ${
                firebaseStatus?.storageMode === 'FIREBASE'
                  ? 'bg-blue-100 text-blue-800 border-blue-200'
                  : 'bg-slate-100 text-slate-800 border-slate-200'
              }`}>
                {firebaseStatus?.storageMode === 'FIREBASE' ? 'Cloud Storage & Firestore' : 'Armazenamento Autônomo Local'}
              </span>
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Exportações Mensais e Pacotes de Custódia
            </h2>
            <p className="text-xs text-slate-500 max-w-3xl leading-relaxed">
              Gera pacotes mensais de preservação digital contendo a planilha analítica (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">documents.csv</code>), metadados estruturados (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">documents.json</code>), todos os arquivos brutos intactos organizados por grupo e data (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">arquivos/&lt;grupo&gt;/YYYY/MM/DD/</code>), manifesto criptográfico (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">checksums.sha256</code>) e guia de auditoria (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">README.txt</code>).
            </p>
          </div>

          <button
            onClick={fetchExports}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Modelo 2: Card de Automação por Lotes Configuráveis */}
      <div className="bg-white border-2 border-emerald-500/30 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-emerald-50 rounded-lg text-emerald-600 shrink-0 mt-0.5">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-slate-900">
                  Automação de Pacotes em Lotes (Modelo 2: {autoStatus?.granularity === 'daily' ? 'Por Dia' : 'Por Mês'})
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  autoStatus?.enabled
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}>
                  {autoStatus?.enabled ? 'Ativo' : 'Pausado'}
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {autoStatus?.granularity === 'daily' ? '📅 Empacotamento Diário' : '🗓️ Empacotamento Mensal'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Gera automaticamente pacotes ZIP fracionados a cada <strong>{autoStatus?.thresholdFormatted || '50 MB'}</strong> acumulados em arquivos recebidos {autoStatus?.granularity === 'daily' ? 'no dia' : 'no mês'}, deixando-os prontos para você baixar para o computador.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleToggleAutoExport}
              disabled={isTogglingAuto}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
                autoStatus?.enabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
              }`}
            >
              {isTogglingAuto ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sliders className="w-3.5 h-3.5" />
              )}
              <span>{autoStatus?.enabled ? 'Automação Ativada' : 'Ativar Automação'}</span>
            </button>
          </div>
        </div>

        {/* Escolha da Granularidade: Empacotar por Dia vs Empacotar por Mês */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-100">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-700 shrink-0">Frequência automática:</span>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => handleUpdateGranularity('daily')}
                className={`px-2.5 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                  autoStatus?.granularity === 'daily'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                📅 Empacotar por Dia
              </button>
              <button
                type="button"
                onClick={() => handleUpdateGranularity('monthly')}
                className={`px-2.5 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                  autoStatus?.granularity === 'monthly'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                🗓️ Empacotar por Mês
              </button>
            </div>
          </div>

          {/* Seletor Rápido de Tamanho de Corte */}
          <div className="flex items-center gap-1.5 flex-wrap sm:justify-end">
            <span className="text-[11px] font-bold text-slate-700">Tamanho do ZIP:</span>
            {[5, 10, 25, 50, 100, 250, 500].map((mb) => {
              const currentMb = Math.round((autoStatus?.thresholdBytes || 52428800) / (1024 * 1024));
              const isSelected = currentMb === mb;
              return (
                <button
                  key={mb}
                  type="button"
                  onClick={() => handleUpdateThresholdMb(mb)}
                  className={`px-2 py-0.5 rounded text-xs font-bold transition-all border cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs ring-1 ring-emerald-400'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50'
                  }`}
                >
                  {mb} MB
                </button>
              );
            })}
          </div>
        </div>

        {/* Progresso do Lote Atual */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 border border-slate-200/70 rounded-lg p-4">
          <div className="space-y-1.5 md:col-span-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">
                Acúmulo do Lote Atual ({autoStatus?.currentPeriodFormatted || 'Hoje'}):
              </span>
              <span className="font-mono font-bold text-slate-900">
                {autoStatus?.unpackagedSizeFormatted || '0 B'} / {autoStatus?.thresholdFormatted || '50.00 MB'} ({autoStatus?.progressPercentage || 0}%)
              </span>
            </div>
            
            {/* Barra de Progresso */}
            <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden shadow-inner">
              <div
                className={`h-full transition-all duration-500 ${
                  (autoStatus?.progressPercentage || 0) >= 100
                    ? 'bg-emerald-500'
                    : (autoStatus?.progressPercentage || 0) >= 70
                    ? 'bg-blue-500'
                    : 'bg-emerald-600'
                }`}
                style={{ width: `${Math.min(100, autoStatus?.progressPercentage || 0)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
              <span>
                {autoStatus?.unpackagedCount || 0} arquivo(s) aguardando corte de {autoStatus?.thresholdFormatted || '50 MB'}
              </span>
              <span>
                {autoStatus?.completedPartsCount || 0} lote(s) gerado(s) neste {autoStatus?.granularity === 'daily' ? 'dia' : 'mês'}
              </span>
            </div>
          </div>

          {/* Ação rápida: Fechar lote sob demanda */}
          <div className="flex flex-col justify-center border-t md:border-t-0 md:border-l border-slate-200 pt-3 md:pt-0 md:pl-4 space-y-1.5">
            <button
              onClick={handleCloseBatchNow}
              disabled={isClosingBatch || (autoStatus?.unpackagedCount || 0) === 0}
              className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-all ${
                (autoStatus?.unpackagedCount || 0) > 0
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
              title="Fecha os arquivos acumulados até agora como o próximo lote imediatamente"
            >
              {isClosingBatch ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Fechando Lote...</span>
                </>
              ) : (
                <>
                  <FolderArchive className="w-3.5 h-3.5" />
                  <span>Fechar Lote Agora &amp; Baixar</span>
                </>
              )}
            </button>
            <p className="text-[10px] text-slate-400 text-center">
              Permite baixar a fatia atual antes de atingir o tamanho de corte.
            </p>
          </div>
        </div>
      </div>

      {/* Generation Control Card */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white border border-slate-700 rounded-xl p-6 shadow-md space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-700/60 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <FolderArchive className="w-4 h-4 text-emerald-400" />
              <span>Gerar Pacote de Exportação e Custódia (ZIP)</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Empacota os documentos preservados com pastas identificadas por obra/grupo, manifesto SHA-256 e catálogo visual.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {/* Botão Empacotar por IA */}
            <button
              onClick={handleOpenAiModal}
              title="A IA aguarda sua seleção de grupos, varre todos os grupos e arquivos (mesmo de dias anteriores), e empacota automaticamente cada dia em pacotes ZIP fechando o dia!"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-950 bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 hover:from-amber-300 hover:to-yellow-200 rounded-lg shadow-sm border border-amber-300 transition-all cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-amber-900 fill-amber-500" />
              <span>✨ Empacotar por IA (Dia a Dia)</span>
            </button>

            {/* Botão de Guardar Localmente e Empacotar */}
            <button
              onClick={() => setIsCustodyModalOpen(true)}
              title="Escolha um arquivo do seu computador para salvar localmente e gerar pacote ZIP ao mesmo tempo"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg shadow-sm transition-all cursor-pointer shrink-0"
            >
              <UploadCloud className="w-4 h-4" />
              <span>Guardar Arquivo no Computador &amp; Empacotar</span>
            </button>
          </div>
        </div>

        {/* Seletor de Modo: Diário vs Mês Específico vs Acervo Completo */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-slate-300 font-semibold mr-1">Escopo do Pacote:</span>
          
          <button
            type="button"
            onClick={() => setExportMode('daily')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              exportMode === 'daily'
                ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-400'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>📅 Por Dia (Diário) ({dayDocsCount} docs)</span>
          </button>

          <button
            type="button"
            onClick={() => setExportMode('monthly')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              exportMode === 'monthly'
                ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-400'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>🗓️ Mês de Competência ({monthDocsCount} docs)</span>
          </button>

          <button
            type="button"
            onClick={() => setExportMode('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              exportMode === 'all'
                ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-400'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>📦 Acervo Completo ({totalDocsCount} docs)</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 md:grid-cols-5 gap-3 items-end pt-1">
          {exportMode === 'daily' ? (
            <>
              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1">Ano</label>
                <input
                  type="number"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1">Mês</label>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(parseInt(e.target.value, 10))}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  {[
                    { m: 1, name: '01 - Jan' },
                    { m: 2, name: '02 - Fev' },
                    { m: 3, name: '03 - Mar' },
                    { m: 4, name: '04 - Abr' },
                    { m: 5, name: '05 - Mai' },
                    { m: 6, name: '06 - Jun' },
                    { m: 7, name: '07 - Jul' },
                    { m: 8, name: '08 - Ago' },
                    { m: 9, name: '09 - Set' },
                    { m: 10, name: '10 - Out' },
                    { m: 11, name: '11 - Nov' },
                    { m: 12, name: '12 - Dez' },
                  ].map((item) => (
                    <option key={item.m} value={item.m}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1">Dia do Mês</label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(parseInt(e.target.value, 10))}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                  placeholder="Ex: 10"
                />
              </div>
            </>
          ) : exportMode === 'monthly' ? (
            <>
              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1">Ano</label>
                <input
                  type="number"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-300 font-medium mb-1">Mês de Competência</label>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(parseInt(e.target.value, 10))}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  {[
                    { m: 1, name: '01 - Janeiro' },
                    { m: 2, name: '02 - Fevereiro' },
                    { m: 3, name: '03 - Março' },
                    { m: 4, name: '04 - Abril' },
                    { m: 5, name: '05 - Maio' },
                    { m: 6, name: '06 - Junho' },
                    { m: 7, name: '07 - Julho' },
                    { m: 8, name: '08 - Agosto' },
                    { m: 9, name: '09 - Setembro' },
                    { m: 10, name: '10 - Outubro' },
                    { m: 11, name: '11 - Novembro' },
                    { m: 12, name: '12 - Dezembro' },
                  ].map((item) => (
                    <option key={item.m} value={item.m}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <div className="sm:col-span-3 bg-slate-800/80 border border-slate-700 rounded-lg p-2.5 text-xs text-slate-300 flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Serão reunidos <strong>todos os {totalDocsCount} documentos</strong> existentes no acervo com pastas identificadas por obra/grupo.
              </span>
            </div>
          )}

          <div className="sm:col-span-1 md:col-span-2">
            <button
              onClick={handleGenerate}
              disabled={generating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-all shadow-md cursor-pointer"
            >
              {generating ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Empacotando e Verificando Hashes...</span>
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4" />
                  <span>
                    {exportMode === 'all'
                      ? `Gerar Acervo Completo (${totalDocsCount} docs)`
                      : exportMode === 'daily'
                      ? `Gerar Pacote Diário (${selectedYear}/${String(selectedMonth).padStart(2, '0')}/${String(selectedDay).padStart(2, '0')})`
                      : `Gerar Pacote Mensal (${selectedYear}/${String(selectedMonth).padStart(2, '0')})`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Dicas e Avisos de Contagem de Documentos */}
        {exportMode === 'daily' && dayDocsCount === 0 && (
          <div className="bg-amber-500/15 border border-amber-500/30 rounded-lg p-3 text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">
                Nenhum documento encontrado especificamente para {selectedYear}/{String(selectedMonth).padStart(2, '0')}/{String(selectedDay).padStart(2, '0')}.
              </p>
              <p className="text-amber-300/80 leading-relaxed">
                {totalDocsCount > 0 ? (
                  <>
                    Existem <strong>{totalDocsCount} documento(s)</strong> no acervo total ({monthDocsCount} neste mês).{' '}
                    <button
                      onClick={() => setExportMode('all')}
                      className="underline font-bold text-amber-200 hover:text-white cursor-pointer ml-1"
                    >
                      Empacotar Acervo Completo
                    </button>{' '}
                    ou use o botão "Guardar Arquivo no Computador &amp; Empacotar" acima.
                  </>
                ) : (
                  <>
                    O acervo local ainda está vazio.{' '}
                    <button
                      onClick={() => setIsCustodyModalOpen(true)}
                      className="underline font-bold text-amber-200 hover:text-white cursor-pointer ml-1"
                    >
                      Clique aqui para guardar um arquivo do seu computador e empacotar
                    </button>.
                  </>
                )}
              </p>
            </div>
          </div>
        )}

        {exportMode === 'monthly' && monthDocsCount === 0 && (
          <div className="bg-amber-500/15 border border-amber-500/30 rounded-lg p-3 text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">
                Nenhum documento encontrado especificamente para {selectedYear}/{String(selectedMonth).padStart(2, '0')}.
              </p>
              <p className="text-amber-300/80 leading-relaxed">
                {totalDocsCount > 0 ? (
                  <>
                    Existem <strong>{totalDocsCount} documento(s)</strong> em outros períodos do acervo.{' '}
                    <button
                      onClick={() => setExportMode('all')}
                      className="underline font-bold text-amber-200 hover:text-white cursor-pointer ml-1"
                    >
                      Clique aqui para empacotar o Acervo Completo
                    </button>{' '}
                    ou use o botão "Guardar Arquivo no Computador &amp; Empacotar" acima para adicionar documentos agora.
                  </>
                ) : (
                  <>
                    O acervo local ainda está vazio.{' '}
                    <button
                      onClick={() => setIsCustodyModalOpen(true)}
                      className="underline font-bold text-amber-200 hover:text-white cursor-pointer ml-1"
                    >
                      Clique aqui para guardar um arquivo do seu computador e empacotar
                    </button>.
                  </>
                )}
              </p>
            </div>
          </div>
        )}

        {feedback && (
          <div
            className={`p-3 rounded-lg text-xs flex items-start gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}
      </div>

      {/* Exports Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Histórico de Pacotes de Exportação</h3>
            <p className="text-xs text-slate-500">
              {exports.length} pacotes gerados com integridade forense
            </p>
          </div>
        </div>

        {exports.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-xs">
            <Archive className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="font-semibold text-slate-700">Nenhum pacote mensal gerado ainda.</p>
            <p className="text-slate-400 mt-1">
              Selecione o mês e clique no botão acima para criar o primeiro pacote ZIP de custódia.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">Identificador</th>
                  <th className="py-3 px-4">Competência</th>
                  <th className="py-3 px-4">Documentos</th>
                  <th className="py-3 px-4">Tamanho ZIP</th>
                  <th className="py-3 px-4">Hash SHA-256 do Pacote</th>
                  <th className="py-3 px-4">Validação</th>
                  <th className="py-3 px-4 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-medium text-slate-800">
                {exports.map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{exp.id}</span>
                        {exp.day !== undefined ? (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                            📅 Diário
                          </span>
                        ) : exp.periodType === 'ALL' ? (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-800 border border-slate-300">
                            📦 Acervo Completo
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                            🗓️ Mensal
                          </span>
                        )}
                        {exp.partNumber !== undefined && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            Parte {exp.partNumber}
                          </span>
                        )}
                        {exp.isAutoGenerated && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Auto
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 font-bold rounded bg-slate-100 text-slate-700 border border-slate-200">
                        {exp.periodFormatted}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-bold text-slate-900">{exp.totalDocuments}</span> docs
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {formatBytes(exp.zipSizeBytes)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[10px] text-slate-500 max-w-[150px] truncate" title={exp.checksumSha256}>
                      {exp.checksumSha256}
                    </td>
                    <td className="py-3 px-4">
                      {exp.validation.allMatch ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          100% Hashes OK
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                          <AlertTriangle className="w-3 h-3" />
                          {exp.validation.hashesMatched}/{exp.validation.documentsValidated} OK
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {exp.status === 'ERRO' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                          <AlertTriangle className="w-3 h-3" />
                          Falha na Validação
                        </span>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {downloadingId === exp.id ? (
                            <button
                              disabled
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-amber-600 cursor-wait shadow-xs"
                            >
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>{downloadProgress?.percent || 0}%</span>
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                setActiveModalExport(exp);
                                handleStreamDownload(exp);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 transition-colors shadow-xs cursor-pointer"
                              title="Baixar Pacote ZIP com acompanhamento de progresso"
                            >
                              <Download className="w-3 h-3" />
                              <span>Baixar ZIP</span>
                            </button>
                          )}

                          <a
                            href={`/api/exports/${exp.id}/download`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/80 rounded-lg transition-colors border border-slate-200"
                            title="Abrir em Nova Aba (Download direto no navegador, bypassa iframe)"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>

                          <button
                            onClick={() => copyDownloadLink(exp)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/80 rounded-lg transition-colors border border-slate-200 cursor-pointer"
                            title="Copiar link direto de download"
                          >
                            {copiedId === exp.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rules of Safe Deletion Banner */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 flex items-start gap-3">
        <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h4 className="font-bold text-amber-950">
            Regra Rígida de Preservação e Exclusão Segura
          </h4>
          <p className="leading-relaxed">
            Antes de qualquer exclusão na base de dados, valide a exportação mensal, confira as quantidades e verifique se todos os hashes batem com o manifesto.
            A exclusão dos metadados no Firestore é estritamente independente da exclusão física de arquivos no Cloud Storage — apagar o registro no banco <strong>NUNCA</strong> apaga os arquivos originais automaticamente.
          </p>
        </div>
      </div>

      {/* Dedicated Download Modal with Multiple Delivery Modes */}
      {activeModalExport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            {/* Modal Header */}
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-500/10 text-emerald-400 rounded-xl border border-emerald-500/20">
                  <Archive className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-emerald-400">
                      {activeModalExport.id}
                    </span>
                    <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-800 text-slate-300 border border-slate-700">
                      {activeModalExport.periodFormatted}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-100 mt-0.5">
                    Download do Pacote de Custódia Mensal
                  </h3>
                </div>
              </div>
              <button
                onClick={() => {
                  setActiveModalExport(null);
                  setDownloadFeedback(null);
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 overflow-y-auto max-h-[75vh]">
              {/* Technical Specifications */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                <div>
                  <span className="text-slate-500 block text-[11px]">Arquivo</span>
                  <span className="font-semibold text-slate-800 break-all">{activeModalExport.zipFileName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">Volume</span>
                  <span className="font-bold text-slate-900">{formatBytes(activeModalExport.zipSizeBytes)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">Documentos</span>
                  <span className="font-semibold text-slate-800">{activeModalExport.totalDocuments} intactos</span>
                </div>
                <div className="col-span-2 sm:col-span-3 pt-2 border-t border-slate-200">
                  <span className="text-slate-500 block text-[11px]">Checksum Criptográfico SHA-256</span>
                  <div className="flex items-center gap-2 mt-0.5">
                    <code className="font-mono text-[11px] text-slate-700 bg-white px-2 py-1 rounded border border-slate-200 flex-1 truncate select-all">
                      {activeModalExport.checksumSha256}
                    </code>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(activeModalExport.checksumSha256);
                        setCopiedId('sha256');
                        setTimeout(() => setCopiedId(null), 2000);
                      }}
                      className="px-2 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 text-slate-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedId === 'sha256' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedId === 'sha256' ? 'Copiado!' : 'Copiar Hash'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Progress and Feedback Indicator */}
              {downloadingId === activeModalExport.id && downloadProgress && (
                <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-blue-900">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                      Transferindo pacote ZIP ({downloadProgress.percent}%)...
                    </span>
                    <span>
                      {formatBytes(downloadProgress.received)} / {formatBytes(downloadProgress.total)}
                    </span>
                  </div>
                  <div className="w-full bg-blue-200 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-blue-600 h-2 rounded-full transition-all duration-150"
                      style={{ width: `${downloadProgress.percent}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-blue-700">
                    Os bytes estão sendo transmitidos em fluxo contínuo. Ao concluir, o navegador registrará o arquivo na sua pasta de Downloads.
                  </p>
                </div>
              )}

              {downloadFeedback && (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                    downloadFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {downloadFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <p className="leading-relaxed font-medium">{downloadFeedback.message}</p>
                </div>
              )}

              {/* Delivery Channels */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Opções de Conclusão do Download
                </h4>

                {/* Option 1: In-App Stream with Progress */}
                <div className="p-4 rounded-xl border border-slate-200 hover:border-slate-300 bg-white transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 text-xs">
                        1. Download no Navegador (Com Barra de Progresso)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Transfere o arquivo por streaming diretamente nesta janela.
                    </p>
                  </div>
                  <button
                    onClick={() => handleStreamDownload(activeModalExport)}
                    disabled={downloadingId === activeModalExport.id}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    {downloadingId === activeModalExport.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Baixando ({downloadProgress?.percent || 0}%)...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Iniciar Download</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Option 2: Direct Tab (Iframe Safe Fallback) */}
                <div className="p-4 rounded-xl border-2 border-emerald-500/40 bg-emerald-50/30 transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-emerald-950 text-xs">
                        2. Abrir em Nova Aba (Download Direto Seguro)
                      </span>
                      <span className="px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-800 rounded border border-emerald-300">
                        Bypassa iFrame
                      </span>
                    </div>
                    <p className="text-[11px] text-emerald-800/80">
                      Recomendado caso o seu navegador restrinja o download automático dentro da janela embutida do AI Studio.
                    </p>
                  </div>
                  <a
                    href={`/api/exports/${activeModalExport.id}/download`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition-colors shadow-xs shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Abrir em Nova Aba</span>
                  </a>
                </div>

                {/* Option 3: Copy Direct Link */}
                <div className="p-4 rounded-xl border border-slate-200 hover:border-slate-300 bg-white transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <span className="font-bold text-slate-900 text-xs">
                      3. Copiar Link Direto de Download
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Copie o endereço exato para colar em outra aba ou utilizar no terminal (curl/wget).
                    </p>
                  </div>
                  <button
                    onClick={() => copyDownloadLink(activeModalExport)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    {copiedId === activeModalExport.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700 font-bold">Link Copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-600" />
                        <span>Copiar Link</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-100 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Custódia forense preservada com SHA-256 e manifesto analítico
              </span>
              <button
                onClick={() => {
                  setActiveModalExport(null);
                  setDownloadFeedback(null);
                }}
                className="px-4 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: GUARDAR ARQUIVO LOCALMENTE E EMPACOTAR (Item solicitado)          */}
      {/* ========================================================================= */}
      {isCustodyModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden flex flex-col">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-100 text-emerald-700 rounded-xl">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Guardar no Computador &amp; Empacotar
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Salve um documento físico na pasta local e inclua-o no pacote ZIP.
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsCustodyModalOpen(false);
                  setCustodyFile(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleCustodySubmit} className="p-6 space-y-4 text-xs">
              {/* File Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  1. Selecione o arquivo do seu computador *
                </label>
                <div className="border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-xl p-4 text-center transition-colors bg-slate-50 hover:bg-emerald-50/30">
                  <input
                    type="file"
                    id="custody-file-input"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        setCustodyFile(e.target.files[0]);
                      }
                    }}
                    className="hidden"
                  />
                  <label htmlFor="custody-file-input" className="cursor-pointer space-y-1 block">
                    <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                    {custodyFile ? (
                      <div className="space-y-0.5">
                        <span className="font-bold text-emerald-700 block truncate max-w-xs mx-auto">
                          {custodyFile.name}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {formatBytes(custodyFile.size)} • Clique para trocar arquivo
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        <span className="font-semibold text-slate-700 block">
                          Clique aqui para escolher um arquivo
                        </span>
                        <span className="text-[11px] text-slate-400 block">
                          PDF, JPG, PNG, DOCX, XLSX ou qualquer documento técnico
                        </span>
                      </div>
                    )}
                  </label>
                </div>
              </div>

              {/* Group Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  2. Vincular a qual Grupo / Obra da Whitelist? *
                </label>
                {groups.length > 0 ? (
                  <select
                    value={custodyGroupId}
                    onChange={(e) => setCustodyGroupId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium"
                    required
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} [{g.status}] — JID: {g.jid ? g.jid.slice(0, 20) + '...' : 'Padrão'}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
                    Nenhum grupo cadastrado na Whitelist. O arquivo será guardado no grupo padrão "IMPACTO - TESTE".
                  </div>
                )}
                <p className="text-[11px] text-slate-500 mt-1">
                  O documento será salvo fisicamente na subpasta organizada com o nome deste grupo.
                </p>
              </div>

              {/* Checkbox: Package Immediately */}
              <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-xl flex items-start gap-2.5">
                <input
                  type="checkbox"
                  id="package-immediately"
                  checked={custodyPackageNow}
                  onChange={(e) => setCustodyPackageNow(e.target.checked)}
                  className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                />
                <label htmlFor="package-immediately" className="cursor-pointer space-y-0.5">
                  <span className="font-bold text-emerald-900 block">
                    Gerar e atualizar o pacote ZIP imediatamente
                  </span>
                  <span className="text-[11px] text-emerald-700 block leading-relaxed">
                    Além de salvar na pasta local no seu computador, inclui este arquivo imediatamente no pacote de exportação pronto para download.
                  </span>
                </label>
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsCustodyModalOpen(false);
                    setCustodyFile(null);
                  }}
                  className="px-4 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={isCustodySaving || !custodyFile}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  {isCustodySaving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Guardando e Empacotando...</span>
                    </>
                  ) : (
                    <>
                      <HardDrive className="w-3.5 h-3.5" />
                      <span>Guardar no Computador &amp; Empacotar</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: EMPACOTAMENTO INTELIGENTE POR IA (Item Solicitado) */}
      {/* ======================================================== */}
      {isAiModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 shadow-2xl border border-slate-200 space-y-5 animate-in fade-in zoom-in-95 duration-150 my-8 max-h-[90vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-4 shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-to-br from-amber-400 to-yellow-500 rounded-xl text-slate-950 shadow-sm">
                  <Sparkles className="w-5 h-5 fill-amber-300 text-slate-950" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">
                      Empacotamento Inteligente por IA
                    </h3>
                    <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-200 rounded-full">
                      Fechamento Diário Automatizado
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Varre os grupos selecionados, busca arquivos de todas as datas (inclusive anteriores) e fecha cada dia em ZIP.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!isAiProcessing) {
                    setIsAiModalOpen(false);
                    setAiResult(null);
                    setAiError(null);
                  }
                }}
                disabled={isAiProcessing}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Area */}
            <div className="overflow-y-auto flex-1 pr-1 space-y-4">
              {!aiResult ? (
                <>
                  {/* Instructions Banner */}
                  <div className="p-3.5 bg-gradient-to-r from-amber-50 to-yellow-50 border border-amber-200 rounded-xl flex items-start gap-3">
                    <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950 space-y-1">
                      <p className="font-semibold">
                        Como funciona o fechamento dia a dia por IA:
                      </p>
                      <p className="text-[11px] leading-relaxed text-amber-900">
                        1. <strong>Escolha todos os grupos desejados</strong> abaixo.<br />
                        2. A IA <strong>varre todos os grupos</strong> e localiza todos os arquivos de todas as datas (incluindo dias anteriores automaticamente).<br />
                        3. Quando ela entende que um determinado dia já foi <strong>totalmente verificado em todos os grupos</strong>, ela <strong>empacota aquele dia em ZIP automaticamente</strong>.<br />
                        4. Se o dia exceder o limite de tamanho configurado, ela aplica a regra de <strong>múltiplos ZIPs (Parte 1, Parte 2...)</strong>, fechando o dia completo com todos os arquivos!
                      </p>
                    </div>
                  </div>

                  {/* Group Selection Section */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <span>1. Selecione os Grupos para a Varredura:</span>
                        <span className="text-[11px] font-normal text-slate-500">
                          ({selectedAiGroupIds.length} de {groups.length} selecionados)
                        </span>
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleSelectAllAiGroups}
                          disabled={isAiProcessing}
                          className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 hover:underline cursor-pointer"
                        >
                          Selecionar Todos
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={handleDeselectAllAiGroups}
                          disabled={isAiProcessing}
                          className="text-[11px] font-semibold text-slate-600 hover:text-slate-800 hover:underline cursor-pointer"
                        >
                          Desmarcar Todos
                        </button>
                      </div>
                    </div>

                    {/* Filter search */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={aiGroupSearch}
                        onChange={(e) => setAiGroupSearch(e.target.value)}
                        placeholder="Filtrar grupos por nome ou JID..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-amber-400 focus:bg-white"
                      />
                    </div>

                    {/* Groups list */}
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto bg-slate-50/50">
                      {groups.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-500">
                          Nenhum grupo cadastrado no momento. Adicione grupos na aba de Grupos Autorizados ou conecte o WhatsApp.
                        </div>
                      ) : (
                        groups
                          .filter((g) => {
                            if (!aiGroupSearch.trim()) return true;
                            const q = aiGroupSearch.toLowerCase();
                            return (
                              (g.name && g.name.toLowerCase().includes(q)) ||
                              (g.jid && g.jid.toLowerCase().includes(q))
                            );
                          })
                          .map((group) => {
                            const isSelected = selectedAiGroupIds.includes(group.id || group.jid || '');
                            return (
                              <div
                                key={group.id || group.jid}
                                onClick={() => !isAiProcessing && handleToggleAiGroup(group.id || group.jid || '')}
                                className={`p-2.5 flex items-center justify-between gap-3 hover:bg-amber-50/50 transition-colors cursor-pointer ${
                                  isSelected ? 'bg-amber-50/30' : ''
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => {}}
                                    disabled={isAiProcessing}
                                    className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-bold text-slate-900 truncate">
                                        {group.name}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.2 text-[9px] font-bold rounded ${
                                          group.status === 'ATIVO'
                                            ? 'bg-emerald-100 text-emerald-800'
                                            : 'bg-slate-200 text-slate-700'
                                        }`}
                                      >
                                        {group.status}
                                      </span>
                                    </div>
                                    <p className="text-[10px] text-slate-500 font-mono truncate">
                                      {group.jid || group.id}
                                    </p>
                                  </div>
                                </div>

                                <div className="shrink-0 text-right">
                                  <span className="text-[11px] font-semibold text-slate-700 bg-white px-2 py-0.5 rounded border border-slate-200">
                                    {group.capturedCount || 0} arquivos
                                  </span>
                                </div>
                              </div>
                            );
                          })
                      )}
                    </div>
                  </div>

                  {/* Threshold Selection Section */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <label className="text-xs font-bold text-slate-800 flex items-center justify-between">
                      <span>2. Limite Máximo de Tamanho por Arquivo ZIP:</span>
                      <span className="text-amber-800 font-mono font-bold">{aiThresholdMb} MB</span>
                    </label>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[10, 25, 50, 100, 250, 500].map((mb) => (
                        <button
                          key={mb}
                          type="button"
                          onClick={() => setAiThresholdMb(mb)}
                          disabled={isAiProcessing}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                            aiThresholdMb === mb
                              ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-xs ring-1 ring-amber-400'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {mb} MB
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Regra de múltiplos pacotes: Se um dia tiver mais de <strong>{aiThresholdMb} MB</strong>, a IA dividirá em <strong>Parte 1, Parte 2...</strong> sem truncar nenhum arquivo.
                    </p>
                  </div>

                  {/* Sync WhatsApp Checkbox */}
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-slate-800 block">
                        Varredura de Histórico e Mensagens Pendentes
                      </span>
                      <span className="text-[11px] text-slate-500 block">
                        Verifica mídias recebidas no WhatsApp e enfileira downloads pendentes antes de fechar os dias.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={aiSyncWhatsApp}
                      onChange={(e) => setAiSyncWhatsApp(e.target.checked)}
                      disabled={isAiProcessing}
                      className="rounded text-amber-600 focus:ring-amber-500 cursor-pointer h-4 w-4"
                    />
                  </div>

                  {/* Processing Status Banner */}
                  {isAiProcessing && (
                    <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-3">
                      <Loader2 className="w-5 h-5 text-amber-700 animate-spin shrink-0" />
                      <div className="space-y-0.5 text-xs text-amber-950">
                        <span className="font-bold block">Varredura e empacotamento em andamento...</span>
                        <span className="text-[11px] text-amber-800 block font-mono">
                          {aiProcessingStep}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Error Banner */}
                  {aiError && (
                    <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{aiError}</span>
                    </div>
                  )}
                </>
              ) : (
                /* Report View: Empacotamento Concluído */
                <div className="space-y-4">
                  <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4 className="text-sm font-bold text-emerald-950">
                        Fechamento Diário por IA Concluído com Sucesso!
                      </h4>
                      <p className="text-xs text-emerald-800">
                        {aiResult.message}
                      </p>
                    </div>
                  </div>

                  {/* Summary Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">Grupos Varidos</span>
                      <span className="text-lg font-bold text-slate-900">{aiResult.totalGroupsScanned}</span>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">Dias Fechados</span>
                      <span className="text-lg font-bold text-emerald-600">{aiResult.totalDaysProcessed}</span>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">Pacotes ZIP</span>
                      <span className="text-lg font-bold text-amber-600">{aiResult.totalPackagesCreated}</span>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">Arquivos Salvos</span>
                      <span className="text-lg font-bold text-blue-600">{aiResult.totalDocumentsPreserved}</span>
                    </div>
                  </div>

                  {/* List of Days Processed */}
                  <div className="space-y-3">
                    <h5 className="text-xs font-bold text-slate-800">
                      Pacotes Fechados Dia a Dia (Prontos para Download):
                    </h5>

                    {aiResult.days.length === 0 ? (
                      <p className="text-xs text-slate-500 p-3 bg-slate-50 rounded-lg text-center">
                        Nenhum arquivo encontrado nas datas pesquisadas.
                      </p>
                    ) : (
                      aiResult.days.map((daySummary) => (
                        <div
                          key={daySummary.date}
                          className="border border-slate-200 rounded-xl p-3 bg-white space-y-2.5 shadow-2xs"
                        >
                          <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-2">
                            <div className="flex items-center gap-2">
                              <Calendar className="w-4 h-4 text-emerald-600" />
                              <span className="text-xs font-bold text-slate-900">
                                📅 Dia {daySummary.date}
                              </span>
                              <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded">
                                {daySummary.totalDocuments} arquivos ({formatBytes(daySummary.totalSizeBytes)})
                              </span>
                            </div>

                            <span className="text-[10px] text-slate-500">
                              Grupos: {daySummary.groupsCovered.join(', ')}
                            </span>
                          </div>

                          {/* List of Packages for this Day */}
                          <div className="space-y-1.5">
                            {daySummary.packages.map((pkg) => (
                              <div
                                key={pkg.id}
                                className="flex items-center justify-between gap-3 p-2 bg-slate-50 rounded-lg border border-slate-200/80 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-bold text-slate-800 truncate">
                                      {pkg.id}
                                    </span>
                                    {pkg.partNumber && (
                                      <span className="px-1.5 py-0.2 text-[9px] font-bold bg-amber-100 text-amber-900 rounded">
                                        Parte {pkg.partNumber}
                                      </span>
                                    )}
                                    <span className="text-[10px] text-slate-500">
                                      {formatBytes(pkg.zipSizeBytes)}
                                    </span>
                                  </div>
                                  <p className="text-[10px] text-slate-400 font-mono truncate">
                                    SHA-256: {pkg.checksumSha256.substring(0, 16)}...
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleStreamDownload(pkg)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-700 bg-emerald-100 hover:bg-emerald-200 rounded-md transition-colors cursor-pointer shrink-0"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Baixar ZIP</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0">
              {!aiResult ? (
                <>
                  <button
                    type="button"
                    onClick={() => setIsAiModalOpen(false)}
                    disabled={isAiProcessing}
                    className="px-4 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    onClick={handleStartAiPackaging}
                    disabled={isAiProcessing || selectedAiGroupIds.length === 0}
                    className="inline-flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-lg shadow-sm transition-all cursor-pointer"
                  >
                    {isAiProcessing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-slate-950" />
                        <span>Varrendo e Empacotando...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 fill-amber-300 text-slate-950" />
                        <span>Iniciar Varredura e Empacotamento por IA</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                <div className="w-full flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setAiResult(null);
                      setAiError(null);
                    }}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                  >
                    ← Executar Nova Varredura
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsAiModalOpen(false);
                      setAiResult(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-lg shadow-sm transition-colors cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Concluir e Voltar aos Pacotes</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
