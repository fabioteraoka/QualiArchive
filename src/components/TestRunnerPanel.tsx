import React, { useState, useEffect } from 'react';
import { Play, CheckCircle2, XCircle, Clock, RotateCcw, AlertTriangle, ShieldCheck, FileCheck, Layers } from 'lucide-react';
import { MandatoryTestCase } from '../types';

interface TestRunnerPanelProps {
  onTestsComplete: () => void;
}

export const TestRunnerPanel: React.FC<TestRunnerPanelProps> = ({ onTestsComplete }) => {
  const [tests, setTests] = useState<MandatoryTestCase[]>([]);
  const [runningAll, setRunningAll] = useState(false);
  const [runningTestId, setRunningTestId] = useState<number | null>(null);

  const parseJsonSafely = async (res: Response) => {
    try {
      if (!res.ok) return null;
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) return null;
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const fetchTests = async () => {
    try {
      const res = await fetch('/api/tests');
      const data = await parseJsonSafely(res);
      if (data && Array.isArray(data)) {
        setTests(data);
      }
    } catch (err) {
      console.error('Failed to load tests:', err);
    }
  };

  useEffect(() => {
    fetchTests();
  }, []);

  const handleRunSingle = async (testId: number) => {
    setRunningTestId(testId);
    try {
      const res = await fetch(`/api/tests/${testId}/run`, { method: 'POST' });
      const updated = await parseJsonSafely(res);
      if (updated && updated.id) {
        setTests((prev) => prev.map((t) => (t.id === testId ? updated : t)));
        onTestsComplete();
      }
    } catch (err) {
      console.error('Test run failed:', err);
    } finally {
      setRunningTestId(null);
    }
  };

  const handleRunAll = async () => {
    setRunningAll(true);
    try {
      const res = await fetch('/api/tests/run-all', { method: 'POST' });
      const results = await parseJsonSafely(res);
      if (results && Array.isArray(results)) {
        setTests(results);
        onTestsComplete();
      }
    } catch (err) {
      console.error('Run all failed:', err);
    } finally {
      setRunningAll(false);
    }
  };

  const passedCount = tests.filter((t) => t.status === 'PASSED').length;
  const isGateApproved = passedCount === 12;

  return (
    <div className="space-y-4">
      {/* Top Banner with Gate Approval Status */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1 rounded bg-emerald-100 text-emerald-700">
                <FileCheck className="w-5 h-5" />
              </span>
              <h2 className="text-base font-bold text-slate-900">
                Laboratório de Testes Obrigatórios (Seção 25)
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Este painel executa rigorosamente a suíte dos <strong>12 testes mandatórios</strong> para validação do{' '}
              <strong>GATE de Aprovação</strong> do QualiArchive. Cada teste envia um payload de teste real, verifica integridade, hashing SHA-256 e gravação no storage.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={handleRunAll}
              disabled={runningAll || runningTestId !== null}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg shadow-sm transition-all cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>{runningAll ? 'Executando Suíte Completa...' : 'Executar Todos os 12 Testes'}</span>
            </button>
          </div>
        </div>

        {/* Progress bar */}
        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-700">Progresso do Gate:</span>
            <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
              {passedCount} de 12 Aprovados ({Math.round((passedCount / 12) * 100)}%)
            </span>
          </div>

          {isGateApproved && (
            <div className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-100/80 px-2.5 py-1 rounded-md border border-emerald-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              GATE DE CAPTURA 100% APROVADO COM EVIDÊNCIAS
            </div>
          )}
        </div>
      </div>

      {/* Test Matrix Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {tests.map((test) => {
          const isRunning = runningTestId === test.id || runningAll;
          const isPassed = test.status === 'PASSED';
          const isFailed = test.status === 'FAILED';

          return (
            <div
              key={test.id}
              className={`bg-white border rounded-xl p-4 shadow-xs transition-all ${
                isPassed
                  ? 'border-emerald-200 bg-emerald-50/20'
                  : isFailed
                  ? 'border-rose-200 bg-rose-50/20'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                      #{String(test.id).padStart(2, '0')}
                    </span>
                    <h3 className="text-xs font-bold text-slate-900">{test.name}</h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{test.description}</p>
                </div>

                <button
                  onClick={() => handleRunSingle(test.id)}
                  disabled={isRunning}
                  className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:text-emerald-700 bg-slate-100 hover:bg-slate-200 rounded border border-slate-300 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {isRunning && runningTestId === test.id ? 'Testando...' : 'Executar'}
                </button>
              </div>

              <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] space-y-1">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Arquivo de Amostra:</span>
                  <span className="font-mono font-medium text-slate-800">{test.fileSample}</span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Grupo Alvo:</span>
                  <span className="font-medium text-slate-800">{test.targetGroup}</span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Resultado Esperado:</span>
                  <span className="font-medium text-slate-700 text-right">{test.expectedResult}</span>
                </div>
              </div>

              {/* Status Outcome */}
              <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-start gap-2">
                {isPassed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : isFailed ? (
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                )}
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        isPassed ? 'text-emerald-700' : isFailed ? 'text-rose-700' : 'text-slate-500'
                      }`}
                    >
                      {test.status === 'PASSED'
                        ? 'APROVADO'
                        : test.status === 'FAILED'
                        ? 'FALHA'
                        : 'PENDENTE DE EXECUÇÃO'}
                    </span>
                    {test.executionTimestamp && (
                      <span className="text-[10px] text-slate-400">
                        {new Date(test.executionTimestamp).toLocaleTimeString('pt-BR')}
                      </span>
                    )}
                  </div>
                  {test.resultDetails && (
                    <p className="text-[11px] text-slate-700 mt-0.5 font-medium leading-relaxed bg-white/80 p-1.5 rounded border border-slate-200/80">
                      {test.resultDetails}
                    </p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
