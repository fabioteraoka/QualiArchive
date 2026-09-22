import React, { useState, useEffect, useCallback } from 'react';
import { Navbar } from './components/Navbar';
import { StatusSummaryCards } from './components/StatusSummaryCards';
import { DocumentsTable } from './components/DocumentsTable';
import { DocumentModal } from './components/DocumentModal';
import { WhitelistManager } from './components/WhitelistManager';
import { CaptureLogsViewer } from './components/CaptureLogsViewer';
import { DiagnosticView } from './components/DiagnosticView';
import { TestRunnerPanel } from './components/TestRunnerPanel';
import { UploadSimulatorModal } from './components/UploadSimulatorModal';
import { TechnicalAnalysisView } from './components/TechnicalAnalysisView';
import { BaileysLocalManager } from './components/BaileysLocalManager';
import { ExportsManager } from './components/ExportsManager';
import { AdminLoginView } from './components/AdminLoginView';
import { DocumentRecord, WhitelistGroup, CaptureLogEntry, AgentStatusInfo } from './types';
import { ShieldCheck, RefreshCw, FileText, ArrowRight } from 'lucide-react';

export default function App() {
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [status, setStatus] = useState<AgentStatusInfo | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [groups, setGroups] = useState<WhitelistGroup[]>([]);
  const [logs, setLogs] = useState<CaptureLogEntry[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<DocumentRecord | null>(null);
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [authConfigured, setAuthConfigured] = useState<boolean>(true);

  // Helper to parse JSON safely avoiding unexpected '<' HTML doctype errors
  const parseJsonSafely = async <T,>(res: Response, fallback: T): Promise<T> => {
    try {
      if (!res.ok) return fallback;
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) {
        return fallback;
      }
      return JSON.parse(text) as T;
    } catch {
      return fallback;
    }
  };

  // Check admin session status
  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = await res.json();
        setAuthenticated(Boolean(data.authenticated));
        if (data.authConfigured !== undefined) {
          setAuthConfigured(Boolean(data.authConfigured));
        }
        return Boolean(data.authenticated);
      }
      setAuthenticated(false);
      return false;
    } catch {
      setAuthenticated(false);
      return false;
    }
  }, []);

  // Fetch all core data
  const fetchData = useCallback(async () => {
    try {
      const [resStatus, resDocs, resGroups, resLogs] = await Promise.all([
        fetch('/api/status'),
        fetch('/api/documents'),
        fetch('/api/groups'),
        fetch('/api/logs?limit=100'),
      ]);

      if (resStatus.status === 401 || resDocs.status === 401) {
        setAuthenticated(false);
        return;
      }

      const [newStatus, newDocs, newGroups, newLogs] = await Promise.all([
        parseJsonSafely<AgentStatusInfo | null>(resStatus, null),
        parseJsonSafely<DocumentRecord[] | null>(resDocs, null),
        parseJsonSafely<WhitelistGroup[] | null>(resGroups, null),
        parseJsonSafely<CaptureLogEntry[] | null>(resLogs, null),
      ]);

      if (newStatus) setStatus(newStatus);
      if (newDocs) setDocuments(newDocs);
      if (newGroups) setGroups(newGroups);
      if (newLogs) setLogs(newLogs);
    } catch (err) {
      console.error('Failed to fetch data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth().then((isAuth) => {
      if (isAuth) {
        fetchData();
      }
    });

    const interval = setInterval(() => {
      if (authenticated) {
        fetchData();
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [checkAuth, fetchData, authenticated]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    setAuthenticated(false);
    setStatus(null);
    setDocuments([]);
    setGroups([]);
    setLogs([]);
  };

  // Handle group status toggle
  const handleToggleGroup = async (groupId: string) => {
    try {
      const res = await fetch(`/api/groups/${groupId}/toggle`, { method: 'POST' });
      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      console.error('Toggle group failed:', err);
    }
  };

  // Handle add group
  const handleAddGroup = async (name: string, description: string, jid?: string) => {
    try {
      const res = await fetch('/api/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description, jid }),
      });
      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      console.error('Add group failed:', err);
    }
  };

  // Handle delete group from whitelist (Parte 2)
  const handleDeleteGroup = async (groupId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/groups/${groupId}`, { method: 'DELETE' });
      if (res.ok) {
        await fetchData();
        return true;
      }
      return false;
    } catch (err) {
      console.error('Delete group failed:', err);
      return false;
    }
  };

  // Handle edit group (Parte 3)
  const handleUpdateGroup = async (
    groupId: string,
    data: { name: string; description: string }
  ): Promise<boolean> => {
    try {
      const res = await fetch(`/api/groups/${groupId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        await fetchData();
        return true;
      }
      return false;
    } catch (err) {
      console.error('Update group failed:', err);
      return false;
    }
  };

  // Handle refresh group real name from WhatsApp (Parte 1)
  const handleRefreshGroupName = async (jid: string): Promise<string | null> => {
    try {
      const res = await fetch(`/api/groups/${encodeURIComponent(jid)}/refresh-name`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success && data.name) {
        await fetchData();
        return data.name;
      }
      return null;
    } catch (err) {
      console.error('Refresh group name failed:', err);
      return null;
    }
  };

  // Handle agent restart (Teste 12)
  const handleRestartAgent = async () => {
    setRestarting(true);
    try {
      const res = await fetch('/api/agent/restart', { method: 'POST' });
      if (res.ok) {
        await fetchData();
      }
    } catch (err) {
      console.error('Restart failed:', err);
    } finally {
      setRestarting(false);
    }
  };

  if (authenticated === null) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-400 gap-3">
        <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-medium tracking-wide">Iniciando QualiArchive...</span>
      </div>
    );
  }

  if (authenticated === false) {
    return (
      <AdminLoginView
        authConfigured={authConfigured}
        onLoginSuccess={() => {
          setAuthenticated(true);
          fetchData();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 flex flex-col font-sans antialiased">
      {/* Navbar */}
      <Navbar
        status={status}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenSimulator={() => setIsSimulatorOpen(true)}
        onRestartAgent={handleRestartAgent}
        restarting={restarting}
        onLogout={handleLogout}
      />

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Aviso de Ambiente do Playground (Item 13) */}
        <div className="bg-amber-50 border border-amber-200/90 rounded-xl p-4 shadow-xs flex items-start gap-3">
          <span className="p-1 bg-amber-100 text-amber-800 rounded mt-0.5 shrink-0 font-bold text-xs">
            AVISO
          </span>
          <div className="text-xs text-amber-900 leading-relaxed">
            <p className="font-semibold text-amber-950">
              O Playground permite testar a aplicação, mas não mantém um endpoint público persistente para receber eventos externos do WhatsApp. A captura real exige publicar o backend em um ambiente externo.
            </p>
            <p className="text-[11px] text-amber-700 mt-1">
              O simulador integrado continua 100% funcional para testes de ingestão de arquivos, integridade SHA-256, detecção de duplicidades e regras de lista branca.
            </p>
          </div>
        </div>

        {/* TAB 1: OVERVIEW / PAINEL DE CAPTURA */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Status Summary */}
            <StatusSummaryCards
              status={status}
              onNavigateToDocs={() => setActiveTab('documents')}
              onNavigateToGroups={() => setActiveTab('groups')}
            />

            {/* Quick Banner for Gate Validation */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  Validação do Gate do POC
                </span>
                <h3 className="text-sm font-bold text-slate-900 mt-1">
                  12 Testes Obrigatórios da Seção 25 Prontos para Homologação
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Execute testes de PDFs multipáginas, imagens desfocadas/inclinadas, duplicidades e grupos não autorizados.
                </p>
              </div>

              <button
                onClick={() => setActiveTab('testLab')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <span>Acessar Laboratório de Testes</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Quick Banner for Local Baileys Connector */}
            <div className="bg-gradient-to-r from-emerald-900 to-slate-900 text-white rounded-xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-emerald-800/40">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded border border-emerald-500/30">
                    NOVO: Conector Local Baileys
                  </span>
                  <span className="text-xs text-emerald-200">100% Gratuito e sem Evolution API</span>
                </div>
                <h4 className="text-sm font-bold text-white">
                  Conecte seu WhatsApp com QR Code para testar grupos reais localmente
                </h4>
                <p className="text-xs text-slate-300">
                  Sem serviços de nuvem pagos. O Node.js escuta os grupos reais diretamente e filtra anexos pela Whitelist.
                </p>
              </div>

              <button
                onClick={() => setActiveTab('baileys')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-lg shadow transition-colors cursor-pointer shrink-0"
              >
                <span>Abrir Conector WhatsApp</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Split layout: Recent Documents & Live Capture Log */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-8">
                <DocumentsTable
                  documents={documents}
                  onSelectDocument={(doc) => setSelectedDoc(doc)}
                  onRefresh={fetchData}
                />
              </div>

              <div className="lg:col-span-4">
                <CaptureLogsViewer logs={logs} onRefresh={fetchData} />
              </div>
            </div>
          </div>
        )}

        {/* TAB: BAILEYS LOCAL CONNECTOR (Item 1 a 8) */}
        {activeTab === 'baileys' && (
          <BaileysLocalManager onGroupAuthorized={fetchData} />
        )}

        {/* TAB 2: ARQUIVOS CAPTURADOS */}
        {activeTab === 'documents' && (
          <div className="space-y-4">
            <DocumentsTable
              documents={documents}
              onSelectDocument={(doc) => setSelectedDoc(doc)}
              onRefresh={fetchData}
            />
          </div>
        )}

        {/* TAB: EXPORTAÇÕES MENSAIS */}
        {activeTab === 'exports' && (
          <ExportsManager
            firebaseStatus={status?.firebase}
            onRefreshDocs={fetchData}
          />
        )}

        {/* TAB 3: GRUPOS AUTORIZADOS */}
        {activeTab === 'groups' && (
          <WhitelistManager
            groups={groups}
            onToggleStatus={handleToggleGroup}
            onAddGroup={handleAddGroup}
            onDeleteGroup={handleDeleteGroup}
            onUpdateGroup={handleUpdateGroup}
            onRefreshName={handleRefreshGroupName}
          />
        )}

        {/* TAB 4: AUDITORIA E LOGS */}
        {activeTab === 'logs' && (
          <div className="space-y-4">
            <CaptureLogsViewer logs={logs} onRefresh={fetchData} />
          </div>
        )}

        {/* TAB 5: MODO DE DIAGNÓSTICO */}
        {activeTab === 'diagnostic' && <DiagnosticView />}

        {/* TAB 6: LABORATÓRIO DE TESTES */}
        {activeTab === 'testLab' && (
          <TestRunnerPanel onTestsComplete={fetchData} />
        )}

        {/* TAB 6: ANÁLISE TÉCNICA WHATSAPP */}
        {activeTab === 'techAnalysis' && <TechnicalAnalysisView />}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-4 text-slate-500 text-xs text-center mt-auto">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            QualiArchive POC • IMPACTO Manutenção e Operação • Princípio: Preservar sem Interpretar
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            Versão POC 1.0.0 • Storage Local & Hashing SHA-256
          </span>
        </div>
      </footer>

      {/* Modals */}
      <DocumentModal
        document={selectedDoc}
        onClose={() => setSelectedDoc(null)}
      />

      <UploadSimulatorModal
        groups={groups}
        isOpen={isSimulatorOpen}
        onClose={() => setIsSimulatorOpen(false)}
        onSuccess={fetchData}
      />
    </div>
  );
}
