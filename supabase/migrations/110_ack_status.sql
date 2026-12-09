-- 110_ack_status.sql (09/12/2026) — ENTREGUES/LIDOS REAIS NO DISPARO, Fase 4
-- da reformulação (até aqui a tela de Disparo cravava Entregues/Lidos = 0
-- porque nada gravava o ack do WhatsApp nos logs de disparo).
--
-- Como o ack flui depois desta migration:
-- 1. O worker, ao enviar cada passo com sucesso, grava o id da mensagem
--    do WAHA em disparo_logs.waha_message_id (best-effort: sem esta
--    migration ele tenta, recebe erro e grava o log sem o id).
-- 2. O webhook (message.ack) recebe os acks do WAHA e atualiza
--    disparo_logs.ack_status de forma monotônica (nunca rebaixa), além do
--    update que já fazia em atendimento_mensagens.ack_status.
-- 3. Ao cruzar os limiares (server = entregue, read = lido, mesma
--    semântica de lib/waha-webhook.ts), o webhook incrementa os
--    contadores entregues/lidos de bulk_campaigns — é deles que a tela
--    lê as estatísticas, sem consulta extra aos logs.
--
-- ack_status é TEXT com o ackName do WAHA em minúsculas
-- (error | pending | server | device | read | played) — a MESMA
-- semântica que atendimento_mensagens.ack_status já usava no webhook e
-- que lib/waha-webhook.ts mapeia para o checkmark do chat.
--
-- Idempotente (IF NOT EXISTS): pode rodar de novo sem erro.
-- ORDEM DO ROLLOUT: esta migration roda ANTES de publicar o CRM (a
-- lista de disparos passa a selecionar entregues/lidos) e antes de
-- atualizar o worker na máquina do João.

ALTER TABLE atendimento_mensagens
  ADD COLUMN IF NOT EXISTS ack_status text;

COMMENT ON COLUMN atendimento_mensagens.ack_status IS
  'Último ack do WAHA (error|pending|server|device|read|played) da mensagem enviada; o webhook message.ack atualiza';

ALTER TABLE disparo_logs
  ADD COLUMN IF NOT EXISTS waha_message_id text;

ALTER TABLE disparo_logs
  ADD COLUMN IF NOT EXISTS ack_status text;

COMMENT ON COLUMN disparo_logs.waha_message_id IS
  'Id da mensagem no WAHA (resposta do envio); é a chave que liga o log do passo de envio aos eventos message.ack';

COMMENT ON COLUMN disparo_logs.ack_status IS
  'Último ack do WAHA (error|pending|server|device|read|played); o webhook atualiza de forma monotônica (nunca rebaixa)';

CREATE INDEX IF NOT EXISTS idx_disparo_logs_waha_message_id
  ON disparo_logs (waha_message_id);

ALTER TABLE bulk_campaigns
  ADD COLUMN IF NOT EXISTS entregues integer NOT NULL DEFAULT 0;

ALTER TABLE bulk_campaigns
  ADD COLUMN IF NOT EXISTS lidos integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN bulk_campaigns.entregues IS
  'Mensagens do disparo com ack >= server (entregue); incrementado pelo webhook message.ack ao cruzar o limiar';

COMMENT ON COLUMN bulk_campaigns.lidos IS
  'Mensagens do disparo com ack >= read (lida); incrementado pelo webhook message.ack ao cruzar o limiar';
