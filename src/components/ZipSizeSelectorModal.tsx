import React, { useState, useEffect } from 'react';
import { FolderArchive, Check, X, Sliders, Info, Zap, Loader2 } from 'lucide-react';

interface ZipSizeSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (newThresholdBytes: number, newGranularity: 'daily' | 'monthly') => void;
}

const PRESET_OPTIONS_MB = [5, 10, 25, 50, 100, 250, 500];

export const ZipSizeSelectorModal: React.FC<ZipSizeSelectorModalProps> = ({
  isOpen,
  onClose,
  onSaved,
}) => {
  const [currentThresholdMb, setCurrentThresholdMb] = useState<number>(50);
  const [granularity, setGranularity] = useState<'daily' | 'monthly'>('daily');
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
        const mb = Math.round((data.thresholdBytes || 52428800) / (1024 * 1024));
        setCurrentThresholdMb(mb);
        setCustomInputMb(String(mb));
        if (data.granularity === 'daily' || data.granularity === 'monthly') {
          setGranularity(data.granularity);
        }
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
    await saveConfig(mb, granularity);
  };

  const handleToggleGranularity = async (newGran: 'daily' | 'monthly') => {
    setGranularity(newGran);
    await saveConfig(currentThresholdMb, newGran);
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(customInputMb, 10);
    if (isNaN(parsed) || parsed < 1) {
      setFeedback('Informe um valor válido em MB (mínimo 1 MB).');
      return;
    }
    await saveConfig(parsed, granularity);
  };

  const saveConfig = async (mb: number, gran: 'daily' | 'monthly') => {
    try {
      setSaving(true);
      setFeedback(null);
      const bytes = mb * 1024 * 1024;
      const res = await fetch('/api/exports/auto-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thresholdBytes: bytes, granularity: gran }),
      });
      if (res.ok) {
        setCurrentThresholdMb(mb);
        setGranularity(gran);
        const granLabel = gran === 'daily' ? 'por dia (diário)' : 'por mês (mensal)';
        setFeedback(`Configurado com sucesso: ${mb} MB empacotado ${granLabel}!`);
        if (onSaved) onSaved(bytes, gran);
        setTimeout(() => {
          setFeedback(null);
        }, 3500);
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
                Tamanho e Modo dos Pacotes ZIP
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                Configure antes de conectar para empacotar por dia ou mês com o tamanho desejado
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
        <div className="p-6 space-y-5">
          {/* Frequency / Granularity Selection: Por Dia vs Por Mês */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
              1. Frequência de Empacotamento:
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleToggleGranularity('daily')}
                disabled={saving}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col gap-1 ${
                  granularity === 'daily'
                    ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-400/40'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold ${granularity === 'daily' ? 'text-emerald-950' : 'text-slate-800'}`}>
                    📅 Empacotar por Dia
                  </span>
                  {granularity === 'daily' && (
                    <span className="px-1.5 py-0.5 text-[10px] font-extrabold uppercase rounded bg-emerald-600 text-white">
                      Ativo
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Cria pacotes diários (<code className="font-mono text-[10px] bg-white px-1 py-0.5 rounded border border-slate-200">YYYY_MM_DD.zip</code>). Mais fácil de armazenar e organizar.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleToggleGranularity('monthly')}
                disabled={saving}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col gap-1 ${
                  granularity === 'monthly'
                    ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-400/40'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold ${granularity === 'monthly' ? 'text-emerald-950' : 'text-slate-800'}`}>
                    🗓️ Empacotar por Mês
                  </span>
                  {granularity === 'monthly' && (
                    <span className="px-1.5 py-0.5 text-[10px] font-extrabold uppercase rounded bg-emerald-600 text-white">
                      Ativo
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Cria pacotes mensais (<code className="font-mono text-[10px] bg-white px-1 py-0.5 rounded border border-slate-200">YYYY_MM.zip</code>). Consolida os lotes do mês inteiro.
                </p>
              </button>
            </div>
          </div>

          {/* Explanation Info Box */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-600 space-y-1.5">
            <div className="flex items-center gap-2 font-bold text-slate-800">
              <Info className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Como funciona a divisão por tamanho:</span>
            </div>
            <p>
              Ao atingir o tamanho escolhido em arquivos recebidos {granularity === 'daily' ? 'no mesmo dia' : 'no mês'}, o sistema fecha automaticamente um lote (ex: <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800 font-mono">Parte 1</code>, <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800 font-mono">Parte 2</code>) e já deixa pronto para baixar para o seu computador.
            </p>
          </div>

          {/* Quick Presets */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
              2. Escolha o tamanho de corte do arquivo ZIP:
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
                    className={`py-2.5 px-2 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-0.5 border cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-md scale-102 ring-2 ring-emerald-300'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50'
                    }`}
                  >
                    <span className="text-sm font-extrabold">{mb} MB</span>
                    <span className={`text-[10px] ${isSelected ? 'text-emerald-100' : 'text-slate-400'}`}>
                      {mb === 5 ? 'Leve (5MB)' : mb === 50 ? 'Recomendado' : mb >= 250 ? 'Grande' : 'Lote'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Size Input Form */}
          <form onSubmit={handleSaveCustom} className="pt-2 border-t border-slate-100">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Ou defina outro tamanho personalizado (em MegaBytes):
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
            Configuração ativa: <strong className="text-slate-900">{currentThresholdMb} MB</strong> ({granularity === 'daily' ? 'Diário' : 'Mensal'})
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
