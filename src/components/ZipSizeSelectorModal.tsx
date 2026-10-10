import React, { useState, useEffect } from 'react';
import { FolderArchive, Check, X, Sliders, Info, Zap, Loader2 } from 'lucide-react';

interface ZipSizeSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (newThresholdBytes: number) => void;
}

const PRESET_OPTIONS_MB = [5, 10, 25, 50, 100, 250, 500];

export const ZipSizeSelectorModal: React.FC<ZipSizeSelectorModalProps> = ({
  isOpen,
  onClose,
  onSaved,
}) => {
  const [currentThresholdMb, setCurrentThresholdMb] = useState<number>(50);
  const [customInputMb, setCustomInputMb] = useState<string>('50');
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const fetchCurrentConfig = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/exports/auto-status');
      if (res.ok) {
        const data = await res.json();
        const mb = Math.round((data.thresholdBytes || 5242880) / (1024 * 1024));
        setCurrentThresholdMb(mb);
        setCustomInputMb(String(mb));
      }
    } catch (err) {
      console.warn('Erro ao carregar configuração de tamanho do ZIP:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchCurrentConfig();
      setFeedback(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSelectPreset = async (mb: number) => {
    setCustomInputMb(String(mb));
    await saveThreshold(mb);
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(customInputMb, 10);
    if (isNaN(parsed) || parsed < 1) {
      setFeedback('Informe um valor válido em MB (mínimo 1 MB).');
      return;
    }
    await saveThreshold(parsed);
  };

  const saveThreshold = async (mb: number) => {
    try {
      setSaving(true);
      setFeedback(null);
      const bytes = mb * 1024 * 1024;
      const res = await fetch('/api/exports/auto-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thresholdBytes: bytes }),
      });
      if (res.ok) {
        setCurrentThresholdMb(mb);
        setFeedback(`Tamanho configurado para ${mb} MB com sucesso!`);
        if (onSaved) onSaved(bytes);
        setTimeout(() => {
          setFeedback(null);
        }, 3000);
      } else {
        setFeedback('Falha ao salvar configuração no servidor.');
      }
    } catch {
      setFeedback('Erro de conexão ao salvar configuração.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-5 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-center justify-between border-b border-slate-700">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/20 text-emerald-400 rounded-xl border border-emerald-500/30">
              <FolderArchive className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                Tamanho dos Pacotes ZIP de Exportação
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                Configure antes de conectar para agrupar arquivos maiores
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Explanation Info Box */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-800">
              <Info className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Como funciona a divisão por tamanho:</span>
            </div>
            <p>
              Ao atingir o tamanho escolhido em arquivos recebidos no mês, o sistema "fecha" um lote (ex: <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800 font-mono">Parte 1</code>, <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800 font-mono">Parte 2</code>) e já deixa pronto para você baixar direto para o seu computador.
            </p>
          </div>

          {/* Quick Presets */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2.5">
              Escolha uma opção de corte:
            </label>
            <div className="grid grid-cols-4 gap-2">
              {PRESET_OPTIONS_MB.map((mb) => {
                const isSelected = currentThresholdMb === mb;
                return (
                  <button
                    key={mb}
                    type="button"
                    onClick={() => handleSelectPreset(mb)}
                    disabled={saving}
                    className={`py-3 px-2 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 border cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-md scale-102 ring-2 ring-emerald-300'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50'
                    }`}
                  >
                    <span className="text-sm font-extrabold">{mb} MB</span>
                    <span className={`text-[10px] ${isSelected ? 'text-emerald-100' : 'text-slate-400'}`}>
                      {mb === 5 ? 'Leve' : mb === 50 ? 'Recomendado' : mb === 100 ? 'Grande' : 'Lote'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Size Input Form */}
          <form onSubmit={handleSaveCustom} className="pt-2 border-t border-slate-100">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Ou defina um tamanho personalizado (em MegaBytes):
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="number"
                  min="1"
                  max="5000"
                  value={customInputMb}
                  onChange={(e) => setCustomInputMb(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono pr-12"
                  placeholder="Ex: 50"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 pointer-events-none">
                  MB
                </span>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer flex items-center gap-1.5 shrink-0"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4 text-emerald-400" />
                )}
                <span>Salvar</span>
              </button>
            </div>
          </form>

          {/* Feedback message */}
          {feedback && (
            <div className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
              feedback.includes('sucesso')
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-amber-50 text-amber-800 border border-amber-200'
            }`}>
              <Zap className="w-4 h-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs text-slate-500">
            Tamanho atual ativo: <strong className="text-slate-900">{currentThresholdMb} MB</strong>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};
