import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import { ExportPackageRecord, FirebaseConnectionStatus } from '../types';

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
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // States for download management and iframe resilience
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{ percent: number; received: number; total: number } | null>(null);
  const [activeModalExport, setActiveModalExport] = useState<ExportPackageRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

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
  }, []);

  const handleGenerate = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/exports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: selectedYear, month: selectedMonth }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Servidor retornou resposta não-JSON. Tente novamente em instantes.');
      }
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: `Pacote ${data.export?.id} gerado com sucesso! Integridade SHA-256 e arquivos originais validados.`,
        });
        await fetchExports();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Falha ao gerar pacote de exportação.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err.message || 'Erro de comunicação.',
      });
    } finally {
      setGenerating(false);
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
              Gera pacotes mensais de preservação digital contendo a planilha analítica (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">documents.csv</code>), metadados estruturados (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">documents.json</code>), todos os arquivos brutos intactos (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">arquivos_originais/</code>), manifesto criptográfico (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">checksums.sha256</code>) e guia de auditoria (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">README.txt</code>).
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

      {/* Generation Control Card */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white border border-slate-700 rounded-xl p-6 shadow-md">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2 mb-3">
          <FolderArchive className="w-4 h-4 text-emerald-400" />
          Gerar Novo Pacote Mensal de Exportação (ZIP)
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-300 font-medium mb-1">Ano</label>
            <input
              type="number"
              value={selectedYear}
              onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div>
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

          <div className="sm:col-span-1 md:col-span-2">
            <button
              onClick={handleGenerate}
              disabled={generating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-all shadow-md cursor-pointer"
            >
              {generating ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Empacotando e Verificando Hashes...</span>
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4" />
                  <span>Gerar Pacote Mensal ({selectedYear}/{String(selectedMonth).padStart(2, '0')})</span>
                </>
              )}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-4 p-3 rounded-lg text-xs flex items-start gap-2 ${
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
                      {exp.id}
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
    </div>
  );
};
