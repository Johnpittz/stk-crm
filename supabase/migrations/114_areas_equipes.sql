-- 114_areas_equipes.sql (14/12/2026) — EQUIPES E ÁREAS, Fase 1
-- (desenho: goals/stk-crm/files/equipes-areas-desenho.md; pedido da
-- sócia por áudio, aprovado pelo João em 14/12/2026).
--
-- O modelo que ela pediu: ÁREA → vários GESTORES → equipe de cada
-- gestor (vendedor/assistente/auxiliar), com a função de cada um
-- registrada para os níveis de permissão (a matriz é a Fase 2).
--
-- O que muda:
-- 1. Tabela `areas` (id, nome único, ativo) com a área inicial
--    "Comercial".
-- 2. `profiles.area_id` (nullable, ON DELETE SET NULL): quem não tem
--    área segue funcionando exatamente como hoje — diretoria/admin
--    ficam SEM área de propósito (enxergam a empresa toda).
-- 3. Backfill conservador: só gerente_comercial e vendedor EXISTENTES
--    entram na área Comercial (é a área deles hoje). Ninguém perde
--    acesso: esta migration NÃO muda cargo de ninguém e a Fase 1 não
--    altera nenhuma regra de acesso — assistente/auxiliar passam a
--    ser cargos reconhecidos e, até a Fase 2, valem como vendedor
--    para acesso.
--
-- Idempotente: pode rodar de novo sem erro (IF NOT EXISTS /
-- ON CONFLICT / backfill só onde area_id está NULL).

CREATE TABLE IF NOT EXISTS public.areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL UNIQUE,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.areas IS
  'Áreas da empresa (Comercial, Administrativo...). Cada gestor pertence a uma área e monta a própria equipe.';

INSERT INTO public.areas (nome)
VALUES ('Comercial')
ON CONFLICT (nome) DO NOTHING;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS area_id uuid
  REFERENCES public.areas(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.profiles.area_id IS
  'Área da pessoa (equipes/áreas, Fase 1). NULL = sem área (diretoria/admin ou ainda não classificado).';

CREATE INDEX IF NOT EXISTS idx_profiles_area
  ON public.profiles (area_id)
  WHERE area_id IS NOT NULL;

-- Backfill: equipe comercial existente nasce na área Comercial.
UPDATE public.profiles p
SET area_id = a.id
FROM public.areas a
WHERE a.nome = 'Comercial'
  AND p.area_id IS NULL
  AND p.cargo IN ('gerente_comercial', 'vendedor');
