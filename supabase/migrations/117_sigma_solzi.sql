-- 117_sigma_solzi.sql (26/12/2026) — PROJETO SIGMA × SOLZI, FASE 1
-- (pedido do João em 26/12/2026: a Solzi é o sistema do parceiro de
-- monitoramento de usinas; dentro do STK CRM ela se chama Projeto Sigma.
-- Tudo que o funcionário/sócio faz na Solzi deve aparecer no CRM, num
-- lugar só. Desenho em ~/workspace/goals/stk-crm/files/
-- sigma-solzi-integracao-desenho.md, aprovado por ele.)
--
-- A API da Solzi é SOMENTE LEITURA (OpenAPI em solzi.ai/api/v1):
-- GET /usinas, GET /usinas/{id}/leituras (energia por dia) e
-- GET /chamados. A Fase 1 sincroniza usinas + leituras para o CRM.
--
-- O que muda:
-- 1. Tabela `sigma_usinas`: espelho das usinas da carteira Solzi.
--    Uma linha por usina (solzi_usina_id único). `cliente_id` é o
--    VÍNCULO com o cliente do CRM: nasce NULL (sem vínculo) e o
--    funcionário liga uma vez na aba Sigma Solar do cliente; a
--    sincronização NUNCA mexe em cliente_id nem em observacoes
--    (são do CRM, não da Solzi).
-- 2. Tabela `sigma_leituras`: energia gerada por dia de cada usina
--    (PK solzi_usina_id + data). Dia sem leitura NÃO vira linha
--    (na Solzi, ausência não é zero).
--
-- Acesso: a rota /api/sigma/sincronizar grava com service role depois
-- de conferir o segredo do cron ou a sessão do usuário. A aba lê e
-- vincula pelo navegador autenticado (leitura autenticada + UPDATE
-- autenticado em sigma_usinas, mesmo espírito interno da 116).
--
-- Idempotente: pode rodar de novo sem erro.

CREATE TABLE IF NOT EXISTS public.sigma_usinas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solzi_usina_id text NOT NULL UNIQUE,
  solzi_cliente_id text,
  nome text NOT NULL,
  cidade text,
  estado text,
  potencia_kwp numeric,
  inicio_operacao date,
  situacao text,
  ultima_leitura_data date,
  ultima_leitura_kwh numeric,
  cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL,
  observacoes text,
  sincronizado_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.sigma_usinas IS
  'Projeto Sigma: espelho das usinas monitoradas pela Solzi (API só leitura). cliente_id = vínculo manual com o cliente do CRM. Ver migration 117.';

CREATE INDEX IF NOT EXISTS idx_sigma_usinas_cliente
  ON public.sigma_usinas (cliente_id);

CREATE INDEX IF NOT EXISTS idx_sigma_usinas_sem_vinculo
  ON public.sigma_usinas (cliente_id) WHERE cliente_id IS NULL;

CREATE TABLE IF NOT EXISTS public.sigma_leituras (
  solzi_usina_id text NOT NULL REFERENCES public.sigma_usinas(solzi_usina_id) ON DELETE CASCADE,
  data date NOT NULL,
  energia_kwh numeric NOT NULL,
  PRIMARY KEY (solzi_usina_id, data)
);

COMMENT ON TABLE public.sigma_leituras IS
  'Projeto Sigma: energia gerada por dia de cada usina Solzi. Dia sem leitura não tem linha (ausência não é zero). Ver migration 117.';

CREATE INDEX IF NOT EXISTS idx_sigma_leituras_data
  ON public.sigma_leituras (data);

ALTER TABLE public.sigma_usinas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sigma_leituras ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all_sigma_usinas" ON public.sigma_usinas;
CREATE POLICY "service_role_all_sigma_usinas" ON public.sigma_usinas
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "authenticated_read_sigma_usinas" ON public.sigma_usinas;
CREATE POLICY "authenticated_read_sigma_usinas" ON public.sigma_usinas
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "authenticated_update_sigma_usinas" ON public.sigma_usinas;
CREATE POLICY "authenticated_update_sigma_usinas" ON public.sigma_usinas
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_all_sigma_leituras" ON public.sigma_leituras;
CREATE POLICY "service_role_all_sigma_leituras" ON public.sigma_leituras
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "authenticated_read_sigma_leituras" ON public.sigma_leituras;
CREATE POLICY "authenticated_read_sigma_leituras" ON public.sigma_leituras
  FOR SELECT TO authenticated USING (true);
