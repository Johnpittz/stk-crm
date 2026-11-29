-- 107_vendas_completas.sql (24/11/2026)
--
-- O módulo VENDAS existia na interface (página /vendas + POST /api/vendas)
-- mas o POST morria no banco: a rota inseria colunas que `vendas` não tinha
-- (numero_pedido, valor_final, forma_pagamento, prazo_pagamento, canal_id,
-- valor_desconto, valor_frete) e usava nomes errados em `venda_itens`
-- (valor_unitario / valor_total / desconto_percentual em vez de
-- preco_unitario / subtotal). Toda tentativa de lançar venda falhava com
-- "column ... does not exist" — por isso o sistema "não comportava valores".
--
-- As duas tabelas estão VAZIAS em produção (0 linhas), então renomear as
-- colunas de `venda_itens` não tem risco de perda de dado.

-- ─── vendas: colunas que a interface usa ───
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS canal_id uuid;
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS numero_pedido text;
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS valor_desconto numeric NOT NULL DEFAULT 0;
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS valor_frete numeric NOT NULL DEFAULT 0;
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS valor_final numeric NOT NULL DEFAULT 0;
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS forma_pagamento text;
ALTER TABLE vendas ADD COLUMN IF NOT EXISTS prazo_pagamento text;

-- número do pedido único (evita duplicidade) + índices dos filtros da rota
CREATE UNIQUE INDEX IF NOT EXISTS idx_vendas_numero_pedido
  ON vendas (numero_pedido) WHERE numero_pedido IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_vendas_data ON vendas (data_venda);
CREATE INDEX IF NOT EXISTS idx_vendas_vendedor ON vendas (vendedor_id);
CREATE INDEX IF NOT EXISTS idx_vendas_status ON vendas (status);

-- ─── venda_itens: alinhar aos nomes que a rota e o modal usam ───
-- Obs: `RENAME COLUMN` no Postgres NÃO aceita IF EXISTS (deu erro 42601 ao
-- rodar no SQL Editor); por isso o rename vai dentro de DO $$ com checagem.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'venda_itens' AND column_name = 'preco_unitario'
  ) THEN
    ALTER TABLE venda_itens RENAME COLUMN preco_unitario TO valor_unitario;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'venda_itens' AND column_name = 'subtotal'
  ) THEN
    ALTER TABLE venda_itens RENAME COLUMN subtotal TO valor_total;
  END IF;
END $$;

ALTER TABLE venda_itens ADD COLUMN IF NOT EXISTS desconto_percentual numeric NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_venda_itens_venda ON venda_itens (venda_id);
CREATE INDEX IF NOT EXISTS idx_venda_itens_produto ON venda_itens (produto_id);

-- RLS: quem lê/lança venda é autenticado; o controle fino (vendedor vê só o
-- dele) é feito no servidor da rota, como nas demais telas (Fase 4).
ALTER TABLE vendas ENABLE ROW LEVEL SECURITY;
ALTER TABLE venda_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vendas_select_auth" ON vendas;
CREATE POLICY "vendas_select_auth"
  ON vendas FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "vendas_insert_auth" ON vendas;
CREATE POLICY "vendas_insert_auth"
  ON vendas FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "vendas_update_auth" ON vendas;
CREATE POLICY "vendas_update_auth"
  ON vendas FOR UPDATE
  TO authenticated
  USING (true);

-- DELETE: a rota desfaz a venda se o insert dos itens falhar (compensação)
DROP POLICY IF EXISTS "vendas_delete_auth" ON vendas;
CREATE POLICY "vendas_delete_auth"
  ON vendas FOR DELETE
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "venda_itens_select_auth" ON venda_itens;
CREATE POLICY "venda_itens_select_auth"
  ON venda_itens FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "venda_itens_insert_auth" ON venda_itens;
CREATE POLICY "venda_itens_insert_auth"
  ON venda_itens FOR INSERT
  TO authenticated
  WITH CHECK (true);
