-- ============================================================
-- MIGRATION 108 — histórico de status das sessões do WAHA
-- Pedido do João (01/12): "está caindo com muita frequência e eu só
-- descubro quando a campanha falha". Sem histórico não dá para
-- responder "por que" nem "quando começou".
--
-- Quem escreve: o worker (disparo_worker_waha.gravar_status_sessao),
-- a cada 60 s, para TODAS as sessões. Com isso dá para ver a linha do
-- tempo das quedas e comparar sessão estável com a instável.
--
-- Aplicar no SQL Editor do Supabase (mesmo cuidado da107: nada de
-- RENAME COLUMN com IF EXISTS).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.waha_session_status (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session    text NOT NULL,
    status     text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Consulta típica: "quando a STK-ADM caiu e por quanto tempo ficou?"
CREATE INDEX IF NOT EXISTS idx_waha_session_status_sessao_data
    ON public.waha_session_status (session, created_at DESC);

-- Índice só de quedas (tira status != 'WORKING' da conta)
CREATE INDEX IF NOT EXISTS idx_waha_session_status_queda
    ON public.waha_session_status (created_at DESC)
    WHERE status <> 'WORKING';

-- Segurança: só o service role (worker) escreve; leitura autenticada
-- (dá para montar um relatório no painel depois).
ALTER TABLE public.waha_session_status ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leitura autenticada" ON public.waha_session_status;
CREATE POLICY "leitura autenticada"
    ON public.waha_session_status
    FOR SELECT
    TO authenticated
    USING (true);

-- Sem policy de INSERT/UPDATE/DELETE: authenticated não escreve direto.
-- Quem grava é o worker com a service role (fora do RLS).
