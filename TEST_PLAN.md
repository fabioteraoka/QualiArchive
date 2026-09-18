# PLANO DE TESTES OBRIGATÓRIOS — QUALIARCHIVE POC

Conforme a **Seção 25** da especificação oficial, este plano estabelece os 12 testes mandatórios para validação do GATE de aprovação da captura de arquivos.

---

## MATRIZ DE TESTES

| # | Identificação | Arquivo / Condição | Grupo Destino | Resultado Esperado | Critério de Aceite |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **01** | Teste 1: PDF 1 Página | `OS_Manutencao_01.pdf` (1 pág.) | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | Arquivo preservado integralmente, hash SHA-256 gerado, metadados persistidos. |
| **02** | Teste 2: PDF 3 Páginas | `Livro_Bordo_3paginas.pdf` (3 págs.) | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO (Arquivo Único) | O PDF NÃO deve ser dividido nem fatiado. Deve ser preservado como arquivo único íntegro. |
| **03** | Teste 3: JPG Nítido | `IMG_9283_Nitido.jpg` | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | Foto de documento de alta qualidade gravada sem compressão ou filtros. |
| **04** | Teste 4: Foto Desfocada | `IMG_Desfocada_LivroBordo.jpg` | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | A baixa qualidade visual NÃO impede o armazenamento fiel. Princípio: Preservar sem Interpretar. |
| **05** | Teste 5: Foto Inclinada | `IMG_Inclinada_OS_4587.jpg` | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | Foto tirada em ângulo oblíquo salva sem distorção artificial de perspectiva. |
| **06** | Teste 6: Imagem PNG | `Diagrama_Manutencao.png` | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | Formato PNG capturado com integridade de transparência e metadados. |
| **07** | Teste 7: Documento DOCX | `Relatorio_Tecnico_Turbina.docx` | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | Arquivo binário Word salvo e recuperável para download. |
| **08** | Teste 8: Planilha XLSX | `Inspecao_Equipamentos.xlsx` | `IMPACTO - TESTE` (Autorizado) | Status: CAPTURADO | Planilha Excel salva e recuperável sem corrupção de células. |
| **09** | Teste 9: Duplicidade | `OS_Manutencao_01.pdf` (Reenvio) | `IMPACTO - TESTE` (Autorizado) | Status: DUPLICADO | Não apaga nem sobrescreve o anterior. Registra novo recebimento e detecta hash idêntico. |
| **10** | Teste 10: Grupo Não Autorizado | `Documento_Grupo_Externo.pdf` | `GRUPO NÃO AUTORIZADO` | Status: NÃO CAPTURADO | Arquivo descartado com log de aviso de segurança. Nenhum arquivo gravado no disco. |
| **11** | Teste 11: Rajada de Envios (Burst) | 3 arquivos enviados em paralelo | `IMPACTO - TESTE` (Autorizado) | Status: Todos CAPTURADOS | Todos capturados individualmente com IDs sequenciais únicos sem colisão concorrente. |
| **12** | Teste 12: Reinício do Agente | Reinicialização forçada do processo | `IMPACTO - TESTE` | Status: Sem Perda de Estado | Agente reinicia e mantém todos os documentos e históricos anteriores intactos. |
