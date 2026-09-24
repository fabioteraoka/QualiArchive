import React, { useState, useEffect } from 'react';
import {
  Archive,
  Download,
  ShieldCheck,
  FileCheck,
  FolderArchive,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Layers,
  Database,
  Calendar,
  Lock,
  ExternalLink,
  Info,
} from 'lucide-react';
import { ExportPackageRecord, FirebaseConnectionStatus } from '../types';

interface ExportsManagerProps {
  firebaseStatus?: FirebaseConnectionStatus;
  onRefreshDocs: () => void;
}

export const ExportsManager: React.FC<ExportsManagerProps> = ({
  firebaseStatus,
  onRefreshDocs,
}) => {
  const [exports, setExports] = useState<ExportPackageRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchExports = async () => {
    setLoading(true);
    try {
      // Tenta rota principal /api/exports ou /api/v1/exports com validação estrita de JSON
      let res = await fetch('/api/exports');
      const contentType = res.headers.get('content-type') || '';

      if (!res.ok || !contentType.includes('application/json')) {
        // Tenta rota versionada /api/v1/exports como fallback resiliente
        const fallbackRes = await fetch('/api/v1/exports');
        const fallbackContentType = fallbackRes.headers.get('content-type') || '';
        if (fallbackRes.ok && fallbackContentType.includes('application/json')) {
          res = fallbackRes;
        } else {
          // Servidor em aquecimento ou resposta HTML inesperada
          return;
        }
      }

      const json = await res.json();
      setExports(json.data || []);
    } catch (err) {
      console.warn('Falha temporária ao consultar pacotes de exportação:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExports();
  }, []);

  const handleGenerate = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/exports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: selectedYear, month: selectedMonth }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Servidor retornou resposta não-JSON. Tente novamente em instantes.');
      }
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: 'success',
          message: `Pacote ${data.export?.id} gerado com sucesso! Integridade SHA-256 e arquivos originais validados.`,
        });
        await fetchExports();
      } else {
        setFeedback({
          type: 'error',
          message: data.error || 'Falha ao gerar pacote de exportação.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err.message || 'Erro de comunicação.',
      });
    } finally {
      setGenerating(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (!bytes) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  return (
    <div className="space-y-6">
      {/* Header / Info Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-200 rounded">
                Preservação Digital ISO / SGQ
              </span>
              <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border ${
                firebaseStatus?.storageMode === 'FIREBASE'
                  ? 'bg-blue-100 text-blue-800 border-blue-200'
                  : 'bg-slate-100 text-slate-800 border-slate-200'
              }`}>
                {firebaseStatus?.storageMode === 'FIREBASE' ? 'Cloud Storage & Firestore' : 'Armazenamento Autônomo Local'}
              </span>
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Exportações Mensais e Pacotes de Custódia
            </h2>
            <p className="text-xs text-slate-500 max-w-3xl leading-relaxed">
              Gera pacotes mensais de preservação digital contendo a planilha analítica (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">documents.csv</code>), metadados estruturados (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">documents.json</code>), todos os arquivos brutos intactos (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">arquivos_originais/</code>), manifesto criptográfico (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">checksums.sha256</code>) e guia de auditoria (<code className="bg-slate-100 px-1 py-0.5 rounded text-slate-800">README.txt</code>).
            </p>
          </div>

          <button
            onClick={fetchExports}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Generation Control Card */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white border border-slate-700 rounded-xl p-6 shadow-md">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2 mb-3">
          <FolderArchive className="w-4 h-4 text-emerald-400" />
          Gerar Novo Pacote Mensal de Exportação (ZIP)
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-300 font-medium mb-1">Ano</label>
            <input
              type="number"
              value={selectedYear}
              onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 font-medium mb-1">Mês de Competência</label>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(parseInt(e.target.value, 10))}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              {[
                { m: 1, name: '01 - Janeiro' },
                { m: 2, name: '02 - Fevereiro' },
                { m: 3, name: '03 - Março' },
                { m: 4, name: '04 - Abril' },
                { m: 5, name: '05 - Maio' },
                { m: 6, name: '06 - Junho' },
                { m: 7, name: '07 - Julho' },
                { m: 8, name: '08 - Agosto' },
                { m: 9, name: '09 - Setembro' },
                { m: 10, name: '10 - Outubro' },
                { m: 11, name: '11 - Novembro' },
                { m: 12, name: '12 - Dezembro' },
              ].map((item) => (
                <option key={item.m} value={item.m}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-1 md:col-span-2">
            <button
              onClick={handleGenerate}
              disabled={generating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-all shadow-md cursor-pointer"
            >
              {generating ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Empacotando e Verificando Hashes...</span>
                </>
              ) : (
                <>
                  <Archive className="w-4 h-4" />
                  <span>Gerar Pacote Mensal ({selectedYear}/{String(selectedMonth).padStart(2, '0')})</span>
                </>
              )}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-4 p-3 rounded-lg text-xs flex items-start gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}
      </div>

      {/* Exports Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Histórico de Pacotes de Exportação</h3>
            <p className="text-xs text-slate-500">
              {exports.length} pacotes gerados com integridade forense
            </p>
          </div>
        </div>

        {exports.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-xs">
            <Archive className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="font-semibold text-slate-700">Nenhum pacote mensal gerado ainda.</p>
            <p className="text-slate-400 mt-1">
              Selecione o mês e clique no botão acima para criar o primeiro pacote ZIP de custódia.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">Identificador</th>
                  <th className="py-3 px-4">Competência</th>
                  <th className="py-3 px-4">Documentos</th>
                  <th className="py-3 px-4">Tamanho ZIP</th>
                  <th className="py-3 px-4">Hash SHA-256 do Pacote</th>
                  <th className="py-3 px-4">Validação</th>
                  <th className="py-3 px-4 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-medium text-slate-800">
                {exports.map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      {exp.id}
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 font-bold rounded bg-slate-100 text-slate-700 border border-slate-200">
                        {exp.periodFormatted}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-bold text-slate-900">{exp.totalDocuments}</span> docs
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {formatBytes(exp.zipSizeBytes)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[10px] text-slate-500 max-w-[150px] truncate" title={exp.checksumSha256}>
                      {exp.checksumSha256}
                    </td>
                    <td className="py-3 px-4">
                      {exp.validation.allMatch ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          100% Hashes OK
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                          <AlertTriangle className="w-3 h-3" />
                          {exp.validation.hashesMatched}/{exp.validation.documentsValidated} OK
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {exp.status === 'ERRO' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                          <AlertTriangle className="w-3 h-3" />
                          Falha na Validação
                        </span>
                      ) : (
                        <a
                          href={`/api/exports/${exp.id}/download`}
                          download={exp.zipFileName}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 transition-colors shadow-xs"
                        >
                          <Download className="w-3 h-3" />
                          <span>Baixar ZIP</span>
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rules of Safe Deletion Banner */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 flex items-start gap-3">
        <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h4 className="font-bold text-amber-950">
            Regra Rígida de Preservação e Exclusão Segura
          </h4>
          <p className="leading-relaxed">
            Antes de qualquer exclusão na base de dados, valide a exportação mensal, confira as quantidades e verifique se todos os hashes batem com o manifesto.
            A exclusão dos metadados no Firestore é estritamente independente da exclusão física de arquivos no Cloud Storage — apagar o registro no banco <strong>NUNCA</strong> apaga os arquivos originais automaticamente.
          </p>
        </div>
      </div>
    </div>
  );
};
