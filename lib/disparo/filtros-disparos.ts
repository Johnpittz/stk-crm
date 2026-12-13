/**
 * FILTROS DOS DISPAROS — lógica pura compartilhada (13/12/2026).
 *
 * Nasceu dentro de components/features/campanhas/campanhas-conteudo.tsx
 * com o filtro completo da aba Disparos (tipo, status, sessão, período
 * e busca combinados em AND, no nível do disparo). No mesmo dia o João
 * pediu a MESMA barra na Visão Geral do /disparo (valendo para o Painel
 * de Envios, a Atividade recente e a métrica de horário) — a lógica
 * mudou para cá, sem mudar uma vírgula do comportamento, e o
 * campanhas-conteudo importa/reexporta tudo (quem importava de lá
 * continua funcionando). A rota /api/disparo/sucesso-horario também
 * usa estas funções para resolver o recorte tipo/sessão/período no
 * servidor — uma definição só, em todo lugar.
 *
 * Os tipos são ESTRUTURAIS mínimos (DisparoFiltrável/GrupoFiltrável):
 * qualquer objeto com os campos do filtro entra — o Disparo da aba
 * Disparos, a linha plana de bulk_campaigns da Visão Geral e a linha
 * crua do banco na rota.
 */

export interface DisparoFiltrável {
  name?: string | null;
  status?: string | null;
  tipo?: string | null;
  instancia?: string | null;
  created_at?: string | null;
}

export interface GrupoFiltrável<T extends DisparoFiltrável = DisparoFiltrável> {
  nome?: string | null;
  disparos?: T[] | null;
}

/**
 * Normaliza o status de um disparo para o vocabulário único do filtro e
 * do badge (os valores crus variam: 'processing', 'pausado', 'concluido',
 * 'pendente'...). Status desconhecido retorna null e é ignorado.
 */
export type StatusDisparo =
  | 'running'
  | 'failed'
  | 'paused'
  | 'rascunho'
  | 'agendada'
  | 'completed'
  | 'cancelled';

export function normalizarStatusDisparo(status?: string | null): StatusDisparo | null {
  const s = status || '';
  if (['running', 'processing'].includes(s)) return 'running';
  if (['agendada', 'agendado'].includes(s)) return 'agendada';
  if (s === 'failed') return 'failed';
  if (['paused', 'pausado'].includes(s)) return 'paused';
  if (['rascunho', 'pending', 'pendente'].includes(s)) return 'rascunho';
  if (['completed', 'concluido', 'enviado'].includes(s)) return 'completed';
  if (['cancelled', 'cancelado'].includes(s)) return 'cancelled';
  return null;
}

/**
 * FASE 1 (08/12) — status do GRUPO para o filtro e as contagens, a partir
 * dos disparos, com prioridade para o que precisa de atenção: rodando >
 * falhou > pausado > agendada > rascunho > concluído > cancelado. O filtro usa essa
 * derivação para continuar encontrando os grupos com falhas, mesmo quando
 * o cartão não exibe badge (ver `statusDoCartao`). Grupo vazio retorna
 * null — o filtro usa o status da campanha.
 */
export function statusDoGrupo(
  disparos: Array<{ status?: string }>,
): StatusDisparo | null {
  const lista = disparos || [];
  if (lista.length === 0) return null;
  const norm = lista.map((d) => normalizarStatusDisparo(d.status));
  const tem = (s: StatusDisparo) => norm.includes(s);
  if (tem('running')) return 'running';
  if (tem('failed')) return 'failed';
  if (tem('paused')) return 'paused';
  if (tem('agendada')) return 'agendada';
  if (tem('rascunho')) return 'rascunho';
  if (tem('completed')) return 'completed';
  if (tem('cancelled')) return 'cancelled';
  return null;
}

/**
 * AJUSTE (08/12, pedido do João) — badge do cartão: SÓ aparece quando
 * TODOS os disparos do grupo compartilham o mesmo status. Grupo misto
 * (ex.: concluídos + falhados + pausados, como os avulsos hoje) não mostra
 * badge — o status de cada disparo continua na tabela do detalhe, que é
 * onde ele pertence. Grupo vazio mantém o fallback para o status da campanha.
 */
export function statusDoCartao(disparos: Array<{ status?: string }>, fallback: string): string | null {
  const lista = disparos || [];
  if (lista.length === 0) return fallback;
  const unicos = new Set<string>();
  for (const d of lista) {
    const n = normalizarStatusDisparo(d.status);
    if (n) unicos.add(n);
  }
  if (unicos.size === 1) return Array.from(unicos)[0];
  return null;
}

/** FASE 1 (08/12) — filtro por status da lista de Disparos. */
export const FILTROS_STATUS = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'rascunho', rotulo: 'Rascunho' },
  { valor: 'agendada', rotulo: 'Agendada' },
  { valor: 'running', rotulo: 'Em andamento' },
  { valor: 'completed', rotulo: 'Concluído' },
  { valor: 'failed', rotulo: 'Falhou' },
  { valor: 'paused', rotulo: 'Pausado' },
  { valor: 'cancelled', rotulo: 'Cancelado' },
] as const;

/**
 * FILTRO COMPLETO DOS DISPAROS (13/12/2026, pedido do João) — a lista
 * misturava massa, avulso e remarketing de qualquer sessão e época, e o
 * único filtro era o status (derivado por GRUPO). A barra nova filtra
 * por TIPO, STATUS, SESSÃO, PERÍODO e BUSCA, combinados (AND) e no
 * nível do DISPARO — é ele que tem tipo, sessão e data de criação:
 * um grupo aparece quando pelo menos um disparo dele casa com tudo, e
 * o detalhe do grupo mostra só os disparos que casaram. Sem nenhum
 * filtro ativo, a lista é exatamente a de antes (inclusive os grupos
 * sem disparos). Funções puras, testáveis.
 */
export type TipoFiltroDisparo = 'massa' | 'avulso' | 'remarketing';
export type PeriodoFiltroDisparo = 'hoje' | '7d' | '30d' | 'tudo';

export interface FiltrosDisparos {
  tipo: 'todos' | TipoFiltroDisparo;
  status: 'todos' | StatusDisparo;
  /** 'todas' ou o valor cru de bulk_campaigns.instancia */
  sessao: string;
  periodo: PeriodoFiltroDisparo;
  busca: string;
}

export const FILTROS_DISPAROS_INICIAL: FiltrosDisparos = {
  tipo: 'todos',
  status: 'todos',
  sessao: 'todas',
  periodo: 'tudo',
  busca: '',
};

/**
 * Tipo REAL do disparo (bulk_campaigns.tipo): 'massa' e 'remarketing'
 * se preservam; 'avulso', ausente (linhas antigas) ou desconhecido
 * viram 'avulso' — a convenção da tela e o DEFAULT da coluna no banco.
 */
export function tipoDoDisparo(disparo: { tipo?: string | null }): TipoFiltroDisparo {
  if (disparo?.tipo === 'massa' || disparo?.tipo === 'remarketing') return disparo.tipo;
  return 'avulso';
}

export function filtrosDisparosAtivos(f: FiltrosDisparos): boolean {
  return (
    f.tipo !== 'todos' ||
    f.status !== 'todos' ||
    f.sessao !== 'todas' ||
    f.periodo !== 'tudo' ||
    f.busca.trim() !== ''
  );
}

/** Texto comparável da busca: minúsculas e sem acentos ("Promoção" ~ "promocao"). */
export function textoBuscaDisparo(s?: string | null): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Dia civil (AAAA-MM-DD) em America/Sao_Paulo — o "hoje" do operador. */
export function diaEmSaoPaulo(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * O disparo entra no período? 'hoje' = mesmo dia civil de SP; '7d'/'30d'
 * = janela corrida para trás a partir de agora; 'tudo' = sempre.
 */
export function disparoNoPeriodo(
  criadoEm: string | null | undefined,
  periodo: PeriodoFiltroDisparo,
  agora: Date,
): boolean {
  if (periodo === 'tudo') return true;
  const t = new Date(criadoEm || '').getTime();
  if (Number.isNaN(t)) return false;
  if (periodo === 'hoje') return diaEmSaoPaulo(new Date(t)) === diaEmSaoPaulo(agora);
  const dias = periodo === '7d' ? 7 : 30;
  return t >= agora.getTime() - dias * 24 * 60 * 60 * 1000;
}

/** Um disparo casa com TODOS os filtros ativos (AND)? */
export function disparoCorrespondeFiltros(
  disparo: DisparoFiltrável,
  nomeGrupo: string,
  f: FiltrosDisparos,
  agora: Date,
): boolean {
  if (f.tipo !== 'todos' && tipoDoDisparo(disparo) !== f.tipo) return false;
  if (f.status !== 'todos' && normalizarStatusDisparo(disparo.status) !== f.status) return false;
  if (f.sessao !== 'todas' && (disparo.instancia || '') !== f.sessao) return false;
  if (!disparoNoPeriodo(disparo.created_at, f.periodo, agora)) return false;
  const busca = textoBuscaDisparo(f.busca.trim());
  if (busca) {
    const noNome = textoBuscaDisparo(disparo.name).includes(busca);
    const noGrupo = textoBuscaDisparo(nomeGrupo).includes(busca);
    if (!noNome && !noGrupo) return false;
  }
  return true;
}

/**
 * Aplica os filtros sobre a lista já carregada: devolve os grupos com
 * os disparos filtrados (grupo sem nenhum disparo casando some) e os
 * totais para o contador ("N disparos"). Sem filtro ativo, devolve a
 * lista intacta.
 */
export function filtrarDisparos<T extends DisparoFiltrável, G extends GrupoFiltrável<T>>(
  campanhas: G[],
  f: FiltrosDisparos,
  agora: Date = new Date(),
): { grupos: G[]; totalDisparos: number; totalGeral: number } {
  const lista = campanhas || [];
  const totalGeral = lista.reduce((s, c) => s + (c.disparos?.length || 0), 0);
  if (!filtrosDisparosAtivos(f)) {
    return { grupos: lista, totalDisparos: totalGeral, totalGeral };
  }
  const grupos: G[] = [];
  let totalDisparos = 0;
  for (const c of lista) {
    const dentro = (c.disparos || []).filter((d) =>
      disparoCorrespondeFiltros(d, c.nome || '', f, agora),
    );
    if (dentro.length > 0) {
      grupos.push({ ...c, disparos: dentro } as G);
      totalDisparos += dentro.length;
    }
  }
  return { grupos, totalDisparos, totalGeral };
}

/** Ordenação canônica das sessões: as conhecidas primeiro, resto A–Z. */
function ordenarSessoes(achadas: Set<string>): string[] {
  const conhecidas = ['STK-1', 'STK-2', 'STK-3', 'STK-ADM'];
  return [
    ...conhecidas.filter((s) => achadas.has(s)),
    ...Array.from(achadas)
      .filter((s) => !conhecidas.includes(s))
      .sort(),
  ];
}

/**
 * Sessões presentes nos disparos carregados (opções do filtro de
 * sessão): as quatro conhecidas primeiro, na ordem do painel, e o
 * restante em ordem alfabética.
 */
export function sessoesDosDisparos<T extends DisparoFiltrável>(
  campanhas: Array<GrupoFiltrável<T>>,
): string[] {
  const achadas = new Set<string>();
  for (const c of campanhas || []) {
    for (const d of c.disparos || []) {
      const s = (d.instancia || '').trim();
      if (s) achadas.add(s);
    }
  }
  return ordenarSessoes(achadas);
}

/**
 * Sessões de uma lista PLANA de disparos (Visão Geral: cada linha de
 * bulk_campaigns é um disparo, sem grupo em volta) — mesmas opções e
 * mesma ordem de `sessoesDosDisparos`.
 */
export function sessoesDosDisparosFlat(
  disparos: Array<{ instancia?: string | null }>,
): string[] {
  const achadas = new Set<string>();
  for (const d of disparos || []) {
    const s = (d.instancia || '').trim();
    if (s) achadas.add(s);
  }
  return ordenarSessoes(achadas);
}
