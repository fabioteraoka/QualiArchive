import React, { useState } from 'react';
import { Terminal, RefreshCw, Trash2, Filter, ShieldCheck, CheckCircle2, AlertTriangle, AlertCircle, Info } from 'lucide-react';
import { CaptureLogEntry } from '../types';

interface CaptureLogsViewerProps {
  logs: CaptureLogEntry[];
  onRefresh: () => void;
}

export const CaptureLogsViewer: React.FC<CaptureLogsViewerProps> = ({
  logs,
  onRefresh,
}) => {
  const [filterLevel, setFilterLevel] = useState<string>('ALL');

  const filteredLogs = logs.filter((log) => {
    if (filterLevel === 'ALL') return true;
    return log.level === filterLevel;
  });

  const getLevelBadge = (level: string) => {
    switch (level) {
      case 'SUCCESS':
        return <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">SUCESSO</span>;
      case 'WARN':
        return <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">AVISO</span>;
      case 'ERROR':
        return <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-400 border border-rose-500/30">ERRO</span>;
      default:
        return <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-700 text-slate-300">INFO</span>;
    }
  };

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shadow-md text-slate-200">
      {/* Console Header */}
      <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-emerald-400" />
          <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider font-mono">
            Auditoria Operacional & Log de Captura (Seção 18)
          </h3>
          <span className="text-[10px] text-slate-400 font-mono">
            ({filteredLogs.length} eventos)
          </span>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={filterLevel}
            onChange={(e) => setFilterLevel(e.target.value)}
            aria-label="Filtrar por Nível de Log"
            className="text-[11px] bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-300 focus:outline-none"
          >
            <option value="ALL">Todos os Níveis</option>
            <option value="INFO">Apenas INFO</option>
            <option value="SUCCESS">Apenas SUCESSO</option>
            <option value="WARN">Apenas AVISOS</option>
            <option value="ERROR">Apenas ERROS</option>
          </select>

          <button
            onClick={onRefresh}
            className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
            title="Atualizar Logs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Log Feed */}
      <div className="p-4 font-mono text-xs max-h-[500px] overflow-y-auto space-y-2.5 divide-y divide-slate-900">
        {filteredLogs.length === 0 ? (
          <div className="text-center py-12 text-slate-500 font-sans">
            <p>Nenhum evento registrado até o momento.</p>
            <p className="text-xs text-slate-600 mt-1">Os passos de download, hashing e custódia aparecerão aqui.</p>
          </div>
        ) : (
          filteredLogs.map((log) => (
            <div key={log.id} className="pt-2 first:pt-0 flex items-start gap-3 text-[11px]">
              <span className="text-slate-500 shrink-0 select-none">
                {log.timeFormatted || new Date(log.timestamp).toLocaleTimeString('pt-BR')}
              </span>

              <div className="shrink-0">{getLevelBadge(log.level)}</div>

              <div className="flex-1 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-300 uppercase tracking-wider text-[10px] bg-slate-900 px-1.5 py-0.2 rounded border border-slate-800">
                    {log.step}
                  </span>
                  {log.documentId && (
                    <span className="text-emerald-400 font-bold text-[10px] bg-emerald-950/60 px-1.5 py-0.2 rounded border border-emerald-800/60">
                      {log.documentId}
                    </span>
                  )}
                  {log.groupName && (
                    <span className="text-slate-400 text-[10px]">
                      [{log.groupName}]
                    </span>
                  )}
                </div>
                <p className="text-slate-300 leading-relaxed break-words font-sans text-xs">
                  {log.message}
                </p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
