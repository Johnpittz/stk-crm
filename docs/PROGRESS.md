

---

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
