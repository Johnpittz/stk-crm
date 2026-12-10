-- 111_ritmo_diario.sql (09/12/2026) — AGENDAMENTO DE DISPARO, Fase 2
-- (ritmo diário: o caso da planilha de ~1000 números — a campanha envia
-- N contatos por dia, pausa sozinha ao bater a cota e retoma no dia
-- seguinte, até esgotar a lista).
--
-- Enquanto esta migration NÃO rodar, o código já trata: na criação, o
-- campo `por_dia` só entra no insert quando o ritmo "aos poucos" está
-- ativo (envio de uma vez segue idêntico ao de hoje), e o worker lê a
-- coluna via select=* — sem a coluna, nenhuma campanha tem ritmo e o
-- comportamento é o atual (LIMITE_SESSAO vitalício por campanha).
--
-- Depois de aplicada: a UI grava `por_dia` e o worker troca o limite
-- vitalício por dois tetos do dia civil (America/Sao_Paulo):
--   (a) orçamento da campanha no dia = por_dia;
--   (b) teto da sessão no dia (env DISPARO_LIMITE_SESSAO_DIA, padrão
--       40), somando TODAS as campanhas da mesma sessão.
-- A contagem do dia é derivada de disparo_logs (contato com todos os
-- passos ok) — nenhuma coluna de controle nova além de `por_dia`.
-- Ao bater qualquer teto, a campanha NÃO muda de status: segue
-- 'running' e o loop do worker retoma no dia seguinte, do offset
-- (sent + failed) de sempre.

ALTER TABLE bulk_campaigns
  ADD COLUMN IF NOT EXISTS por_dia integer;

COMMENT ON COLUMN bulk_campaigns.por_dia IS
  'Ritmo diário (Agendamento Fase 2): máximo de contatos enviados por dia (America/Sao_Paulo). NULL = sem ritmo (envia tudo de uma vez, vale o LIMITE_SESSAO vitalício do worker)';
