-- 113_atendimento_origem_campanha.sql (12/12/2026) — ATENDIMENTO
-- AUTOMÁTICO, Fase 1 (desenho: goals/stk-crm/files/
-- atendimento-automatico-desenho.md; decisões do João de 12/12/2026).
--
-- O que muda: o worker de disparo passa a gravar, no sucesso de um
-- contato, os passos enviados como mensagens do atendimento daquele
-- telefone (find-or-create por telefone+sessão, como o webhook já faz
-- para a conversa orgânica). Para a conversa poder dizer DE ONDE cada
-- mensagem veio, atendimento_mensagens ganha duas colunas:
--
-- 1. origem — vocabulário (texto livre, mesmo estilo do ack_status da
--    migration 110, sem CHECK para não quebrar escritores antigos):
--      'webhook'  → conversa orgânica gravada pelo webhook do WAHA
--                   (PADRÃO — é o que nasce hoje e o que as linhas
--                   existentes representam);
--      'disparo'  → passo de campanha gravado pelo worker de disparo;
--      'manual'   → envio 1:1 digitado por uma pessoa (reservado);
--      'sistema'  → eventos gerados pelo próprio CRM (reservado).
-- 2. campaign_id — a campanha (bulk_campaigns) que gerou a mensagem,
--    quando origem='disparo'. É o selo clicável da conversa e a costura
--    do futuro painel de contexto ("disparos recebidos" sem gambiarra).
--    ON DELETE SET NULL: apagar uma campanha antiga não apaga a
--    conversa — a memória da relação fica, só perde o vínculo.
--
-- NADA muda em `atendimentos`: telefone/sessão/vendedor/cliente e o
-- trigger de última mensagem já cobrem o nascimento pelo worker.
-- NENHUM backfill (decisão 7 do João: só daqui para frente) — as linhas
-- antigas ficam com origem='webhook' pelo DEFAULT, que é a verdade
-- histórica delas (vieram do webhook).
--
-- Idempotente (IF NOT EXISTS): pode rodar de novo sem erro.
-- ORDEM DO ROLLOUT: esta migration roda ANTES de atualizar o worker na
-- máquina do João. Sem ela, o worker degrada sozinho: grava as
-- mensagens SEM origem/campaign_id (best-effort, como o
-- waha_message_id da migration 110) e a conversa nasce mesmo assim —
-- só o selo da campanha espera a migration.

ALTER TABLE atendimento_mensagens
  ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'webhook';

COMMENT ON COLUMN atendimento_mensagens.origem IS
  'De onde a mensagem nasceu: webhook (orgânica, padrão) | disparo (passo de campanha, worker) | manual | sistema';

ALTER TABLE atendimento_mensagens
  ADD COLUMN IF NOT EXISTS campaign_id uuid
  REFERENCES public.bulk_campaigns(id) ON DELETE SET NULL;

COMMENT ON COLUMN atendimento_mensagens.campaign_id IS
  'Campanha de disparo que gerou a mensagem (origem=disparo); liga a conversa ao Painel de Envios';

CREATE INDEX IF NOT EXISTS idx_atendimento_mensagens_campaign
  ON atendimento_mensagens (campaign_id)
  WHERE campaign_id IS NOT NULL;
