

---

## 2026-12-05 — Baterias de usabilidade reexecutadas (2 achados reais)

| Bateria | Resultado |
|---|---|
| `teste_usabilidade_vendas` | **15/15 PASS** |
| `teste_usabilidade_atalho_venda` | **7/7 PASS** |
| `teste_usabilidade_atendimento` | **14/14 PASS** |
| `teste_usabilidade_clientes` | **14/14 PASS** |
| `teste_usabilidade_disparo` | **8/8 PASS** |
| `teste_usabilidade` (geral) | 12/15 (T4/T5/T9 pendentes) |

**Bug real corrigido (`9e63ee8`):** `/clientes` mostrava **1000 de 1065** — a
query era `.select("*").order("nome")` **sem `.limit()`** e o Supabase corta no
`max-rows` padrão. Quem vinha depois de "Mateus..." na ordem alfabética não
aparecia, sem botão de carregar mais (**65 clientes invisíveis**). Novo
`lib/clientes/buscar-todos.ts` busca em blocos de 1000 via `.range()` + teste
(4 casos). Confirmação: bateria de clientes 10/14 → **14/14** e a lista lista
**1065**.

**Não era bug do sistema (era meu):** o `teste_usabilidade_atalho_venda` falhava
porque **eu não passei a env `STK_COOKIE`** — sem ela o `COOKIE_NOME` fica vazio,
o teste não injeta o login e cai na tela de login **sem avisar**. Comando certo:
`STK_BASE_URL=... STK_COOKIE="sb-nizreygwaqqojwrorpqo-auth-token" python3 ...`

**Testes desatualizados corrigidos (`745d391`):**
- `teste_usabilidade_disparo` — havia **7 `[role=tabpanel]`** no DOM (Radix
  mantém todos) e o teste lia o conjunto → `strict mode violation`. Agora pega o
  painel visível com conteúdo.
- Mesmo teste, item 8: o **"Disparo" não está no perfil `crm`** da sidebar — a
  decisão F0.3 moveu a tela para o perfil **MARKETING** (`navItemsPorPerfil`).
  O teste agora troca de perfil pelo seletor. Armadilha: **clicar duas vezes no
  seletor fecha o dropdown** (o clique alterna).

**Pendente (não é regressão):** `teste_usabilidade.py` T4/T5/T9 — os textos
"Externo" e "Escolha o vendedor" já não existem em `/clientes/novo` (hoje: 3
comboboxes — Pessoa Jurídica, UF, Prospect). Nenhum commit recente toca nessas
telas; é teste antigo a atualizar.

## 2026-12-03 — CAUSA RAIZ DAS QUEDAS + CORTE AUTOMÁTICO (limite de sessão)

**Pediu:** "3 números caíram, porque?" e "preparar o sistema para essa descoberta".

**Causa raiz (doc oficial do WAHA):** `TemporaryBan` código **101** —
"muitas mensagens para quem não tem você na agenda". O WhatsApp derruba a
**conta** (não a sessão) e **QR não resolve durante o ban**.

**Prova:** STK-2/3/ADM pararam em **exatamente 49**; STK-1 sempre escapa
(58/67/55/75/68). Config idêntica → o que diferencia é a conta.

**Distinguir (importante):** `Reachout Timelock` (463) e `Message Capping`
(475) **não derrubam** — sessão fica `WORKING` e reseta sozinho.

**O que mudou (TDD,7 testes novos):**
- `sessao_morta(body)` → para **durante** o envio + alerta Telegram na hora
- `LIMITE_SESSAO=45` (`DISPARO_LIMITE_SESSAO`) → corta antes do gatilho
  (~50); `0` desliga; checagem no início e após cada envio
- campanha pausa com `error_log` explicando

**Gates:** `tsc`=0 · 1456 vitest · **183 unittest do worker** · publicado.

## 2026-12-01 (noite) — DISPARO: sessão morta detectada antes + alerta no Telegram (`0f8093d`)

**Pediu:** "eles todos caíram, mas porque? Isso tá acontecendo com muita frequência".
Depois: "pode implementar por favor" (3 correções propostas).

**Diagnóstico com dados (45 campanhas):**
- STK-1 **72%** de sucesso · STK-ADM 20% · STK-2 17% · STK-3 14%
- Toda falha = `Session status is not as expected` (sessão `FAILED`)
- A STK-ADM morreu entre 25/11 e 26/11 e ficou **5 dias** sem ninguém perceber
- O worker **nunca checou a sessão**: campanha de 01/12 levou **~4 h** para
  falhar 102 números (2,3 min cada) em sessão morta

**O que mudou (TDD,13 testes novos, RED antes):**
- `status_sessao()` / `listar_sessoes()` — pergunta ao WAHA **antes** de
  começar; fora de `WORKING` aborta em 1 s e grava `error_log` legível.
  **Leitura falhou => NÃO bloqueia** (rede ruim não pode parar campanha saudável).
- `monitorar_sessoes()` — vigia a cada **6h (4 leituras/dia; João pediu
  para não gerar requisição demais — 60s seriam 1440/dia)** e alerta
  **só na transição** WORKING → fora do ar. Testes: primeiro ciclo
  ancora, repetir não re-alerta, caiu+voltou+caiu = 2 alertas, voltar
  não avisa. Aperto configurável por `DISPARO_MONITOR_SESSOES`.
- `enviar_telegram()` — `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` já no env do
  worker (sem eles: silenciosamente não avisa). **Ponta a ponta provado.**
- Migration `108_waha_session_status.sql` — histórico de status (best-effort).

**Gates:** `tsc`=0 · **141 arquivos / 1456 vitest** · **176 unittest do
worker** · worker publicado e reiniciado (PID 2747860) sem erros.

**Pendente (1 SQL):** rodar a migration 108 no SQL Editor do Supabase.

## 2026-11-28 — Bateria completa ATENDIMENTO + CLIENTES (João)

**O que mudou**
- `app/(dashboard)/atendimento/page.tsx` — **BUG REAL corrigido**: `mountedRef`
  só tinha o cleanup (`current = false`) e nada o rearmava. Com o React
  StrictMode do Next 14 (ligado em dev), os efeitos rodam montar → desmontar →
  montar sem reexecutar o corpo, o ref ficava `false` para sempre e TODO
  `fetchPageData` era descartado → a tela abria com **"Todas (0)" +
  "Carregando..." eterno** mesmo com a API devolvendo 200 conversas.
  Correção: `mountedRef.current = true` no montar.
  Teste: `app/(dashboard)/atendimento/page.test.tsx` (3 testes em `<StrictMode>`,
  RED → GREEN).
- `components/features/atendimento/buscar-contatos-whatsapp.tsx` — **melhoria
  de usabilidade**: ESC e clique no fundo fechavam o modal (só o X pequeno
  fechava; a E2E ficou presa atrás do overlay). +2 testes.
- Testes de tipo corrigidos (9 arquivos, `npx tsc --noEmit` = 0 erros).

**Baterias de usabilidade (Playwright, cliques reais, produção)**
- `tests/usabilidade/teste_usabilidade_atendimento.py` → **14/14 PASS**
- `tests/usabilidade/teste_usabilidade_clientes.py` → **14/14 PASS**
  (cria cliente de teste e REMOVE via API ao final — nunca deixa lixo)
- Sondas de calibragem: `sonda_atendimento.py`, `sonda2_atendimento.py`,
  `sonda3_atendimento.py`, `sonda4_atendimento.py`, `sonda_clientes.py`

### Segunda leva (mesmo dia, depois do aval do João)

- `app/api/clientes/route.ts` — **CORRIGIDO: duplicidade de CPF/CNPJ**.
  Antes o POST inseria sem checagem nenhuma (medido: 2 clientes com o MESMO
  CNPJ gravados 13 s aparte). Agora `normalizarDocumento()` +
  `achDocumentoDuplicado()` aplicam a MESMA régua do `check-duplicate`
  (só dígitos, aceitando máscara em qualquer um dos lados, cascata
  `clientes` → `clientes_reciee`) e devolvem
  `409 {error, clienteId, clienteNome, source}` antes do `.insert()`.
  Não consulta nada quando o documento está vazio/null.
  TDD: 7 testes novos escritos primeiro (RED) → GREEN.
  `/clientes/novo` já exibia `!res.ok`, então a page não precisou mudar;
  +1 teste de UI cobrindo a mensagem real com o nome do conflito.
- `app/api/atendimentos/route.ts` (PATCH) — `.single()` devolvia o erro cru
  do PostgREST (`0 rows` / PGRST116) quando o id não existia; trocado por
  `.maybeSingle()` → agora `500 {error: "Atendimento não encontrado"}`.
- `lib/testes/supabase-fake.ts` — `or()` ganhou `ilike` (sem isso era
  impossível testar busca de cliente por telefone na rota).
- 4 arquivos que ainda não tinham NENHUM teste, agora cobertos (72 testes):
  `app/api/atendimentos/route.test.ts` (33),
  `clientes/actions.test.ts` (9),
  `clientes/[clienteId]/axs/page.test.tsx` (11),
  `clientes/[clienteId]/axs-novo/page.test.tsx` (19).

**Gates finais**: `npx tsc --noEmit` 0 erros · `npm test` **139 arquivos /
1423 testes** (1 skipped), exit 0 · `npm run build` exit 0.

**Baterias revalidadas no BUILD LOCAL de produção (código novo, `next start -p 3001`)**
- `teste_usabilidade_atendimento.py` → **14/14 PASS** (lista mostrou
  "Todas (200)" com 200 conversas reais — prova da correção do StrictMode)
- `teste_usabilidade_clientes.py` → **14/14 PASS**, com a duplicidade
  sinalizada na tela (test 11: `['já existe']`)
- Ambas também passaram 14/14 contra a produção no mesmo dia.
- Dev mode local não aguenta as duas baterias: o Chromium morre por RAM
  (`Target crashed`) enquanto outras sessões ocupam ~4 GB. Usar build de
  produção para E2E local.

**Pendências / fora do escopo (não mexido, por ser decisão de produto)**
- `axs-novo/page.tsx` não tem validação client-side (o estado `errors` é
  código morto); campos com `*` só são validados no servidor.
- `axs/page.tsx`: separador " · " renderiza mesmo com `cpf_cnpj` vazio;
  `iframeWidth` é estado morto.
- `kanban-tarefas` grava `coluna_kanban='a_fazer'` mas o quadro usa as 7
  colunas do funil → tarefa criada não cai em nenhuma coluna (componente órfão).
- `nova-oportunidade-modal` rotula "Nova Tarefa" mas faz `POST /api/oportunidades`.
- `motor-oportunidades.tsx` sem `'use client'` (órfão hoje).
- Sobrou 1 cliente de teste antigo no banco (não desta rodada):
  `USINA TESTE USABILIDADE` (25/11).

**Como rodar de novo**
```bash
STK_BASE_URL=https://stk-crm-amber-delta.vercel.app \
  python3 tests/usabilidade/teste_usabilidade_atendimento.py
STK_BASE_URL=https://stk-crm-amber-delta.vercel.app \
  python3 tests/usabilidade/teste_usabilidade_clientes.py
```
Pré-condição: cookie em `/root/.hermes/cache/scratch/sessao-stk.json`.


## 2026-11-28 — Deploy do lote ATENDIMENTO + CLIENTES (pediu: "Pode fazer o deploy")

- Stage **explícito por caminho** (66 arquivos, `git add --pathspec-from-file`),
  nunca `git add -A` — repo público.
- Gates antes do push: `npm run build` **exit 0** · `tsc --noEmit` 0 erros ·
  `npm test` 139 arquivos / 1423 testes. Obs: o **primeiro build morreu com
  SIGKILL (OOM)** durante o type-check — repetiu e passou; a máquina está com
  outras sessões usando ~6 GB.
- Commit `d2acde84caa43bb3d98d822673e199d9d7529a94` (`git commit -F <arquivo>`,
  mensagem multi-linha em arquivo — nunca `git commit -m "com \n literal"`).
- `git push origin master` → `3290764..d2acde8`.
- Status do commit: **`Vercel – stk-crm-amber` = success** (produção).
  `Vercel – stk-crm-edit` = failure, **mas falha em TODOS os commits desde
  `056f33f3`** → pré-existente, não veio deste push.
- Prova de runtime (não existe endpoint de SHA no app): POST na produção
  devolveu **201 → 409** para o mesmo CNPJ — código novo no ar.
- Prova de fronteira (logado, cliques reais): `teste_usabilidade_atendimento`
  **14/14** e `teste_usabilidade_clientes` **14/14** contra
  `https://stk-crm-amber-delta.vercel.app` após o deploy; clientes de teste
  removidos no fim.
- `stk-crm-edit` (staging) continua quebrado há vários commits — fora do escopo,
  abrir tarefa se quiser investigar.


## 2026-11-29 — Módulo VENDAS: tirar do esboço e ligar aos relatórios (pediu: "vamos começar")

**Diagnóstico (o porquê de "não comportar valores"):**
- A página `/vendas`, a rota `GET/POST /api/vendas` e o modal "Nova Venda"
  já existiam, mas a página **não tinha item no menu** (órfã) e o POST
  **morria no banco**: ele inseria colunas que `vendas` não tinha
  (`numero_pedido`, `valor_final`, `valor_desconto`, `valor_frete`,
  `forma_pagamento`, `prazo_pagamento`, `canal_id`) e usava nomes errados em
  `venda_itens` (`valor_unitario`/`valor_total`/`desconto_percentual` em vez
  de `preco_unitario`/`subtotal`). Toda tentativa falhava com "column does
  not exist". Tabelas `vendas` e `venda_itens` existiam com **0 linhas**.
- **Dois silos que não conversavam:** o Dashboard/Potencial/Funil leem
  `oportunidades.valor_venda`; o módulo `/vendas` gravava em `vendas`. Quem
  lançava num lugar não aparecia no outro.

**O que mudou:**
- `supabase/migrations/107_vendas_completas.sql` (**PENDENTE — João aplica no
  SQL Editor**): adiciona em `vendas` as 7 colunas que a rota usa + índices
  (`numero_pedido` único, `data_venda`, `vendedor_id`, `status`); renomeia em
  `venda_itens` `preco_unitario`→`valor_unitario` e `subtotal`→`valor_total`
  (tabela vazia = sem risco) + `desconto_percentual`; RLS liberado para
  `authenticated` (o controle fino vendedor-só-o-dele fica no servidor).
- `app/api/vendas/route.ts`: `await createClient()` (antes era Promise sem
  await); `valor_final` **recalculado no servidor** (total − desconto + frete);
  itens validados antes de qualquer escrita; **se o insert dos itens falhar,
  a venda criada é desfeita** (antes ficava pedido órfão e o retry duplicava
  o número); remove import morto de `@supabase/supabase-js`.
- `components/layout/sidebar.tsx`: item **"Vendas"** (🛒 ShoppingCart) nos
  perfis `crm` e `admin`, entre "Funil de Vendas" e "Dashboard".
- `app/api/dashboard/potencial-vendas/route.ts`: soma as vendas do módulo
  (`vendas` + `venda_itens`) às do funil — produto = item de **maior valor**
  da venda (caso comum é 1 item/pedido; vendas multi-item contam só o
  principal no mix). Janela `updated_at`, mesmo filtro de perfil.
- `app/(dashboard)/dashboard/page.tsx`: busca `/api/vendas?periodo=mes` junto
  do funil e soma nos 3 cards de topo (**Total Vendido, Ticket Médio, Total de
  Vendas**). Só esses cards mudam — taxa de conversão e pipeline continuam
  sendo do funil.
- `lib/testes/supabase-fake.ts` (estendido): `select(cols, {count:"exact"})`
  devolvendo `count` antes do `limit`; agregados `col.sum()/count()`; filtro
  em **embed de FK** (`clientes.nome` → resolve pela FK da linha); tabelas
  `vendas`/`venda_itens` no cenário.

**O que ficou:**
- Gates verdes antes do push: `tsc --noEmit` 0 erros · `npm test`
  **140 arquivos / 1433 testes** · `npm run build` exit 0 (`/vendas` no roteirizador).
- Testes novos: `app/api/vendas/route.test.ts` (**9**) — 401/400, escopo
  vendedor×gestor, busca por cliente (embed), stats agregados, número do
  pedido sequencial, recálculo do `valor_final`, compensação de itens,
  venda sem itens; +1 no potencial (soma do módulo).
- **Não** criei oportunidade automática ao lançar venda (evita poluir o
  funil); os dois silos somam nos relatórios em vez de sincronizar. Se o
  João quiser vinculação venda↔oportunidade, é tarefa nova.

**Próximo passo:** João aplica a **migration 107** no SQL Editor → eu faço o
push (deploy) → teste de **usabilidade com cliques reais** em produção
(lançar uma venda de teste e ver os 3 cards + Potencial subirem) → guia .docx.

### Continuação (mesmo dia) — migration aplicada e usabilidade 12/12

- **Migration 107 aplicada pelo João** (1º tentativa deu `42601`: o Postgres
  NÃO aceita `IF EXISTS` em `RENAME COLUMN`; trocado por bloco `DO $$` com
  checagem em `information_schema`). Confirmado por query: `vendas` ganhou
  `valor_final/numero_pedido/valor_desconto/...` e `venda_itens` ganhou
  `valor_unitario/valor_total/desconto_percentual` (HTTP 200 nas 3).
- **Bug novo achado pelo teste de usabilidade:** o modal "Nova Venda" buscava
  `produtos.preco_venda` e a coluna real é **`preco`** → 400 do Supabase →
  **select de produto vazio** (impossível escolher). Corrigido. E como os
  4 produtos estão com `preco = 0` e não havia campo de preço, **não dava
  para lançar venda nenhuma** → adicionado **campo de valor unitário
  editável** (o preço de tabela entra como ponto de partida; total recalcula
  ao vivo). Commit `80965fe`.
- **Fora do escopo, reportado ao João:** `app/api/promocoes` e a tela
  `/produtos` também usam `preco_venda`/`codigo_erp`, que **não existem** em
  `produtos` → 400. São bugs pré-existentes (abrir tarefa).
- **Bateria `tests/usabilidade/teste_usabilidade_vendas.py` = 12/12 em
  produção** (commit `6348809`), com limpeza: cria uma venda de R$ 3.000 e
  apaga no fim — banco verificado com **0 linhas** depois. Roda com
  `STK_BASE_URL=https://stk-crm-amber-delta.vercel.app python3 ...` e o cookie
  em `/root/.hermes/cache/scratch/sessao-stk.json`.
- **Pegadinhas do Playwright/Radix** (ficam no próprio teste): o portal do
  SelectContent fica por cima e o clique na opção não registra →
  `dispatch_event` + fallback de teclado; dropdown residual fecha clicando
  num campo do modal (Escape fecha o MODAL); `get_by_role` ignora botões
  dentro de `aria-hidden`; `inner_text()` respeita `text-transform` (os cards
  saem "TOTAL VENDIDO"/"TICKET MÉDIO"); o link do menu carrega a descrição
  junto e "Vendas" casa com "Funil de Vendas" → selecionar por `href`.
- Build local continuou dando **SIGKILL/OOM** (RAM ~1.3 GB livre); `tsc` e
  `npm test` (1433) verdes, build validado pela Vercel no push
  (`Vercel – stk-crm-amber = success`).

### 2026-11-30 (tarde) — modal no tema escuro + 15 testes de componente (ec3bb83, usab 15/15)

João apontou o modal "Nova Venda" como "horrível" e pediu o máximo de
cobertura no módulo.

**Causa visual (cores computadas em produção):** o `DialogContent` tinha
`bg-white` FIXO — modal branco num app escuro. Os `Label` usam o
foreground claro do tema → saiam BRANCOS sobre branco (invisíveis); o
bloco "Valor Total" tinha fundo slate-50 com texto claro; os inputs, por
usarem as variáveis do tema, saíam escuros dentro do modal claro.

- `components/ui/dialog.tsx`: `bg-white` → `bg-background`, borda/anel/botão
  de fechar/description nas variáveis do tema. **Corrige TODOS os modais
  do sistema**, não só o de vendas.
- `modal-nova-venda.tsx`: seções "Dados da venda" e "Produtos" com divisor;
  total em `bg-card` com borda, legenda de contagem e emerald-400; valor
  com prefixo R$; `aria-label="Remover item N"` no botão de lixeira.
- **BUG REAL corrigido:** o total somava TODAS as linhas (inclusive as sem
  produto) mas o POST enviava só as válidas → valor exibido ≠ gravado.
  Agora `valorTotal` soma `itensValidos`.
- `modal-nova-venda.test.tsx` (NOVO, 15): renderização, validações, cálculo
  e recálculo do total, preço 0 editável, soma de 2 itens, remover linha,
  payload completo, status/forma/prazo, erro da API sem fechar, rede fora,
  sucesso e cancelar.
- Usabilidade de 12 → **15 verificações**: contraste (cores computadas do
  modal), validação sem cliente, cancelar sem gravar.

**Resultado:** tsc 0 · **141 arquivos / 1448 testes** · usabilidade
**15/15 PASS** em produção (modal `rgb(11,15,25)`, label `rgb(241,245,249)`)
· banco limpo (0 vendas de teste) · 0 erros de JS.

- **Pegadinhas registradas:** `Intl.NumberFormat` em pt-BR usa NBSP
  (U+00A0) entre "R$" e o número; label "Cliente *" exige matcher por
  regex; `get_by_text` casa substring (usar classe para o bloco do total);
  Radix precisa dos polyfills de pointer capture em jsdom.

### 2026-11-30 (madrugada) — atalho "Converter em Venda" + bug da virada de mês (508d592)

Resposta ao pedido do João: **só dava para lançar venda pelo menu Vendas**;
não havia atalho no Atendimento. Opção A aprovada e implementada.

- **`ModalNovaVenda` em modo controlado** (20 testes, +5): props `aberto`
  /`onFechar`, `previa` (cliente/produto/valor da oportunidade),
  `semGatilho`, `titulo`, `descricao`. Sem elas o comportamento antigo
  fica idêntico. A prévia é aplicada **uma vez por abertura** (guard em
  ref) — o objeto é literal no JSX do pai e ganha referência nova a cada
  render; sem o guard, o re-render voltaria o valor ao original e
  apagaria o que o vendedor já tinha digitado (cuberto pelo teste 13).
- **`ModalDetalhesOportunidade`** (+3 testes): botão **"💰 Converter em
  Venda"** no rodapé de ações, só quando a oportunidade tem cliente
  vinculado; abre o modal de vendas já preenchido e, no sucesso, chama
  `onAtualizar`.
- **BUG ACHADO PELA VIRADA DO MÊS:** `app/api/vendas/route.test.ts` usava
  datas fixas de novembro (10/11, 12/11) e a rota GET filtra por
  `periodo=mes` com o mês de HOJE. Na virada de 30/11 para 01/12
  (00:28 UTC, no meio da sessão) as vendas de teste caíram para fora do
  filtro e **3 testes verdes passaram a falhar**. Corrigido com
  `noMes(dia)` — datas relativas. Lição: teste com filtro de período
  PRECISA de data relativa.
- **Sessão de usabilidade:** `tests/usabilidade/gerar_sessao_teste.py`
  cria um usuário temporário (cargo admin), loga pela tela e grava o
  cookie; `--limpar` apaga tudo. Necessário porque o arquivo
  `sessao-stk.json` é limpo pelo pruner de 24h e TODA bateria parava.
  **Nunca imprime senha/token.**

**Resultado:** tsc 0 · **141 arquivos / 1456 testes** · usabilidade
**vendas 15/15** e **atalho 7/7** em produção (botão verde visível no
modal, cliente pré-preenchido, cancelar sem gravar, 0 erros de JS).
