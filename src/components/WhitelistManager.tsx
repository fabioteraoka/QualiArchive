import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Plus,
  CheckCircle2,
  XCircle,
  Power,
  Trash2,
  Edit3,
  RefreshCw,
  AlertTriangle,
  Copy,
  Check,
  Info,
  Database,
  Sparkles,
  Users,
  Save,
} from 'lucide-react';
import { WhitelistGroup } from '../types';

interface WhitelistManagerProps {
  groups: WhitelistGroup[];
  onToggleStatus: (groupId: string) => void;
  onAddGroup: (name: string, description: string, jid?: string) => void;
  onDeleteGroup?: (groupId: string) => Promise<boolean>;
  onUpdateGroup?: (groupId: string, data: { name: string; description: string }) => Promise<boolean>;
  onRefreshName?: (jid: string) => Promise<string | null>;
}

export const WhitelistManager: React.FC<WhitelistManagerProps> = ({
  groups,
  onToggleStatus,
  onAddGroup,
  onDeleteGroup,
  onUpdateGroup,
  onRefreshName,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupJid, setNewGroupJid] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');

  // Modal State for Deletion (Parte 2)
  const [deletingGroup, setDeletingGroup] = useState<WhitelistGroup | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modal State for Editing (Parte 3)
  const [editingGroup, setEditingGroup] = useState<WhitelistGroup | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Refresh Name State (Parte 1)
  const [refreshingJid, setRefreshingJid] = useState<string | null>(null);
  const [copiedJid, setCopiedJid] = useState<string | null>(null);
  const [isAuthorizingAll, setIsAuthorizingAll] = useState(false);

  // Tab switch between registered whitelist groups and detected phone groups
  const [activeTab, setActiveTab] = useState<'whitelist' | 'detected'>('whitelist');
  const [detectedGroups, setDetectedGroups] = useState<any[]>([]);
  const [loadingDetected, setLoadingDetected] = useState(false);
  const [authorizingJid, setAuthorizingJid] = useState<string | null>(null);
  const [deauthorizingJid, setDeauthorizingJid] = useState<string | null>(null);

  const fetchDetectedGroups = async () => {
    try {
      setLoadingDetected(true);
      const res = await fetch('/api/baileys/detected-groups');
      if (res.ok) {
        const data = await res.json();
        setDetectedGroups(Array.isArray(data) ? data : []);
      }
    } catch (_) {
    } finally {
      setLoadingDetected(false);
    }
  };

  useEffect(() => {
    fetchDetectedGroups();
  }, []);

  const handleAuthorizeSingleDetected = async (g: any) => {
    try {
      setAuthorizingJid(g.jid);
      const res = await fetch('/api/baileys/authorize-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid: g.jid, name: g.name }),
      });
      const data = await res.json();
      if (res.ok) {
        showFeedback(`Grupo "${g.name || g.jid}" autorizado! O JID foi gravado permanentemente no SQLite.`);
        await fetchDetectedGroups();
        setTimeout(() => window.location.reload(), 1000);
      } else {
        showFeedback(data.error || 'Erro ao autorizar grupo.', 'error');
      }
    } catch {
      showFeedback('Erro na comunicação com o servidor.', 'error');
    } finally {
      setAuthorizingJid(null);
    }
  };

  const handleDeauthorizeSingleDetected = async (g: any) => {
    try {
      setDeauthorizingJid(g.jid);
      const res = await fetch('/api/baileys/deauthorize-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid: g.jid }),
      });
      const data = await res.json();
      if (res.ok) {
        showFeedback(`Grupo "${g.name || g.jid}" desautorizado.`);
        await fetchDetectedGroups();
        setTimeout(() => window.location.reload(), 1000);
      } else {
        showFeedback(data.error || 'Erro ao desautorizar grupo.', 'error');
      }
    } catch {
      showFeedback('Erro na comunicação com o servidor.', 'error');
    } finally {
      setDeauthorizingJid(null);
    }
  };

  const handleAuthorizeAllDetected = async () => {
    setIsAuthorizingAll(true);
    try {
      const res = await fetch('/api/baileys/authorize-all-groups', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        showFeedback(data.message || 'Todos os grupos detectados foram autorizados e gravados no banco local SQLite com sucesso.');
        setTimeout(() => window.location.reload(), 1200);
      } else {
        showFeedback(data.error || 'Falha ao autorizar grupos.', 'error');
      }
    } catch {
      showFeedback('Falha ao comunicar com o servidor.', 'error');
    } finally {
      setIsAuthorizingAll(false);
    }
  };

  const [isSyncingAll, setIsSyncingAll] = useState(false);

  const handleSyncAllGroups = async () => {
    setIsSyncingAll(true);
    try {
      const res = await fetch('/api/baileys/sync-all-authorized-groups', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        showFeedback(data.message || `Sincronização concluída em todos os ${data.groupsCount || 0} grupos autorizados!`);
      } else {
        showFeedback(data.error || 'Erro ao sincronizar grupos autorizados.', 'error');
      }
    } catch {
      showFeedback('Falha ao conectar com o servidor.', 'error');
    } finally {
      setIsSyncingAll(false);
    }
  };

  const [isCleaningTests, setIsCleaningTests] = useState(false);

  const handleCleanTestData = async () => {
    setIsCleaningTests(true);
    try {
      const res = await fetch('/api/maintenance/clean-test-data', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        showFeedback(data.message || 'Dados e grupos de teste removidos! Ambiente pronto para produção.');
        await fetchDetectedGroups();
        setTimeout(() => window.location.reload(), 1200);
      } else {
        showFeedback(data.error || 'Erro ao limpar dados de teste.', 'error');
      }
    } catch {
      showFeedback('Falha na comunicação com o servidor.', 'error');
    } finally {
      setIsCleaningTests(false);
    }
  };

  const showFeedback = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification(null);
    }, 4000);
  };

  const handleSubmitAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    onAddGroup(newGroupName.trim(), newGroupDesc.trim(), newGroupJid.trim() || undefined);
    setNewGroupName('');
    setNewGroupJid('');
    setNewGroupDesc('');
    setShowAddForm(false);
    showFeedback('Novo grupo adicionado à lista autorizada com sucesso.');
  };

  const handleOpenEdit = (group: WhitelistGroup) => {
    setEditingGroup(group);
    setEditName(group.name);
    setEditDesc(group.description || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGroup || !editName.trim()) return;
    setIsSavingEdit(true);

    if (onUpdateGroup) {
      const ok = await onUpdateGroup(editingGroup.id, {
        name: editName.trim(),
        description: editDesc.trim(),
      });
      if (ok) {
        showFeedback(`Grupo '${editName.trim()}' atualizado com sucesso.`);
        setEditingGroup(null);
      } else {
        showFeedback('Falha ao atualizar grupo.', 'error');
      }
    } else {
      // Fallback direct API call
      try {
        const res = await fetch(`/api/groups/${editingGroup.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: editName.trim(), description: editDesc.trim() }),
        });
        if (res.ok) {
          showFeedback(`Grupo '${editName.trim()}' atualizado com sucesso.`);
          setEditingGroup(null);
          window.location.reload();
        }
      } catch (err) {
        showFeedback('Erro ao salvar alterações.', 'error');
      }
    }
    setIsSavingEdit(false);
  };

  const handleSyncRealNameInEdit = async () => {
    if (!editingGroup) return;
    setRefreshingJid(editingGroup.jid);
    try {
      if (onRefreshName) {
        const newName = await onRefreshName(editingGroup.jid);
        if (newName) {
          setEditName(newName);
          showFeedback(`Nome real sincronizado: "${newName}"`);
        } else {
          showFeedback('Não foi possível obter o nome do WhatsApp. Verifique a conexão do Baileys.', 'error');
        }
      } else {
        const res = await fetch(`/api/groups/${encodeURIComponent(editingGroup.jid)}/refresh-name`, {
          method: 'POST',
        });
        const data = await res.json();
        if (data.success && data.name) {
          setEditName(data.name);
          showFeedback(`Nome real sincronizado: "${data.name}"`);
        } else {
          showFeedback(data.message || 'Nome indisponível no momento.', 'error');
        }
      }
    } catch {
      showFeedback('Erro ao conectar ao WhatsApp.', 'error');
    } finally {
      setRefreshingJid(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingGroup) return;
    setIsDeleting(true);

    try {
      if (onDeleteGroup) {
        const success = await onDeleteGroup(deletingGroup.id);
        if (success) {
          showFeedback('Grupo excluído da whitelist. Documentos anteriores permanecem intactos.');
          setDeletingGroup(null);
        } else {
          showFeedback('Falha ao excluir grupo da lista autorizada.', 'error');
        }
      } else {
        const res = await fetch(`/api/groups/${deletingGroup.id}`, {
          method: 'DELETE',
        });
        if (res.ok) {
          showFeedback('Grupo excluído da whitelist. Documentos anteriores permanecem intactos.');
          setDeletingGroup(null);
          window.location.reload();
        } else {
          showFeedback('Falha ao excluir grupo.', 'error');
        }
      }
    } catch (err) {
      showFeedback('Erro na exclusão do grupo.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRefreshNameDirect = async (group: WhitelistGroup) => {
    setRefreshingJid(group.jid);
    try {
      if (onRefreshName) {
        const updatedName = await onRefreshName(group.jid);
        if (updatedName) {
          showFeedback(`Nome do grupo atualizado: "${updatedName}"`);
        } else {
          showFeedback('Nome indisponível. Certifique-se de que o WhatsApp está conectado.', 'error');
        }
      } else {
        const res = await fetch(`/api/groups/${encodeURIComponent(group.jid)}/refresh-name`, {
          method: 'POST',
        });
        const data = await res.json();
        if (data.success && data.name) {
          showFeedback(`Nome atualizado para: "${data.name}"`);
          window.location.reload();
        } else {
          showFeedback(data.message || 'Nome indisponível.', 'error');
        }
      }
    } catch {
      showFeedback('Falha ao sincronizar com o WhatsApp.', 'error');
    } finally {
      setRefreshingJid(null);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedJid(text);
    setTimeout(() => setCopiedJid(null), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Toast Notification */}
      {notification && (
        <div
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between shadow-md transition-all ${
            notification.type === 'success'
              ? 'bg-emerald-600 text-white'
              : 'bg-rose-600 text-white'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
            <span>{notification.message}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-white/80 hover:text-white text-xs cursor-pointer ml-4"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header card with rules */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <h2 className="text-base font-bold text-slate-900">Lista Branca de Grupos (Whitelist)</h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              O QualiArchive opera com filtro estrito de autorização. Somente arquivos enviados em grupos{' '}
              <strong className="text-slate-800">ATIVOS</strong> na Whitelist são baixados e custodiados.
              A exclusão de um grupo impede novas capturas sem jamais apagar arquivos já arquivados.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              onClick={handleSyncAllGroups}
              disabled={isSyncingAll}
              title="Buscar e sincronizar mídias e histórico de todos os grupos autorizados"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingAll ? 'animate-spin' : ''}`} />
              <span>{isSyncingAll ? 'Buscando Mídias...' : 'Buscar Mídias dos Grupos Autorizados'}</span>
            </button>

            <button
              onClick={handleAuthorizeAllDetected}
              disabled={isAuthorizingAll}
              title="Autorizar todos os grupos detectados no WhatsApp e gravá-los no banco local SQLite"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 ${isAuthorizingAll ? 'animate-spin' : ''}`} />
              <span>{isAuthorizingAll ? 'Gravando no SQLite...' : 'Autorizar Todos Detectados'}</span>
            </button>

            <button
              onClick={handleCleanTestData}
              disabled={isCleaningTests}
              title="Remover grupos e arquivos de teste para entrada limpa em produção"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <Trash2 className={`w-3.5 h-3.5 ${isCleaningTests ? 'animate-spin' : ''}`} />
              <span>{isCleaningTests ? 'Limpando...' : 'Limpar Testes (Produção)'}</span>
            </button>

            <button
              onClick={() => setShowAddForm(!showAddForm)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {showAddForm ? 'Cancelar' : 'Cadastrar Grupo Manual'}
            </button>
          </div>
        </div>

        {/* Database info banner */}
        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <Database className="w-3.5 h-3.5 text-purple-600" />
            <span>Armazenamento local persistente: <strong className="text-slate-700">SQLite (data/qualiarchive.db)</strong></span>
          </div>
          <span className="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-medium">
            JID único preservado mesmo conectando outro aparelho celular
          </span>
        </div>

        {/* Add Group Form */}
        {showAddForm && (
          <form onSubmit={handleSubmitAdd} className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Cadastrar Novo Grupo na Lista Branca
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nome do Grupo *
                </label>
                <input
                  type="text"
                  placeholder="Ex: OBRA - REFORMA LESTE"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  required
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  JID do Grupo no WhatsApp (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex: 120363024829384729@g.us"
                  value={newGroupJid}
                  onChange={(e) => setNewGroupJid(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900 font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Finalidade / Observação
                </label>
                <input
                  type="text"
                  placeholder="Ex: Grupo de fiscalização e ensaios técnicos"
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-800 bg-white border border-slate-300 rounded-lg"
              >
                Descartar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-xs"
              >
                Autorizar Grupo
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Tab Switcher: Whitelist vs WhatsApp Detectados */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('whitelist')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'whitelist'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Grupos na Whitelist Local ({groups.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('detected');
              fetchDetectedGroups();
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'detected'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <Users className="w-4 h-4 text-purple-200" />
            <span>Grupos do WhatsApp Conectado ({detectedGroups.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={fetchDetectedGroups}
          disabled={loadingDetected}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-white border border-slate-200 rounded-lg cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingDetected ? 'animate-spin' : ''}`} />
          <span>Atualizar do WhatsApp</span>
        </button>
      </div>

      {/* RENDER DETECTED WHATSAPP GROUPS VIEW */}
      {activeTab === 'detected' && (
        <div className="space-y-4">
          <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 flex items-start gap-3">
            <div className="p-1.5 bg-purple-100 text-purple-800 rounded-lg shrink-0 mt-0.5">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="text-xs text-purple-950 space-y-1">
              <p className="font-bold">
                Controle Estrito de Grupos do WhatsApp Conectado
              </p>
              <p className="text-purple-800 leading-relaxed">
                Ao conectar o seu celular, nenhum grupo é monitorado automaticamente. Selecione abaixo apenas os grupos autorizados. Quando você clica em <strong>"Autorizar Somente Este"</strong>, o JID real do WhatsApp é gravado permanentemente no banco local SQLite, garantindo que mesmo após deslogar e logar novamente no aplicativo, o grupo continue salvo e monitorado.
              </p>
            </div>
          </div>

          {detectedGroups.length > 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200 uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Grupo do WhatsApp</th>
                      <th className="py-3 px-4">JID WhatsApp Gravado</th>
                      <th className="py-3 px-4">Status de Monitoramento</th>
                      <th className="py-3 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detectedGroups.map((g) => {
                      const isAuth = g.isAuthorized || g.authorized;
                      const isAuthorizingThis = authorizingJid === g.jid;
                      const isDeauthorizingThis = deauthorizingJid === g.jid;

                      return (
                        <tr key={g.jid} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3.5 px-4">
                            <span className="font-bold text-slate-900 block text-xs">
                              {g.subject || g.name || 'Grupo WhatsApp'}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              Último remetente: {g.lastSenderName || 'Desconhecido'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 select-all">
                            <div className="flex items-center gap-1.5">
                              <span className="bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                {g.jid}
                              </span>
                              <button
                                onClick={() => copyToClipboard(g.jid)}
                                title="Copiar JID"
                                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                              >
                                {copiedJid === g.jid ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            {isAuth ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                                <CheckCircle2 className="w-3.5 h-3.5" /> ATIVO (Gravado no SQLite)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                                <AlertTriangle className="w-3.5 h-3.5" /> NÃO AUTORIZADO
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {isAuth ? (
                              <button
                                onClick={() => handleDeauthorizeSingleDetected(g)}
                                disabled={isDeauthorizingThis}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>{isDeauthorizingThis ? 'Pausando...' : 'Pausar Monitoramento'}</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => handleAuthorizeSingleDetected(g)}
                                disabled={isAuthorizingThis}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>{isAuthorizingThis ? 'Gravando JID...' : 'Autorizar Somente Este'}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-slate-500 text-xs space-y-2">
              <Users className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-semibold text-slate-700">Nenhum grupo detectado do WhatsApp no momento.</p>
              <p className="text-slate-400 max-w-md mx-auto">
                Conecte seu WhatsApp na aba "WhatsApp Baileys". Os grupos do seu celular aparecerão listados aqui automaticamente para você autorizar apenas os necessários.
              </p>
            </div>
          )}
        </div>
      )}

      {/* RENDER WHITELIST GROUPS GRID */}
      {activeTab === 'whitelist' && (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {groups.map((group) => {
          const isActive = group.status === 'ATIVO';
          const isRefreshingThis = refreshingJid === group.jid;
          return (
            <div
              key={group.id}
              className={`bg-white border rounded-xl p-4 shadow-xs transition-all relative flex flex-col justify-between ${
                isActive ? 'border-emerald-300 ring-1 ring-emerald-400/20' : 'border-slate-200 opacity-80'
              }`}
            >
              <div>
                {/* Status Ribbon and Top Actions */}
                <div className="flex items-center justify-between mb-3 gap-2">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                      isActive
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {isActive ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                    [{group.status}]
                  </span>

                  <div className="flex items-center gap-1">
                    {/* Toggle Power */}
                    <button
                      onClick={() => onToggleStatus(group.id)}
                      title={isActive ? 'Pausar monitoramento deste grupo' : 'Reativar monitoramento'}
                      className={`p-1.5 rounded-lg border transition-colors cursor-pointer text-xs font-semibold flex items-center gap-1 ${
                        isActive
                          ? 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
                          : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border-emerald-200'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>

                    {/* Edit Button (Parte 3) */}
                    <button
                      onClick={() => handleOpenEdit(group)}
                      title="Editar nome amigável e detalhes"
                      className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                    </button>

                    {/* Red Delete Button (Parte 2) */}
                    <button
                      onClick={() => setDeletingGroup(group)}
                      title="Excluir grupo da whitelist"
                      className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </button>
                  </div>
                </div>

                {/* Group Name & Real WhatsApp Sync */}
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 leading-snug break-words" title={group.name}>
                      {group.name}
                    </h3>

                    <button
                      onClick={() => handleRefreshNameDirect(group)}
                      disabled={isRefreshingThis}
                      title="Consultar nome oficial em tempo real no WhatsApp"
                      className="p-1 rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingThis ? 'animate-spin text-emerald-600' : ''}`} />
                    </button>
                  </div>

                  <p className="text-xs text-slate-500 min-h-[32px] line-clamp-2 leading-relaxed">
                    {group.description || 'Grupo cadastrado na whitelist do QualiArchive'}
                  </p>
                </div>
              </div>

              {/* Group JID and Captured Stats */}
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Arquivos Capturados:</span>
                  <span className="font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded">
                    {group.capturedCount}
                  </span>
                </div>

                <div className="flex items-center justify-between bg-slate-50 p-1.5 rounded border border-slate-200/80 text-[10px] text-slate-600 font-mono">
                  <span className="truncate max-w-[210px] select-all" title={group.jid}>
                    JID: {group.jid}
                  </span>
                  <button
                    onClick={() => copyToClipboard(group.jid)}
                    className="p-0.5 text-slate-400 hover:text-slate-700 transition-colors"
                    title="Copiar JID"
                  >
                    {copiedJid === group.jid ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {activeTab === 'whitelist' && groups.length === 0 && (
        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-slate-500 text-xs">
          Nenhum grupo cadastrado na Whitelist. Conecte o WhatsApp para detectar grupos automaticamente ou cadastre manualmente.
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL DE EXCLUSÃO REAL (PARTE 2)                                          */}
      {/* ========================================================================= */}
      {deletingGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl space-y-4 animate-in fade-in zoom-in duration-150">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  Excluir Grupo da Whitelist?
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  <strong>“Excluir este grupo da lista autorizada? Os arquivos e documentos já capturados não serão apagados.”</strong>
                </p>
              </div>
            </div>

            {/* Target Group Details */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Nome:</span>
                <span className="font-bold text-slate-900">{deletingGroup.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">JID:</span>
                <span className="font-mono text-[11px] text-slate-700">{deletingGroup.jid}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Documentos custodiados:</span>
                <span className="font-bold text-emerald-700">{deletingGroup.capturedCount} arquivos</span>
              </div>
            </div>

            {/* Safety Guarantees Notice */}
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-[11px] text-emerald-900 space-y-1">
              <div className="font-bold flex items-center gap-1 text-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Garantias de Custódia e Integridade:
              </div>
              <ul className="list-disc list-inside space-y-0.5 text-emerald-800/90 pl-1">
                <li>Todos os arquivos brutos em <code className="font-mono text-[10px]">./storage/</code> permanecem intactos.</li>
                <li>Nenhum documento, log ou hash SHA-256 será excluído.</li>
                <li>Novas mensagens enviadas neste grupo serão rejeitadas na entrada.</li>
              </ul>
            </div>

            {/* Modal Actions */}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingGroup(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Excluindo...' : 'Excluir da Whitelist'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL DE EDIÇÃO (PARTE 3)                                                 */}
      {/* ========================================================================= */}
      {editingGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 shadow-xl space-y-4 animate-in fade-in zoom-in duration-150"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-900">Editar Grupo na Whitelist</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingGroup(null)}
                className="text-slate-400 hover:text-slate-600 text-xs"
              >
                ✕
              </button>
            </div>

            {/* Read-Only JID Field (Parte 3) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">
                  JID do Grupo (WhatsApp Identificador Único)
                </label>
                <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
                  Somente Leitura
                </span>
              </div>
              <input
                type="text"
                value={editingGroup.jid}
                disabled
                readOnly
                className="w-full px-3 py-2 text-xs font-mono bg-slate-100 border border-slate-300 rounded-lg text-slate-600 cursor-not-allowed select-all"
              />
              <p className="text-[10px] text-slate-400 mt-0.5">
                O JID é o identificador mestre imutável do grupo no protocolo WhatsApp.
              </p>
            </div>

            {/* Friendly Name with WhatsApp Refresh Button */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">
                  Nome Amigável / Descritivo *
                </label>
                <button
                  type="button"
                  onClick={handleSyncRealNameInEdit}
                  disabled={refreshingJid === editingGroup.jid}
                  className="text-[11px] text-emerald-700 hover:text-emerald-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  title="Buscar o nome exato registrado no WhatsApp agora"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingJid === editingGroup.jid ? 'animate-spin' : ''}`} />
                  <span>Atualizar Nome Real do WhatsApp</span>
                </button>
              </div>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900"
              />
            </div>

            {/* Description / Finality */}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Finalidade / Observação Operacional
              </label>
              <textarea
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                rows={3}
                placeholder="Ex: Grupo de ensaios de rompimento de concreto da obra"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900"
              />
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingGroup(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-800 bg-slate-100 rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSavingEdit || !editName.trim()}
                className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors cursor-pointer"
              >
                {isSavingEdit ? 'Salvando...' : 'Salvar Alterações'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
