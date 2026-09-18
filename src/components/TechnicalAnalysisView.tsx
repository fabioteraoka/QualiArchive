import React from 'react';
import { AlertCircle, CheckCircle2, XCircle, Info, ShieldAlert, Cpu, Network, Check, ExternalLink } from 'lucide-react';

export const TechnicalAnalysisView: React.FC = () => {
  return (
    <div className="space-y-6">
      {/* Executive Summary Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Análise Técnica Prévia: Conexão ao WhatsApp (Seção 4)
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Conforme exigência mandatória da especificação, realizamos o levantamento técnico comparativo entre a{' '}
              <strong>WhatsApp Business Cloud API (Meta Oficial)</strong> e os{' '}
              <strong>Gateways de Protocolo Web (Baileys / Evolution API)</strong> antes da implementação.
            </p>
          </div>
        </div>

        {/* Verdict Box */}
        <div className="mt-5 bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-950">
          <div className="flex items-center gap-2 font-bold text-rose-900 text-sm mb-1">
            <XCircle className="w-5 h-5 text-rose-600" />
            Conclusão Técnica: A WhatsApp Cloud API Oficial NÃO Atende ao Cenário de Grupos
          </div>
          <p className="leading-relaxed">
            A API Oficial da Meta (Cloud API) é <strong>estritamente orientada a conversas 1 para 1</strong> (B2C) e <strong>não permite</strong> que uma conta comercial participe de grupos de WhatsApp convencionais pré-existentes criados por usuários comuns. Além disso, exige a destruição do uso do chip no smartphone do colaborador.
          </p>
        </div>
      </div>

      {/* Comparison Grid */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs overflow-hidden">
        <h3 className="text-sm font-bold text-slate-900 mb-4">
          Matriz Comparativa dos 11 Critérios Técnicos Avaliados
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="text-[11px] uppercase font-bold text-slate-500 bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Critério da Seção 4</th>
                <th className="px-4 py-3 text-rose-800 bg-rose-50/50">WhatsApp Cloud API (Meta)</th>
                <th className="px-4 py-3 text-emerald-800 bg-emerald-50/50">Gateway Web (Baileys / Evolution API)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">1 & 2. Recursos de Grupos</td>
                <td className="px-4 py-3 text-rose-700 bg-rose-50/20">
                  ❌ Não suporta grupos operacionais comuns (`@g.us`). Restrito a 1:1.
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Total suporte a grupos existentes da IMPACTO.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">3 & 4. Recebimento de Mídias/Anexos</td>
                <td className="px-4 py-3 text-amber-700 bg-rose-50/20">
                  ⚠️ Via URL efêmera Graph API (requer Bearer token).
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Buffer binário instantâneo com hash imediato.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">5. Limitações de Grupos</td>
                <td className="px-4 py-3 text-rose-700 bg-rose-50/20">
                  ❌ Não permite escutar mensagens em grupos livres.
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Filtragem seletiva por Whitelist.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">6. Requisitos de Autenticação</td>
                <td className="px-4 py-3 text-slate-700 bg-rose-50/20">
                  Meta Business Manager, verificação de empresa (D-U-N-S), token permanente.
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Pareamento simples via QR Code ou Código de 8 dígitos.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">7. Limitações Comerciais</td>
                <td className="px-4 py-3 text-rose-700 bg-rose-50/20">
                  Cobrança por sessão de 24h e por categoria de mensagem da Meta.
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Sem cobrança por mensagem (custo fixo de servidor).
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">8. Estabilidade</td>
                <td className="px-4 py-3 text-slate-700 bg-rose-50/20">
                  Alta na infraestrutura da Meta (mas inadequada para grupos).
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Alta com reconexão automática e multi-device sockets.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">9. Uso de Conta Existente</td>
                <td className="px-4 py-3 text-rose-700 bg-rose-50/20">
                  ❌ Exige número limpo (invalida WhatsApp no celular).
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Permite manter o chip no celular como dispositivo secundário.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">10. Riscos de Bloqueio (Ban)</td>
                <td className="px-4 py-3 text-slate-700 bg-rose-50/20">
                  Zero se conforme políticas de B2C.
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-medium">
                  ✅ Quase nulo quando em modo "Ouvinte Passivo" (não dispara spam).
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-900">11. Alternativa Adotada</td>
                <td className="px-4 py-3 text-rose-700 bg-rose-50/20">
                  Incompatível com o escopo do QualiArchive.
                </td>
                <td className="px-4 py-3 text-emerald-700 bg-emerald-50/20 font-bold">
                  ✅ Adotada: Gateway Baileys/Evolution em modo Ouvinte Puro.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Recommendations for Gate */}
      <div className="bg-slate-900 text-slate-200 border border-slate-800 rounded-xl p-6 shadow-md">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2 mb-3">
          <Cpu className="w-4 h-4 text-emerald-400" />
          Recomendações e Diretrizes para a Fase 2
        </h3>
        <ul className="text-xs space-y-2.5 text-slate-300">
          <li className="flex items-start gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong>Manter o Agente em Modo Ouvinte Passivo:</strong> O número do bot deve apenas receber e preservar os documentos, sem interagir com mensagens não solicitadas.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong>Isolamento de Segurança por Whitelist:</strong> Manter a regra rígida de rejeição de grupos não autorizados para evitar ingestão indevida de dados estranhos.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong>Transição para Cloud Storage na Fase 2:</strong> A hierarquia de pastas implementada no POC (`/storage/YYYY/MM/DD/DOC-XXXXXX/`) facilita a sincronização com Google Cloud Storage ou AWS S3.
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
};
