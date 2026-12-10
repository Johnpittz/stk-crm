-- 112_janela_envio.sql (10/12/2026) — AGENDAMENTO DE DISPARO, Fase 3
-- (janela de horário de envio: a campanha só envia dentro do horário
-- escolhido — ex.: horário comercial, 08:00 às 18:00 — e aguarda fora
-- dele, retomando sozinha quando a janela abre).
--
-- Enquanto esta migration NÃO rodar, o código já trata: na criação, os
-- campos `janela_inicio`/`janela_fim` só entram no insert quando a
-- janela está ativa no formulário (sem janela, o envio segue idêntico
-- ao de hoje), e o worker lê as colunas via select=* — sem elas,
-- nenhuma campanha tem janela e o comportamento é o atual.
--
-- Depois de aplicada: a UI grava as duas colunas e o worker confere a
-- janela (dia/hora de America/Sao_Paulo) antes de cada contato, no
-- mesmo ponto do ritmo diário (Fase 2): fora da janela ele aguarda SEM
-- enviar e SEM mudar o status — a campanha segue 'running' e o loop
-- retoma quando a janela abrir, do offset (sent + failed) de sempre.
-- Janela + ritmo combinam: a cota do dia só anda dentro da janela.
--
-- Janela que vira a meia-noite (fim <= início, ex.: 22:00 às 06:00)
-- NÃO é suportada nesta versão: a UI valida na criação/edição e o
-- worker trata uma janela inválida como "sem janela" (não trava a
-- campanha).

ALTER TABLE bulk_campaigns
  ADD COLUMN IF NOT EXISTS janela_inicio time,
  ADD COLUMN IF NOT EXISTS janela_fim time;

COMMENT ON COLUMN bulk_campaigns.janela_inicio IS
  'Janela de envio (Agendamento Fase 3): hora (America/Sao_Paulo) a partir da qual o worker pode enviar. NULL = sem janela (qualquer horário)';

COMMENT ON COLUMN bulk_campaigns.janela_fim IS
  'Janela de envio (Agendamento Fase 3): hora (America/Sao_Paulo) até a qual o worker pode enviar (exclusiva). NULL = sem janela. Fim precisa ser depois do início — janela que vira a meia-noite não é suportada';
