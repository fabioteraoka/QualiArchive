import React, { useState, useMemo } from 'react';
import {
  FileText,
  Search,
  Download,
  Eye,
  CheckCircle2,
  CopyCheck,
  AlertCircle,
  FileCode,
  Filter,
  ArrowUpDown,
  FolderOpen,
  Plane,
  Sparkles,
  Tag,
  Camera,
} from 'lucide-react';
import { DocumentRecord } from '../types';

interface DocumentsTableProps {
  documents: DocumentRecord[];
  /** Total geral (todas as páginas); sem ele, usa o tamanho da página. */
  total?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  sort?: 'message' | 'capture';
  onSortChange?: (sort: 'message' | 'capture') => void;
  onSelectDocument: (doc: DocumentRecord) => void;
  onRefresh: () => void;
  onOpenStorageFolder?: () => void;
}

export const DocumentsTable: React.FC<DocumentsTableProps> = ({
  documents,
  total,
  page = 0,
  pageSize = 200,
  onPageChange,
  sort = 'message',
  onSortChange,
  onSelectDocument,
  onRefresh,
  onOpenStorageFolder,
}) => {
  const totalCount = total ?? documents.length;
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');

  const uniqueGroups = useMemo(() => {
    const set = new Set<string>();
    documents.forEach((d) => {
      if (d.groupName) set.add(d.groupName);
    });
    return Array.from(set);
  }, [documents]);

  const uniqueTypes = useMemo(() => {
    const set = new Set<string>();
    documents.forEach((d) => {
      if (d.documentType) set.add(d.documentType);
    });
    return Array.from(set);
  }, [documents]);

  const filtered = useMemo(() => {
    return documents.filter((doc) => {
      const matchesSearch =
        doc.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
        doc.originalFileName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (doc.suggestedFileName && doc.suggestedFileName.toLowerCase().includes(searchTerm.toLowerCase())) ||
        doc.senderName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        doc.groupName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (doc.documentNumber && doc.documentNumber.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.aircraftRegistration && doc.aviationData.aircraftRegistration.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.aircraftModel && doc.aviationData.aircraftModel.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.recordId && doc.aviationData.recordId.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.systemOrComponent && doc.aviationData.systemOrComponent.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.issueDescription && doc.aviationData.issueDescription.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.partNumber && doc.aviationData.partNumber.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.apparentDiscrepancy && doc.aviationData.apparentDiscrepancy.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (doc.aviationData?.visualObservation && doc.aviationData.visualObservation.toLowerCase().includes(searchTerm.toLowerCase())) ||
        doc.sha256.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesStatus = statusFilter === 'ALL' || doc.status === statusFilter;
      const matchesGroup = groupFilter === 'ALL' || doc.groupName === groupFilter;
      const matchesType = typeFilter === 'ALL' || doc.documentType === typeFilter;

      return matchesSearch && matchesStatus && matchesGroup && matchesType;
    });
  }, [documents, searchTerm, statusFilter, groupFilter, typeFilter]);

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const formatTime = (isoString: string): string => {
    try {
      const date = new Date(isoString);
      return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return isoString;
    }
  };

  const formatDate = (isoString: string): string => {
    try {
      const date = new Date(isoString);
      return date.toLocaleDateString('pt-BR');
    } catch {
      return '';
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'CAPTURADO':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3" />
            CAPTURADO
          </span>
        );
      case 'DUPLICADO':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
            <CopyCheck className="w-3 h-3" />
            DUPLICADO
          </span>
        );
      case 'ERRO':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-200">
            <AlertCircle className="w-3 h-3" />
            ERRO
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-800">
            {status}
          </span>
        );
    }
  };

  const getExtensionBadge = (ext: string) => {
    const upper = ext.toUpperCase();
    let colorClass = 'bg-slate-100 text-slate-700 border-slate-200';
    if (upper === 'PDF') colorClass = 'bg-rose-50 text-rose-700 border-rose-200';
    else if (['JPG', 'JPEG', 'PNG'].includes(upper)) colorClass = 'bg-blue-50 text-blue-700 border-blue-200';
    else if (['XLS', 'XLSX'].includes(upper)) colorClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';
    else if (['DOC', 'DOCX'].includes(upper)) colorClass = 'bg-indigo-50 text-indigo-700 border-indigo-200';

    return (
      <span className={`px-2 py-0.5 text-[11px] font-bold rounded border uppercase tracking-wider ${colorClass}`}>
        {upper}
      </span>
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
      {/* Header and Filters */}
      <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex flex-col md:flex-row gap-3 items-start md:items-center justify-between">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Arquivos Capturados</h2>
            <p className="text-xs text-slate-500">
              Mostrando {filtered.length} nesta página de {totalCount} documentos preservados
              {' '}· ordenado por {sort === 'capture' ? 'data de captura' : 'data da mensagem'}
            </p>
          </div>
          {onOpenStorageFolder && (
            <button
              onClick={onOpenStorageFolder}
              title="Acessar pasta dos arquivos no computador e configurar local de gravação"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-emerald-600" />
              <span>Pasta no Computador</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {/* Search */}
          <div className="relative flex-1 md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por arquivo, remetente, grupo, ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-800"
            />
          </div>

          {/* Ordenação por data */}
          {onSortChange && (
            <select
              value={sort}
              onChange={(e) => onSortChange(e.target.value as 'message' | 'capture')}
              aria-label="Ordenar por data"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="message">Data da mensagem</option>
              <option value="capture">Data de captura</option>
            </select>
          )}

          {/* Filter Status */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar por Status"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="ALL">Todos os Status</option>
            <option value="CAPTURADO">Capturados</option>
            <option value="DUPLICADO">Duplicidades</option>
            <option value="ERRO">Erros</option>
          </select>

          {/* Filter Group */}
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            aria-label="Filtrar por Grupo"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="ALL">Todos os Grupos</option>
            {uniqueGroups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          {/* Filter Document Type */}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filtrar por Tipo Documental"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="ALL">Todos os Tipos Documentais</option>
            {uniqueTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-700">
          <thead className="text-xs uppercase font-semibold text-slate-500 bg-slate-50 border-b border-slate-200">
            <tr>
              <th scope="col" className="px-4 py-3">
                ID / Mensagem · Captura
              </th>
              <th scope="col" className="px-4 py-3">
                Grupo
              </th>
              <th scope="col" className="px-4 py-3">
                Remetente
              </th>
              <th scope="col" className="px-4 py-3">
                Arquivo Preservado / Sugestão Aeronáutica
              </th>
              <th scope="col" className="px-4 py-3">
                Tipo
              </th>
              <th scope="col" className="px-4 py-3">
                Tamanho
              </th>
              <th scope="col" className="px-4 py-3">
                Status
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Ações
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                  <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                  <p className="font-medium text-slate-700">Nenhum documento encontrado</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Envie um anexo no grupo WhatsApp autorizado ou use o botão 'Simular Envio WhatsApp' acima.
                  </p>
                </td>
              </tr>
            ) : (
              filtered.map((doc) => (
                <tr
                  key={doc.id}
                  className="hover:bg-slate-50/80 transition-colors cursor-pointer group"
                  onClick={() => onSelectDocument(doc)}
                >
                  {/* ID / Time */}
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="font-mono text-xs font-bold text-slate-900 group-hover:text-emerald-700">
                      {doc.id}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
                      <div>
                        <span className="font-semibold text-slate-500">Mensagem:</span>{' '}
                        <span className="font-semibold text-slate-700">{formatDate(doc.receivedAt)} {formatTime(doc.receivedAt)}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-500">Captura:</span>{' '}
                        <span>{doc.capturedAt ? `${formatDate(doc.capturedAt)} ${formatTime(doc.capturedAt)}` : '—'}</span>
                      </div>
                    </div>
                  </td>

                  {/* Group */}
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span className="font-semibold text-xs text-slate-800 bg-slate-100 px-2 py-1 rounded">
                      {doc.groupName}
                    </span>
                  </td>

                  {/* Sender */}
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="text-xs font-medium text-slate-800">{doc.senderName}</div>
                    <div className="text-[10px] text-slate-400 truncate max-w-[140px]">{doc.senderId}</div>
                  </td>

                  {/* File Name & Document Classification */}
                  <td className="px-4 py-3.5">
                    {doc.suggestedFileName && doc.suggestedFileName !== doc.originalFileName ? (
                      <div className="flex flex-col gap-0.5 max-w-[320px]">
                        <div className="text-xs font-bold text-emerald-950 flex items-center gap-1.5 truncate" title={`Nome Sugerido pela Análise: ${doc.suggestedFileName}`}>
                          <span className={`p-0.5 rounded shrink-0 ${doc.aviationData?.analysisMode === 'VISUAL_MULTIMODAL' ? 'bg-purple-100 text-purple-800' : 'bg-emerald-100 text-emerald-800'}`}>
                            {doc.aviationData?.analysisMode === 'VISUAL_MULTIMODAL' ? (
                              <Camera className="w-3 h-3" />
                            ) : (
                              <Plane className="w-3 h-3" />
                            )}
                          </span>
                          <span className="truncate font-semibold">{doc.suggestedFileName}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate" title={`Arquivo Original Preservado: ${doc.originalFileName}`}>
                          <span className="text-slate-400">Orig:</span> {doc.originalFileName}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5 max-w-[280px] truncate" title={doc.originalFileName}>
                        <span className="truncate">{doc.originalFileName}</span>
                        {doc.pageCount && (
                          <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded font-medium shrink-0">
                            {doc.pageCount} págs
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      {doc.aviationData?.aircraftRegistration && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-mono font-bold bg-sky-100 text-sky-800 border border-sky-200">
                          ✈️ {doc.aviationData.aircraftRegistration}
                        </span>
                      )}
                      {doc.aviationData?.recordId && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-amber-100 text-amber-800 border border-amber-200">
                          #{doc.aviationData.recordId}
                        </span>
                      )}
                      {doc.aviationData?.partNumber && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-mono font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                          P/N: {doc.aviationData.partNumber}
                        </span>
                      )}
                      {doc.aviationData?.systemOrComponent && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-medium bg-slate-100 text-slate-700">
                          {doc.aviationData.systemOrComponent}
                        </span>
                      )}
                      {doc.aviationData?.apparentDiscrepancy && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-medium bg-rose-100 text-rose-800 border border-rose-200 truncate max-w-[140px]" title={doc.aviationData.apparentDiscrepancy}>
                          ⚠️ {doc.aviationData.apparentDiscrepancy}
                        </span>
                      )}
                      {doc.aviationData?.analysisMode === 'VISUAL_MULTIMODAL' && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-purple-100 text-purple-700 border border-purple-200">
                          Foto IA
                        </span>
                      )}
                      {doc.analysisStatus === 'PROCESSING' && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 animate-pulse font-medium">
                          Analisando...
                        </span>
                      )}
                      <span className="text-[9px] font-mono text-slate-400 truncate max-w-[120px]" title={doc.sha256}>
                        SHA: {doc.sha256 ? `${doc.sha256.substring(0, 8)}...` : 'N/A'}
                      </span>
                      {doc.sameContentOtherGroup && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-amber-100 text-amber-800 border border-amber-200" title="Mesmo conteúdo (SHA-256) arquivado também em outro grupo; não é duplicado da mesma mensagem">
                          mesmo conteúdo em outro grupo
                        </span>
                      )}
                      {doc.archivedInDrive && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-sky-100 text-sky-700 border border-sky-200" title={doc.remotePath || 'Arquivado no Google Drive'}>
                          Drive
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Type */}
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    {getExtensionBadge(doc.extension)}
                  </td>

                  {/* Size */}
                  <td className="px-4 py-3.5 whitespace-nowrap text-xs font-medium text-slate-600">
                    {formatFileSize(doc.sizeBytes)}
                  </td>

                  {/* Status */}
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    {getStatusBadge(doc.status)}
                    {doc.duplicateOf && (
                      <div className="text-[10px] text-amber-700 font-medium mt-0.5">
                        Orig: {doc.duplicateOf}
                      </div>
                    )}
                  </td>

                  {/* Actions */}
                  <td className="px-4 py-3.5 whitespace-nowrap text-right text-xs" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => onSelectDocument(doc)}
                        className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-slate-100 rounded-md transition-colors"
                        title="Ver Metadados e Visualizar"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {doc.status !== 'ERRO' && (
                        <a
                          href={doc.driveUrl || `/api/documents/${doc.id}/file`}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={doc.driveUrl ? undefined : doc.originalFileName}
                          className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-slate-100 rounded-md transition-colors"
                          title={doc.archivedInDrive ? 'Abrir arquivo arquivado no Google Drive' : 'Baixar Arquivo Original Intacto (Abre em nova aba para contornar restrições de iframe)'}
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {onPageChange && pageCount > 1 && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/50 flex items-center justify-between text-xs text-slate-600">
          <span>
            Página {page + 1} de {pageCount} · {totalCount} documentos no total
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onPageChange(Math.max(0, page - 1))}
              disabled={page <= 0}
              className="px-3 py-1.5 font-semibold bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Anterior
            </button>
            <button
              onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
              disabled={page >= pageCount - 1}
              className="px-3 py-1.5 font-semibold bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Próxima
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
