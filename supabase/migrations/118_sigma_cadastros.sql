-- Migration 118 — Projeto Sigma × Solzi: FILA DE CADASTROS (fase de escrita)
-- 2026-12-28. Pedido do João: cadastrar cliente e usina a partir do CRM;
-- um robô (Playwright, na VPS — decisão dele de 28/12/2026) executa o
-- cadastro no portal da Solzi, no molde da fila da AXS
-- (fila_propostas_axs, migration 091).
--
-- A tabela é uma FILA: o formulário do painel /sigma insere com status
-- 'pendente'; o robô reivindica ('enviando'), executa no portal e fecha
-- como 'criada' | 'erro' | 'manual'. O payload guarda os dados do
-- formulário — INCLUSIVE a senha da plataforma do inversor, que o robô
-- APAGA do payload assim que o cadastro é concluído (a senha fica
-- guardada só na Solzi, criptografada). A tela da fila nunca a exibe.
--
-- Idempotente: pode rodar de novo sem erro.

create table if not exists public.sigma_cadastros (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid references public.clientes(id) on delete set null,
  status text not null default 'pendente'
    check (status in ('pendente', 'enviando', 'criada', 'erro', 'manual')),
  tentativas integer not null default 0,
  max_tentativas integer not null default 6,
  proxima_tentativa timestamptz not null default now(),
  ultima_tentativa_em timestamptz,
  erro text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sigma_cadastros_status_idx
  on public.sigma_cadastros (status, proxima_tentativa);

-- Um cliente só pode ter UM cadastro em andamento por vez: protege
-- contra clique duplo e contra cadastrar a mesma usina duas vezes
-- na Solzi (que cobra por cliente ativo).
create unique index if not exists sigma_cadastros_um_em_andamento_por_cliente
  on public.sigma_cadastros (cliente_id)
  where cliente_id is not null and status in ('pendente', 'enviando');

alter table public.sigma_cadastros enable row level security;

-- Robô (service_role): acesso total.
drop policy if exists sigma_cadastros_service on public.sigma_cadastros;
create policy sigma_cadastros_service on public.sigma_cadastros
  for all to service_role using (true) with check (true);

-- Equipe logada: lê a fila e enfileira cadastros novos pelo painel.
-- (Quem atualiza status/resultado é só o robô, via service_role.)
drop policy if exists sigma_cadastros_select on public.sigma_cadastros;
create policy sigma_cadastros_select on public.sigma_cadastros
  for select to authenticated using (true);

drop policy if exists sigma_cadastros_insert on public.sigma_cadastros;
create policy sigma_cadastros_insert on public.sigma_cadastros
  for insert to authenticated with check (true);
