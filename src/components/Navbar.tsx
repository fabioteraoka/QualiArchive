import React from 'react';
import { ShieldCheck, Radio, Server, HardDrive, FileText, CheckCircle2, FolderOpen, FolderArchive } from 'lucide-react';
import { AgentStatusInfo } from '../types';

interface NavbarProps {
  status: AgentStatusInfo | null;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenSimulator: () => void;
  onRestartAgent: () => void;
  restarting: boolean;
  onOpenStorageFolder?: () => void;
  onOpenZipSizeModal?: () => void;
  zipThresholdMb?: number;
  zipGranularity?: 'daily' | 'monthly';
}

export const Navbar: React.FC<NavbarProps> = ({
  status,
  activeTab,
  setActiveTab,
  onOpenSimulator,
  onRestartAgent,
  restarting,
  onOpenStorageFolder,
  onOpenZipSizeModal,
  zipThresholdMb,
  zipGranularity = 'daily',
}) => {
  return (
    <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-30 text-white shadow-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Brand & Project Identity */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center text-white shadow-lg shadow-emerald-900/30">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-lg tracking-tight text-slate-100">QUALIARCHIVE</span>
                <span className="px-2 py-0.5 text-xs font-semibold uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded">
                  POC CAPTURA
                </span>
                <span className="text-xs text-slate-400 font-medium hidden sm:inline-block">
                  IMPACTO
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Agente de Preservação & Monitoramento WhatsApp
              </p>
            </div>
          </div>

          {/* Status Badges */}
          <div className="hidden md:flex items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 border border-slate-700">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
              </span>
              <span className="text-slate-300 font-medium">WhatsApp:</span>
              <span className="font-bold text-emerald-400">CONECTADO</span>
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 border border-slate-700">
              <Server className="w-3.5 h-3.5 text-blue-400" />
              <span className="text-slate-300 font-medium">Agente:</span>
              <span className="font-bold text-blue-400">ATIVO</span>
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 border border-slate-700">
              <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-slate-300 font-medium">Storage:</span>
              <span className="font-mono font-bold text-emerald-400 uppercase">
                {status?.firebase?.storageMode || 'LOCAL'}
              </span>
            </div>

            <button
              onClick={onRestartAgent}
              disabled={restarting}
              title="Testar reinicialização sem perda (Teste 12)"
              className="px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {restarting ? 'Reiniciando...' : 'Reiniciar Agente'}
            </button>
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2">
            {onOpenZipSizeModal && (
              <button
                onClick={onOpenZipSizeModal}
                title="Configurar tamanho e modo dos pacotes de exportação ZIP (Diário ou Mensal, 5MB a 500MB)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white transition-colors cursor-pointer"
              >
                <FolderArchive className="w-3.5 h-3.5 text-emerald-400" />
                <span>ZIP: <strong className="text-emerald-400 font-mono">{zipThresholdMb || 50} MB</strong> <span className="text-[10px] text-slate-300">({zipGranularity === 'daily' ? 'Diário' : 'Mensal'})</span></span>
              </button>
            )}

            {onOpenStorageFolder && (
              <button
                onClick={onOpenStorageFolder}
                title="Acessar pasta dos arquivos no computador e configurar local de gravação"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-700 text-emerald-300 hover:text-white transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
                <span>Pasta de Arquivos</span>
              </button>
            )}

            <button
              onClick={onOpenSimulator}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-sm transition-all cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Simular Envio WhatsApp</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex space-x-1 border-t border-slate-800/80 pt-1 -mb-px overflow-x-auto text-sm">
          {[
            { id: 'overview', label: 'Painel de Captura' },
            { id: 'baileys', label: 'WhatsApp Real (Baileys Local)', badge: status?.baileys?.status === 'CONECTADO' ? 'CONECTADO' : (status?.baileys?.status === 'AGUARDANDO_SCAN' ? 'QR' : undefined) },
            { id: 'documents', label: 'Arquivos Capturados', badge: status?.totalCaptured },
            { id: 'exports', label: 'Exportações Mensais (ZIP)', badge: status?.firebase?.collections?.exportsCount },
            { id: 'groups', label: 'Grupos Autorizados', badge: status?.monitoredGroupsCount },
            { id: 'logs', label: 'Log de Captura' },
            { id: 'diagnostic', label: 'Diagnóstico & Firebase' },
            { id: 'testLab', label: 'Laboratório de Testes (1 a 12)' },
            { id: 'techAnalysis', label: 'Análise Técnica WhatsApp' },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 px-3 border-b-2 font-medium text-xs sm:text-sm whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? 'border-emerald-500 text-emerald-400 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                      isActive
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
