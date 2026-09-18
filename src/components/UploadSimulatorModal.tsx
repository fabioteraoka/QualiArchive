import React, { useState, useRef } from 'react';
import { X, UploadCloud, FileCheck2, AlertCircle, Radio, Users, Check } from 'lucide-react';
import { WhitelistGroup } from '../types';

interface UploadSimulatorModalProps {
  groups: WhitelistGroup[];
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const UploadSimulatorModal: React.FC<UploadSimulatorModalProps> = ({
  groups,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(groups[0]?.id || 'grp_01');
  const [senderName, setSenderName] = useState('João Técnico - Equipe Campo');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ success: boolean; message: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      setFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setFeedback({ success: false, message: 'Selecione ou arraste um arquivo para envio.' });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);

    try {
      const selectedGroup = groups.find((g) => g.id === selectedGroupId) || {
        id: selectedGroupId,
        name: 'GRUPO NÃO AUTORIZADO - TESTE',
      };

      const formData = new FormData();
      formData.append('file', file);
      formData.append('groupId', selectedGroup.id);
      formData.append('groupName', selectedGroup.name);
      formData.append('senderId', '5511999991234@s.whatsapp.net');
      formData.append('senderName', senderName.trim());

      const res = await fetch('/api/documents/capture', {
        method: 'POST',
        body: formData,
      });

      let data: any = {};
      try {
        const text = await res.text();
        if (text && !text.trim().startsWith('<')) {
          data = JSON.parse(text);
        }
      } catch {
        data = {};
      }

      if (res.ok && data.success) {
        setFeedback({
          success: true,
          message: `Sucesso! Arquivo capturado e preservado com ID: ${data.document.id}. Status: ${data.document.status}`,
        });
        setFile(null);
        setTimeout(() => {
          onSuccess();
          onClose();
        }, 1500);
      } else {
        setFeedback({
          success: false,
          message: data.error || 'Falha ao processar arquivo no agente.',
        });
        onSuccess(); // refresh table/logs anyway to show rejection or error
      }
    } catch (err: unknown) {
      setFeedback({
        success: false,
        message: err instanceof Error ? err.message : 'Erro na requisição ao agente.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Radio className="w-5 h-5 text-emerald-400" />
            <div>
              <h3 className="font-bold text-sm text-slate-100">Simulador de Recebimento WhatsApp</h3>
              <p className="text-[11px] text-slate-400">
                Envie um arquivo real como se fosse recebido no grupo
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Target Group */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Grupo de WhatsApp de Origem *
            </label>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  [{g.status}] {g.name}
                </option>
              ))}
              <option value="unauthorized_group">
                [INVASOR / NÃO AUTORIZADO] Grupo Externo Teste
              </option>
            </select>
            <p className="text-[10px] text-slate-400 mt-1">
              Testa a proteção da Lista Branca (Seção 7).
            </p>
          </div>

          {/* Sender */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Remetente (Colaborador / Operador) *
            </label>
            <input
              type="text"
              value={senderName}
              onChange={(e) => setSenderName(e.target.value)}
              required
              placeholder="Ex: João Técnico - Manutenção"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>

          {/* Drag & Drop File Area */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Arquivo Anexo (PDF, JPG, PNG, DOCX, XLSX...) *
            </label>
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-6 text-center transition-all cursor-pointer ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/50'
                  : file
                  ? 'border-emerald-300 bg-emerald-50/20'
                  : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                onChange={handleFileChange}
                className="hidden"
              />

              {file ? (
                <div className="flex flex-col items-center">
                  <FileCheck2 className="w-8 h-8 text-emerald-600 mb-1" />
                  <p className="text-xs font-bold text-slate-900 truncate max-w-[280px]">
                    {file.name}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {(file.size / 1024).toFixed(1)} KB • {file.type || 'Tipo binário'}
                  </p>
                  <span className="mt-2 text-[10px] text-emerald-700 font-semibold bg-emerald-100 px-2 py-0.5 rounded">
                    Arquivo pronto para simulação
                  </span>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <UploadCloud className="w-8 h-8 text-slate-400 mb-1" />
                  <p className="text-xs font-semibold text-slate-700">
                    Arraste o arquivo ou clique para selecionar
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Fotos de Livro de Bordo, Ordens de Serviço, planilhas, PDFs
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Feedback message */}
          {feedback && (
            <div
              className={`p-3 rounded-lg text-xs flex items-start gap-2 ${
                feedback.success
                  ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                  : 'bg-rose-50 text-rose-900 border border-rose-200'
              }`}
            >
              {feedback.success ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <p>{feedback.message}</p>
            </div>
          )}

          {/* Footer buttons */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-800 bg-white border border-slate-300 rounded-lg transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !file}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg shadow-xs transition-colors cursor-pointer"
            >
              {isSubmitting ? 'Transmitindo...' : 'Disparar Simulação WhatsApp'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
