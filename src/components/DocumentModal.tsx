import React, { useState } from 'react';
import {
  X,
  Download,
  Copy,
  Check,
  FileText,
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  FolderOpen,
  Calendar,
  Layers,
  HardDrive,
  User,
  Hash,
  Tag,
  Cloud,
  CheckCircle2,
  Plane,
  Sparkles,
  RefreshCw,
  Camera,
  Eye,
} from 'lucide-react';
import { DocumentRecord } from '../types';

interface DocumentModalProps {
  document: DocumentRecord | null;
  onClose: () => void;
  onSelectAnotherDoc?: (id: string) => void;
}

export const DocumentModal: React.FC<DocumentModalProps> = ({
  document,
  onClose,
  onSelectAnotherDoc,
}) => {
  const [copiedHash, setCopiedHash] = useState(false);
  const [copiedSuggestedName, setCopiedSuggestedName] = useState(false);
  const [isReanalyzing, setIsReanalyzing] = useState(false);
  const [reanalyzeMsg, setReanalyzeMsg] = useState<string | null>(null);

  if (!document) return null;

  const handleCopyHash = () => {
    navigator.clipboard.writeText(document.sha256);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  const handleCopySuggestedName = () => {
    if (document.suggestedFileName) {
      navigator.clipboard.writeText(document.suggestedFileName);
      setCopiedSuggestedName(true);
      setTimeout(() => setCopiedSuggestedName(false), 2000);
    }
  };

  const handleReanalyze = async () => {
    if (!document) return;
    setIsReanalyzing(true);
    setReanalyzeMsg(null);
    try {
      const res = await fetch(`/api/documents/${document.id}/reanalyze`, { method: 'POST' });
      if (res.ok) {
        setReanalyzeMsg('Reanálise reenfileirada com sucesso!');
        setTimeout(() => setReanalyzeMsg(null), 3000);
      } else {
        setReanalyzeMsg('Falha ao reenfileirar reanálise.');
      }
    } catch {
      setReanalyzeMsg('Erro de conexão ao solicitar reanálise.');
    } finally {
      setIsReanalyzing(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const isImage = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(document.extension.toLowerCase());
  const isPdf = document.extension.toLowerCase() === 'pdf';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center font-mono font-bold text-xs">
              {document.id.replace('DOC-', '#')}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-slate-100">
                  DOCUMENTO {document.id}
                </h3>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                    document.status === 'CAPTURADO'
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                      : document.status === 'DUPLICADO'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  {document.status}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate max-w-md">
                {document.originalFileName}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
          {/* Duplicity notice if applicable */}
          {document.status === 'DUPLICADO' && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex items-start gap-3 text-amber-900 text-xs">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-amber-950">DUPLICIDADE DETECTADA (Seção 12)</p>
                <p className="mt-0.5">
                  Este arquivo possui hash SHA-256 exatamente idêntico a um documento capturado anteriormente.
                  Conforme a regra do POC, o original foi mantido e este reenvio foi registrado preservando sua linha do tempo.
                </p>
                {document.duplicateOf && (
                  <p className="mt-1 font-semibold text-amber-800">
                    Documento pioneiro: <span className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">{document.duplicateOf}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Section 17 Structured Metadata Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                Nome Original do Arquivo
              </span>
              <p className="font-semibold text-slate-900 break-all">{document.originalFileName}</p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
                Grupo Autorizado
              </span>
              <p className="font-semibold text-slate-900">{document.groupName}</p>
              <p className="text-[10px] text-slate-400 font-mono mt-0.5">{document.groupId}</p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <User className="w-3.5 h-3.5 text-slate-400" />
                Remetente WhatsApp
              </span>
              <p className="font-semibold text-slate-900">{document.senderName}</p>
              <p className="text-[10px] text-slate-400 font-mono mt-0.5">{document.senderId}</p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                Data e Hora do Recebimento
              </span>
              <p className="font-semibold text-slate-900">
                {new Date(document.receivedAt).toLocaleString('pt-BR')}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Capturado pelo Agente: {document.capturedAt ? new Date(document.capturedAt).toLocaleTimeString('pt-BR') : 'Pendente'}
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                Tipo MIME e Extensão
              </span>
              <p className="font-semibold text-slate-900">{document.mimeType}</p>
              <p className="text-[10px] text-slate-500 mt-0.5 uppercase">
                Extensão: .{document.extension} {document.pageCount ? `• ${document.pageCount} páginas` : ''}
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                Tamanho e Isolamento Físico
              </span>
              <p className="font-semibold text-slate-900">{formatFileSize(document.sizeBytes)} ({document.sizeBytes.toLocaleString()} bytes)</p>
              <p className="text-[10px] text-slate-400 font-mono mt-0.5 truncate" title={document.storagePath}>
                Path: /{document.storagePath}
              </p>
            </div>

            {/* Document Type & Identification Status */}
            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <Tag className="w-3.5 h-3.5 text-slate-400" />
                Classificação & Tipo Documental
              </span>
              <p className="font-bold text-slate-900">
                {document.documentType} {document.documentNumber ? `(#${document.documentNumber})` : ''}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold border border-emerald-200">
                  {document.identificationStatus}
                </span>
                <span className="text-[10px] text-slate-500">
                  Método: {document.identificationMethod}
                </span>
              </div>
            </div>

            {/* Cloud Storage & Firestore Sync */}
            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              <span className="text-slate-500 font-medium flex items-center gap-1.5 mb-1">
                <Cloud className="w-3.5 h-3.5 text-slate-400" />
                Sincronização Cloud Storage & Firestore
              </span>
              <div className="flex items-center gap-1.5 text-emerald-700 font-bold text-xs mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Metadados no Cloud Firestore</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Arquivo físico original mantido separado no Cloud Storage (nunca no Firestore).
              </p>
            </div>
          </div>

          {/* Análise e Nomenclatura Aeronáutica Automática (Fase 1) */}
          <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 pb-2 border-b border-emerald-200/60">
              <div className="flex items-center gap-2">
                <span className={`p-1 rounded-md text-white ${document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL' ? 'bg-purple-600' : 'bg-emerald-600'}`}>
                  {document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL' ? (
                    <Camera className="w-4 h-4" />
                  ) : (
                    <Plane className="w-4 h-4" />
                  )}
                </span>
                <div>
                  <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    Análise e Nomenclatura Aeronáutica
                    <span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${
                      document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL'
                        ? 'text-purple-700 bg-purple-100 border-purple-300'
                        : 'text-emerald-700 bg-emerald-100 border-emerald-300'
                    }`}>
                      {document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL'
                        ? 'Fase 2 (Visual Multimodal)'
                        : 'Fase 1 (Determinística)'}
                    </span>
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    {document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL'
                      ? 'Interpretação factual de fotografia técnica via IA sem alterar bytes originais'
                      : 'Extração direta de texto e heurísticas estritas sem alterar bytes originais'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleReanalyze}
                  disabled={isReanalyzing}
                  className="text-xs font-semibold px-2.5 py-1 bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg flex items-center gap-1 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  title="Reexecutar a extração determinística para este documento"
                >
                  <RefreshCw className={`w-3 h-3 ${isReanalyzing ? 'animate-spin' : ''}`} />
                  <span>Reanalisar</span>
                </button>
              </div>
            </div>

            {reanalyzeMsg && (
              <div className="mb-3 p-2 bg-emerald-100 text-emerald-900 text-xs rounded-lg font-medium">
                {reanalyzeMsg}
              </div>
            )}

            {/* Nome Sugerido */}
            <div className="bg-white border border-emerald-200 rounded-lg p-3 mb-3 shadow-2xs">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  Nome Sugerido para Organização (suggestedFileName)
                </span>
                {document.suggestedFileName && (
                  <button
                    onClick={handleCopySuggestedName}
                    className="text-[11px] font-medium text-emerald-700 hover:text-emerald-800 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedSuggestedName ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedSuggestedName ? 'Copiado!' : 'Copiar'}
                  </button>
                )}
              </div>
              <p className="font-mono text-xs font-bold text-slate-900 break-all select-all">
                {document.suggestedFileName || document.originalFileName}
              </p>
              <p className="text-[10px] text-slate-500 mt-1">
                * O arquivo físico em disco permanece com seu caminho e bytes originais 100% intactos. O nome sugerido é um identificador lógico rastreável.
              </p>
            </div>

            {/* Metadados Aeronáuticos Identificados */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 text-xs">
              <div className="bg-white/80 border border-slate-200 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-500 block font-medium">Matrícula / Aeronave</span>
                <span className="font-bold text-slate-900 font-mono text-xs">
                  {document.aviationData?.aircraftRegistration || 'Não identificada'}
                </span>
                {document.aviationData?.aircraftModel && (
                  <span className="text-[10px] text-slate-600 block mt-0.5">
                    {document.aviationData.aircraftManufacturer ? `${document.aviationData.aircraftManufacturer} ` : ''}
                    {document.aviationData.aircraftModel}
                  </span>
                )}
              </div>

              <div className="bg-white/80 border border-slate-200 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-500 block font-medium">Tipo Documental & Registro</span>
                <span className="font-bold text-slate-900 text-xs">
                  {document.aviationData?.documentTypeLabel || document.documentType || 'Geral'}
                </span>
                {document.aviationData?.recordId && (
                  <span className="text-[10px] text-amber-800 font-semibold block mt-0.5">
                    Nº Registro: #{document.aviationData.recordId}
                  </span>
                )}
              </div>

              <div className="bg-white/80 border border-slate-200 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-500 block font-medium">Sistema / Componente</span>
                <span className="font-bold text-slate-900 text-xs">
                  {document.aviationData?.systemOrComponent || 'Não especificado'}
                </span>
                {document.aviationData?.partNumber && (
                  <span className="text-[10px] text-slate-600 block mt-0.5 font-mono">
                    P/N: {document.aviationData.partNumber}
                  </span>
                )}
              </div>

              <div className="bg-white/80 border border-slate-200 rounded-lg p-2.5 sm:col-span-2">
                <span className="text-[10px] text-slate-500 block font-medium">
                  {document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL'
                    ? 'Observação Visual / Discrepância Aparente'
                    : 'Problema / Discrepância Relatada'}
                </span>
                <p className="font-medium text-slate-800 text-xs mt-0.5">
                  {document.aviationData?.apparentDiscrepancy ||
                    document.aviationData?.visualObservation ||
                    document.aviationData?.issueDescription ||
                    'Sem discrepância explicitamente observada ou relatada'}
                </p>
                {document.aviationData?.visiblePlatesOrLabels && document.aviationData.visiblePlatesOrLabels.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {document.aviationData.visiblePlatesOrLabels.map((lbl, idx) => (
                      <span key={idx} className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono border border-slate-200">
                        🏷️ {lbl}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white/80 border border-slate-200 rounded-lg p-2.5">
                <span className="text-[10px] text-slate-500 block font-medium">Status & Nível de Confiança</span>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase border ${
                    document.aviationData?.confidence === 'HIGH'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : document.aviationData?.confidence === 'MEDIUM'
                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                      : 'bg-slate-100 text-slate-700 border-slate-300'
                  }`}>
                    {document.aviationData?.confidence === 'HIGH' ? 'Alta Confiança' : document.aviationData?.confidence === 'MEDIUM' ? 'Média Confiança' : 'Baixa Confiança'}
                  </span>
                  <span className="text-[10px] text-slate-500 uppercase font-mono">
                    [{document.analysisStatus || 'PENDENTE'}]
                  </span>
                </div>
              </div>
            </div>

            {/* Diagnóstico Operacional de Erro/Inconclusão (quando aplicável) */}
            {(document.analysisStatus === 'FAILED' || (document.analysisStatus === 'INCONCLUSIVE' && document.lastError)) && (
              <div className="mt-3 p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-[11px] text-rose-900 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong>Causa Operacional:</strong> {document.lastError || 'Análise visual concluída sem identificação suficiente ou interrompida.'}
                </div>
              </div>
            )}

            {/* Aviso Operacional de Observação Visual (Seção 5 & 6) */}
            {document.aviationData?.isPreliminaryVisualObservation && (
              <div className="mt-3 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong>Aviso Operacional:</strong> Os dados desta análise são <em>observações visuais preliminares</em> extraídas da fotografia. Não constituem laudo de manutenção, diagnóstico conclusivo ou atestado de aeronavegabilidade.
                </div>
              </div>
            )}

            {/* Evidências Encontradas */}
            {document.aviationData?.evidence && document.aviationData.evidence.length > 0 && (
              <div className="mt-3 bg-white/70 border border-emerald-100 rounded-lg p-2.5 text-xs">
                <span className="text-[11px] font-semibold text-slate-700 block mb-1">
                  {document.aviationData?.analysisMode === 'VISUAL_MULTIMODAL'
                    ? 'Evidências Visuais Identificadas na Imagem:'
                    : 'Evidências Textuais Identificadas no Arquivo:'}
                </span>
                <ul className="list-disc list-inside space-y-0.5 text-[11px] text-slate-600">
                  {document.aviationData.evidence.map((ev: string, i: number) => (
                    <li key={i}>{ev}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* SHA-256 Box */}
          <div className="bg-slate-900 text-slate-200 rounded-xl p-4 border border-slate-800">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-400 flex items-center gap-1.5">
                <Hash className="w-3.5 h-3.5 text-emerald-400" />
                Assinatura Digital de Integridade (SHA-256)
              </span>
              <button
                onClick={handleCopyHash}
                className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition-colors cursor-pointer"
              >
                {copiedHash ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {copiedHash ? 'Copiado!' : 'Copiar Hash'}
              </button>
            </div>
            <p className="font-mono text-xs text-emerald-300 break-all bg-slate-950/80 p-2.5 rounded-lg border border-slate-800">
              {document.sha256 || 'Nenhum hash calculado (erro)'}
            </p>
          </div>

          {/* Document Preview Area (Section 17: Visualização do arquivo quando suportado) */}
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50">
            <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-3">
              Visualização Prévia do Arquivo Preservado
            </h4>

            {document.archivedInDrive ? (
              <div className="flex flex-col items-center justify-center p-6 bg-white border border-slate-200 rounded-lg text-center">
                <FileText className="w-12 h-12 text-sky-500 mb-2" />
                <p className="text-xs font-semibold text-slate-800">{document.originalFileName}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Arquivo definitivo no Google Drive{document.remotePath ? `: ${document.remotePath}` : ''}.
                </p>
                {document.driveUrl && (
                  <a
                    href={document.driveUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Abrir no Google Drive
                  </a>
                )}
              </div>
            ) : document.status === 'ERRO' ? (
              <div className="text-center py-8 text-rose-600">
                <AlertTriangle className="w-8 h-8 mx-auto mb-2 opacity-80" />
                <p className="font-medium text-xs">Arquivo em estado de erro durante a captura.</p>
                <p className="text-[11px] text-slate-500 mt-1">{document.lastError || 'Falha no processamento do anexo.'}</p>
              </div>
            ) : isImage ? (
              <div className="flex flex-col items-center justify-center bg-white border border-slate-200 rounded-lg p-3 overflow-hidden">
                <img
                  src={`/api/documents/${document.id}/file`}
                  alt={document.originalFileName}
                  className="max-h-72 max-w-full object-contain rounded shadow-xs"
                />
                <p className="text-[11px] text-slate-400 mt-2">
                  Visualização fiel sem alteração dimensional ou de compressão.
                </p>
              </div>
            ) : isPdf ? (
              <div className="flex flex-col items-center justify-center p-6 bg-white border border-slate-200 rounded-lg text-center">
                <FileText className="w-12 h-12 text-rose-500 mb-2" />
                <p className="text-xs font-semibold text-slate-800">{document.originalFileName}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Documento PDF preservado na íntegra ({document.pageCount ? `${document.pageCount} páginas` : 'multipage'}).
                </p>
                <a
                  href={`/api/documents/${document.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Abrir PDF no Navegador
                </a>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-6 bg-white border border-slate-200 rounded-lg text-center">
                <FileText className="w-12 h-12 text-indigo-500 mb-2" />
                <p className="text-xs font-semibold text-slate-800">{document.originalFileName}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Formato binário preservado (.{document.extension}). Pronto para download imediato.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            Regra Fundamental: Arquivo original intacto e recuperável.
          </span>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              Fechar
            </button>

            {document.status !== 'ERRO' && (
              <a
                href={document.driveUrl || `/api/documents/${document.id}/file`}
                target="_blank"
                rel="noopener noreferrer"
                download={document.driveUrl ? undefined : document.originalFileName}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-xs transition-colors"
                title={document.archivedInDrive ? 'Abre o arquivo definitivo no Google Drive' : 'Abre em nova aba para contornar restrições de iframe'}
              >
                <Download className="w-3.5 h-3.5" />
                {document.archivedInDrive ? 'Abrir no Drive' : 'Baixar Arquivo Original'}
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
