# BACKLOG FUTURO — ITENS PARA AS PRÓXIMAS FASES DO QUALIARCHIVE

Conforme estipulado na **Seção 27** da especificação:
> *"NÃO desenvolver funcionalidades adicionais apenas porque parecem interessantes. Se surgir uma ideia adicional, registrar em BACKLOG_FUTURO.md e continuar focado no POC."*

Os itens a seguir foram deliberadamente excluídos do escopo deste POC e ficam mapeados como requisitos candidatos para as Fases 2, 3 e 4 após a aprovação formal do GATE de captura:

---

## 1. INTELIGÊNCIA ARTIFICIAL E OCR (FASE 2)
- **OCR Multi-Motor**: Reconhecimento de texto em documentos digitalizados e fotografias (inclusive fotos inclinadas ou com baixa iluminação).
- **Extração de Entidades Operacionais**:
  - Reconhecimento automático de número de Ordem de Serviço (OS).
  - Reconhecimento de número de matrícula e identificação do técnico.
  - Identificação de páginas e carimbos de Livro de Bordo.
  - Data de execução do serviço versus data de envio no chat.
- **Classificação Documental Automática**: Categorização semântica por tipo documental (OS, Livro de Bordo, Relatório Fotográfico, ART, Comprovante de Inspeção).
- **Divisão Inteligente de PDFs**: Segmentação automática de PDFs consolidados contendo múltiplos documentos ou formulários distintos.

---

## 2. INTEGRAÇÃO COM QUALIGEST E SISTEMAS CORPORATIVOS (FASE 3)
- **Sincronização Bidirecional com QualiGest**: Anexação automática do documento capturado à respectiva OS ou registro de equipamento no QualiGest.
- **Abertura de RNC (Registro de Não Conformidade)**: Gatilho automático para abertura de RNC quando um Livro de Bordo relatar anomalia operacional.
- **Workflow de Aprovação e Custódia**: Fila de conferência humana para validação da classificação gerada pela IA antes do arquivamento definitivo.
- **Assinatura Digital e Carimbo do Tempo (ICP-Brasil)**: Certificação digital de integridade jurídica do documento capturado.

---

## 3. INFRAESTRUTURA EM NUVEM E ESCALABILIDADE (FASE 3)
- **Armazenamento em Objeto Cloud**: Migração da camada de storage local para Google Cloud Storage (GCS) ou AWS S3 com ciclo de vida (Life Cycle Policies) e versionamento.
- **Banco de Dados Gerenciado**: Migração do schema JSON/SQLite para Google Cloud SQL (PostgreSQL) ou Cloud Firestore com replicação multi-zona.
- **Cluster de Gateways WhatsApp**: Suporte a dezenas de números e instâncias simultâneas com balanceamento de carga e failover automático.

---

## 4. EXPERIÊNCIA DO USUÁRIO E RELATÓRIOS (FASE 4)
- **Respostas Automáticas no Grupo**: Confirmação visual no próprio grupo de WhatsApp (ex: *"Documento DOC-000001 arquivado com sucesso. Referência OS #4587"*).
- **Dashboard Executivo de Produtividade**: Métricas de volume de documentos por equipe, tempo de resposta e conformidade de preenchimento.
- **Controle de Acesso Baseado em Papéis (RBAC)**: Perfis de Operador, Fiscal de Qualidade, Engenharia e Administrador.
