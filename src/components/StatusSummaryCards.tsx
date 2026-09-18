import React from 'react';
import { Radio, Users, FileCheck2, CopyCheck, AlertTriangle, Clock, File } from 'lucide-react';
import { AgentStatusInfo } from '../types';

interface StatusSummaryCardsProps {
  status: AgentStatusInfo | null;
  onNavigateToDocs: () => void;
  onNavigateToGroups: () => void;
}

export const StatusSummaryCards: React.FC<StatusSummaryCardsProps> = ({
  status,
  onNavigateToDocs,
  onNavigateToGroups,
}) => {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
      {/* 1. WhatsApp Connection */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wider">Status WhatsApp</span>
          <Radio className="w-4 h-4 text-emerald-600" />
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
          <span className="text-base font-bold text-slate-900">CONECTADO</span>
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Gateway Webhook Ativo</p>
      </div>

      {/* 2. Monitored Groups */}
      <div
        onClick={onNavigateToGroups}
        className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs hover:border-slate-300 transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wider">Grupos Monitorados</span>
          <Users className="w-4 h-4 text-blue-600" />
        </div>
        <div className="text-2xl font-bold text-slate-900">
          {status ? status.monitoredGroupsCount : 1}
        </div>
        <p className="text-[11px] text-emerald-600 font-medium mt-1">Lista Branca Ativa</p>
      </div>

      {/* 3. Captured Files */}
      <div
        onClick={onNavigateToDocs}
        className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs hover:border-slate-300 transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wider">Arquivos Capturados</span>
          <FileCheck2 className="w-4 h-4 text-emerald-600" />
        </div>
        <div className="text-2xl font-bold text-emerald-600">
          {status ? status.totalCaptured : 0}
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Preservados no storage</p>
      </div>

      {/* 4. Duplicates Detected */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wider">Duplicidades</span>
          <CopyCheck className="w-4 h-4 text-amber-500" />
        </div>
        <div className="text-2xl font-bold text-amber-600">
          {status ? status.totalDuplicates : 0}
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Identificadas via SHA-256</p>
      </div>

      {/* 5. Last Received File */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wider">Último Arquivo</span>
          <File className="w-4 h-4 text-indigo-500" />
        </div>
        <div className="text-xs font-bold text-slate-900 truncate" title={status?.lastReceivedFile || 'Nenhum'}>
          {status?.lastReceivedFile || 'Nenhum'}
        </div>
        <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-1">
          <Clock className="w-3 h-3" />
          <span className="truncate">
            {status?.lastReceivedAt
              ? new Date(status.lastReceivedAt).toLocaleTimeString('pt-BR')
              : 'Aguardando'}
          </span>
        </div>
      </div>

      {/* 6. Errors */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wider">Erros Registrados</span>
          <AlertTriangle className={`w-4 h-4 ${status && status.totalErrors > 0 ? 'text-rose-600' : 'text-slate-400'}`} />
        </div>
        <div className={`text-2xl font-bold ${status && status.totalErrors > 0 ? 'text-rose-600' : 'text-slate-700'}`}>
          {status ? status.totalErrors : 0}
        </div>
        <p className="text-[11px] text-slate-500 mt-1">
          {status && status.totalErrors > 0 ? 'Requer inspeção' : 'Operação nominal'}
        </p>
      </div>
    </div>
  );
};
