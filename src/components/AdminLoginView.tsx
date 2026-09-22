import React, { useState } from 'react';
import { ShieldCheck, Lock, LogIn, AlertCircle, Terminal, HelpCircle } from 'lucide-react';

interface AdminLoginViewProps {
  onLoginSuccess: () => void;
  authConfigured?: boolean;
}

export const AdminLoginView: React.FC<AdminLoginViewProps> = ({
  onLoginSuccess,
  authConfigured = true,
}) => {
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Por favor, digite a senha administrativa.');
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Falha na autenticação administrativa.');
      }

      onLoginSuccess();
    } catch (err: any) {
      setError(err.message || 'Erro ao tentar autenticar. Verifique a credencial.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md">
        {/* Header Branding */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 mb-4 shadow-lg shadow-emerald-950/50">
            <ShieldCheck className="w-9 h-9" />
          </div>
          <h1 className="text-2xl font-bold text-slate-100 tracking-tight">
            QUALIARCHIVE
          </h1>
          <p className="text-sm font-medium text-emerald-400 mt-0.5">
            Preservação de Evidências WhatsApp · SGQ Impacto
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Acesso Restrito ao Painel Administrativo
          </p>
        </div>

        {/* Login Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 sm:p-8 shadow-2xl backdrop-blur-sm">
          <div className="flex items-center gap-2.5 pb-4 mb-6 border-b border-slate-800">
            <Lock className="w-5 h-5 text-slate-400" />
            <h2 className="text-base font-semibold text-slate-200">
              Autenticação de Sessão
            </h2>
          </div>

          {!authConfigured && (
            <div className="mb-6 p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex gap-3 leading-relaxed">
              <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold mb-1">Aviso de Configuração:</p>
                A variável <code className="bg-slate-800 px-1 py-0.5 rounded text-amber-200 font-mono">ADMIN_PASSWORD</code> não foi detectada no ambiente do servidor. Defina-a nas configurações de ambiente do Render ou no arquivo <code className="bg-slate-800 px-1 py-0.5 rounded font-mono">.env</code>.
              </div>
            </div>
          )}

          {error && (
            <div className="mb-6 p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div className="leading-snug">{error}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2"
              >
                Senha Administrativa
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Digite a senha de administrador..."
                  autoFocus
                  disabled={loading}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 text-sm transition-colors"
                />
              </div>
              <p className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
                <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
                Sessão segura mantida via cookie HttpOnly assinado.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg font-semibold text-sm bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-lg shadow-emerald-900/40 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Autenticando...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Acessar Painel</span>
                </>
              )}
            </button>
          </form>

          {/* Security Notice */}
          <div className="mt-6 pt-5 border-t border-slate-800 text-center">
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-400 font-mono">
              <Terminal className="w-3.5 h-3.5 text-slate-500" />
              <span>SUPERFÍCIE PROTEGIDA POR SESSÃO</span>
            </div>
          </div>
        </div>

        {/* Footer info */}
        <p className="text-center text-xs text-slate-400 mt-6">
          QualiArchive POC · ISO 9001 / SGQ · Rastreabilidade Imutável
        </p>
      </div>
    </div>
  );
};
