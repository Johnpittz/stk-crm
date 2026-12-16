-- 116_suporte.sql (16/12/2026) — CANAL DE SUPORTE INTERNO
-- (pedido do João em 16/12/2026: pessoas novas vão começar a usar o
-- sistema e ele precisa de um canal onde o que elas escrevem chegue
-- fácil para ele, sem expor o WhatsApp pessoal dele).
--
-- Desenho aprovado por ele:
-- 1. Quem usa o sistema escreve na Central de Ajuda → aba "Suporte"
--    (uma conversa única e contínua por pessoa).
-- 2. Ele acompanha num PAINEL separado (/suporte, só admin/diretor),
--    feito para ficar aberto: lista as conversas, mostra não lidas e
--    TOCA UM SOM quando chega mensagem nova (ele não fica no CRM).
-- 3. Cada mensagem de usuário também acende o sino dele no CRM
--    (tipo novo 'suporte_mensagem' em notificacoes).
--
-- O que muda:
-- 1. Tabela `suporte_mensagens`: uma linha por mensagem; a conversa
--    de uma pessoa = todas as linhas com o usuario_id dela.
--    `autor` diz quem escreveu ('usuario' | 'suporte'); `lida` é a
--    leitura pelo OUTRO lado (mensagem de usuário nasce lida=false
--    até o suporte abrir; resposta do suporte nasce lida=false até
--    a pessoa abrir a aba dela).
-- 2. notificacoes: o CHECK de `tipo` ganha 'suporte_mensagem'
--    (lista completa preservada, conferida no banco em 16/12/2026).
--
-- Acesso: as rotas /api/suporte* usam o cliente admin (service role)
-- depois de conferir a sessão — mesmo padrão de /api/equipes/gestao.
-- RLS fica habilitada com service_role total e leitura autenticada,
-- espelhando a migration 091.
--
-- Idempotente: pode rodar de novo sem erro.

CREATE TABLE IF NOT EXISTS public.suporte_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  autor text NOT NULL CHECK (autor IN ('usuario', 'suporte')),
  texto text NOT NULL,
  lida boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.suporte_mensagens IS
  'Canal de suporte interno: conversa contínua por usuário do CRM com a equipe de suporte (admin/diretor). Ver migration 116.';

CREATE INDEX IF NOT EXISTS idx_suporte_mensagens_usuario
  ON public.suporte_mensagens (usuario_id, created_at);

CREATE INDEX IF NOT EXISTS idx_suporte_mensagens_nao_lidas
  ON public.suporte_mensagens (autor, lida);

ALTER TABLE public.suporte_mensagens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all_suporte_mensagens" ON public.suporte_mensagens;
CREATE POLICY "service_role_all_suporte_mensagens" ON public.suporte_mensagens
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "authenticated_read_suporte_mensagens" ON public.suporte_mensagens;
CREATE POLICY "authenticated_read_suporte_mensagens" ON public.suporte_mensagens
  FOR SELECT TO authenticated USING (true);

-- notificacoes.tipo: derruba o CHECK atual e recria com a lista
-- completa + 'suporte_mensagem' (mesmo padrão da migration 087).
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.notificacoes'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%tipo%'
  LOOP
    EXECUTE format('ALTER TABLE public.notificacoes DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.notificacoes
  ADD CONSTRAINT notificacoes_tipo_check CHECK (tipo IN (
    'atendimento_novo', 'atendimento_mensagem', 'tarefa_nova',
    'transbordo', 'meta_alcancada', 'chatbot', 'meta_atingida',
    'kanban_parado', 'remarketing', 'fila_proposta_axs',
    'suporte_mensagem'
  ));
