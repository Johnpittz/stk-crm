-- 115_profiles_ativo_gestor.sql (14/12/2026) — EQUIPES E ÁREAS, Fase 1
-- (complemento da 114; desenho: equipes-areas-desenho.md).
--
-- DESCOBERTA no teste de produção da Fase 1 (14/12/2026): a tabela
-- `profiles` de produção NUNCA teve as colunas `ativo` e `gestor_id`,
-- embora o código as lesse desde sempre (rota /api/equipes, leads e
-- tarefas). Resultado: a página Equipes vivia quebrada em produção
-- ("Perfil não encontrado") e ninguém percebia — parte do "muito
-- básico" do cadastro de equipes. A coluna `equipe_id` existe mas
-- está vazia em todas as linhas (conceito antigo, sem uso).
--
-- Correção: criar as duas colunas com os padrões que o código já
-- espera — todo mundo nasce ativo=true e sem gestor (gestor_id NULL).
-- Nenhuma linha muda de comportamento além de as telas passarem a
-- carregar. Idempotente (IF NOT EXISTS).

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ativo boolean NOT NULL DEFAULT true;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS gestor_id uuid
  REFERENCES public.profiles(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.profiles.ativo IS
  'Pessoa ativa no CRM (equipes/áreas). Desativar tira dos seletores sem apagar o histórico.';

COMMENT ON COLUMN public.profiles.gestor_id IS
  'Gestor responsável (profiles.cargo = gerente_comercial). NULL para gestores e diretoria.';

CREATE INDEX IF NOT EXISTS idx_profiles_gestor
  ON public.profiles (gestor_id)
  WHERE gestor_id IS NOT NULL;
