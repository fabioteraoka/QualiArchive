import React, { useEffect, useState } from 'react';
import { Download, HardDriveUpload, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';

/**
 * Pacote QualiArchive -> Passagem de Serviço.
 * Textos dos mecânicos já normalizados, aguardando o PCP importar e
 * verificar na Passagem (sem conferência do Fabio). O pacote também é
 * salvo sozinho no Drive a cada texto novo; os botões aqui são o
 * caminho manual: baixar o JSON ou salvar no Drive agora.
 */
export function PassagemPackageCard() {
  const [status, setStatus] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch('/api/passagem/pacote/status');
      const data = await res.json().catch(() => ({}));
      setStatus(data);
      if (!res.ok) setError(data.message || data.error || 'Pacote indisponível.');
      else setError(null);
    } catch {
      setError('Não consegui consultar o pacote agora.');
    }
  };

  useEffect(() => { load(); }, []);

  const saveToDrive = async () => {
    setBusy(true); setMessage(null); setError(null);
    try {
      const res = await fetch('/api/passagem/pacote/salvar-drive', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || data.message || 'Falha ao salvar no Drive.');
      setMessage(data.alreadyExisted
        ? `Pacote já estava no Drive (${data.count} registro(s)), sem duplicar: ${data.driveFolder}`
        : `Pacote salvo no Drive: ${data.fileName} (${data.count} registro(s)) em ${data.driveFolder}. PCP importa e verifica na Passagem.`);
      load();
    } catch (err: any) {
      setError(err?.message || 'Falha ao salvar no Drive.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-base font-bold text-slate-800">Pacote para a Passagem de Serviço</h3>
          <p className="text-sm text-slate-500">
            Textos dos mecânicos normalizados (formato qualiarchive-passagem-v1), salvos sozinhos no Drive
            em <strong>QualiArchive/Passagem de Servico/pacotes</strong> a cada texto novo.
            O PCP importa o arquivo na Passagem e verifica lá — sem conferência sua.
          </p>
          {status?.mode === 'on' && (
            <p className="text-sm text-slate-700">
              Aguardando: <strong>{status.total}</strong> registro(s) — {status.pendenteEnvio} pronto(s), {status.revisao} em revisão.
            </p>
          )}
          {message && (
            <p className="text-sm text-emerald-700 flex items-center gap-1"><CheckCircle2 size={16} /> {message}</p>
          )}
          {error && (
            <p className="text-sm text-amber-700 flex items-center gap-1"><AlertTriangle size={16} /> {error}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button type="button" onClick={load} className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer">
            <RefreshCw size={16} /> Atualizar
          </button>
          <a href="/api/passagem/pacote/download" className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1">
            <Download size={16} /> Baixar pacote (.json)
          </a>
          <button type="button" onClick={saveToDrive} disabled={busy} className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 flex items-center gap-1 cursor-pointer">
            <HardDriveUpload size={16} /> {busy ? 'Salvando…' : 'Salvar pacote no Drive'}
          </button>
        </div>
      </div>
    </div>
  );
}
