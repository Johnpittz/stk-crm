-- 109_agendamento_disparo.sql (09/12/2026) — AGENDAMENTO DE DISPARO, Fase 1
-- (pedido do João: poder agendar o disparo para uma data/hora em vez de
-- só enviar na hora — seção "Quando enviar" do Novo Disparo).
--
-- Enquanto esta migration NÃO rodar, o código já trata: o envio imediato
-- nem inclui os campos novos no insert, então nada muda para quem não
-- agenda. Depois de aplicada, o disparo agendado grava status 'agendada'
-- + `agendado_para`, e o worker promove para 'running' quando o horário
-- chega (ciclo do agendador, 60s).
--
-- A coluna `status` de bulk_campaigns é TEXT sem CHECK (migration 069),
-- então o valor 'agendada' não exige ajuste de constraint — só o
-- comentário da coluna é atualizado para documentar o novo status.

ALTER TABLE bulk_campaigns
  ADD COLUMN IF NOT EXISTS agendado_para timestamptz;

COMMENT ON COLUMN bulk_campaigns.agendado_para IS
  'Início programado do disparo (status ''agendada''); o worker promove para ''running'' quando chega a hora';

COMMENT ON COLUMN bulk_campaigns.status IS
  'Status: pending, running, paused, completed, failed, rascunho, agendada';
