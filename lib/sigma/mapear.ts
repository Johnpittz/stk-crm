/**
 * Projeto Sigma × Solzi — regras puras (26/12/2026).
 *
 * Tudo aqui é testável sem rede/banco: o mapa situação→status, os
 * recortes do histórico de leituras e a sugestão de vínculo por nome.
 * Quem busca na API e grava no banco é lib/sigma/sincronizar.ts.
 */
import type { LeituraSolzi, SigmaLeitura, UsinaSolzi } from "./tipos";

/** Status que a aba Sigma Solar do CRM usa (mesmos rótulos da linha sigma). */
export type StatusSigma =
  | "Monitorando"
  | "Em instalação"
  | "Com falha"
  | "Parado"
  | "Desconhecido";

/**
 * Situação da Solzi → status do CRM:
 * gerando = operando normal; baixo = gerando abaixo do esperado (falha
 * de desempenho); parada = parou; o resto é estado sem leitura firme.
 */
const STATUS_DE_SITUACAO: Record<string, StatusSigma> = {
  gerando: "Monitorando",
  baixo: "Com falha",
  parada: "Parado",
  sem_leitura: "Desconhecido",
  sem_portal: "Desconhecido",
  sem_avaliacao: "Desconhecido",
  inconclusiva: "Desconhecido",
};

export function statusDeSituacao(situacao: string | null | undefined): StatusSigma {
  if (!situacao) return "Desconhecido";
  return STATUS_DE_SITUACAO[situacao] ?? "Desconhecido";
}

/**
 * Prioridade de atenção para ordenar a grade do painel Sigma:
 * parada primeiro, depois gerando abaixo do esperado, depois as sem
 * leitura firme e por último as gerando normalmente.
 */
const PRIORIDADE_SITUACAO: Record<string, number> = {
  parada: 0,
  baixo: 1,
  sem_leitura: 2,
  sem_portal: 2,
  inconclusiva: 2,
  sem_avaliacao: 3,
  gerando: 4,
};

export function prioridadeSituacao(situacao: string | null | undefined): number {
  if (!situacao) return 3;
  return PRIORIDADE_SITUACAO[situacao] ?? 3;
}

/** Ordena as usinas por atenção (quem precisa primeiro) e desempata pelo nome. */
export function ordenarPorAtencao<T extends { situacao: string | null; nome: string }>(
  usinas: T[]
): T[] {
  return [...usinas].sort(
    (a, b) =>
      prioridadeSituacao(a.situacao) - prioridadeSituacao(b.situacao) ||
      a.nome.localeCompare(b.nome)
  );
}

/** Campos mínimos de um cliente para montar a linha que o diferencia de homônimos. */
export interface ClienteDiferencial {
  cnpj_cpf?: string | null;
  telefone?: string | null;
  celular?: string | null;
  whatsapp?: string | null;
  cidade?: string | null;
  estado?: string | null;
  created_at?: string | null;
}

/** Formata CPF (11 dígitos) ou CNPJ (14) para leitura; outro formato volta como veio. */
export function formatarDocumento(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const d = valor.replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14)
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return valor;
}

/** Formata telefone brasileiro: tira o 55 do começo e põe DDD entre parênteses. */
export function formatarTelefoneBR(valor: string | null | undefined): string | null {
  if (!valor) return null;
  let d = valor.replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return valor;
}

/**
 * Linha curta que diferencia um cliente de um homônimo na busca de
 * vínculo (pedido do João, 28/12/2026: dois cadastros "Michele
 * Swistalski" idênticos na lista). Usa o que o cadastro tiver —
 * documento, telefone, cidade — e sempre a data do cadastro; quando
 * não há documento nem telefone, diz isso explicitamente.
 */
export function diferencialCliente(c: ClienteDiferencial): string {
  const partes: string[] = [];
  const doc = formatarDocumento(c.cnpj_cpf);
  const tel = formatarTelefoneBR(c.telefone ?? c.celular ?? c.whatsapp);
  if (doc) partes.push(doc);
  if (tel) partes.push(tel);
  if (!doc && !tel) partes.push("sem CPF nem telefone no cadastro");
  if (c.cidade) partes.push(c.estado ? `${c.cidade}/${c.estado}` : c.cidade);
  if (c.created_at) {
    const [a, m, d] = c.created_at.slice(0, 10).split("-");
    if (a && m && d) partes.push(`desde ${d}/${m}/${a}`);
  }
  return partes.join(" · ");
}

/** Linha de sigma_usinas a partir da usina da API (sem vínculo/observações: são do CRM). */
export function linhaUsinaDaApi(u: UsinaSolzi, sincronizadoEm: string) {
  return {
    solzi_usina_id: u.id,
    solzi_cliente_id: u.cliente_id ?? null,
    nome: u.nome,
    cidade: u.cidade ?? null,
    estado: u.estado ?? null,
    potencia_kwp: u.potencia_kwp ?? null,
    inicio_operacao: u.inicio_operacao ?? null,
    situacao: u.situacao ?? null,
    ultima_leitura_data: u.ultima_leitura?.data ?? null,
    ultima_leitura_kwh: u.ultima_leitura?.energia_kwh ?? null,
    sincronizado_em: sincronizadoEm,
  };
}

/** Total de kWh de um mês (anoMes = "AAAA-MM") a partir das leituras. */
export function totalDoMes(
  leituras: Pick<SigmaLeitura, "data" | "energia_kwh">[],
  anoMes: string
): number {
  let total = 0;
  for (const l of leituras) {
    if (l.data.startsWith(anoMes)) total += Number(l.energia_kwh) || 0;
  }
  return Math.round(total * 100) / 100;
}

/** Últimos N dias com leitura, do mais recente para o mais antigo. */
export function ultimosDias<T extends { data: string }>(leituras: T[], n: number): T[] {
  return [...leituras]
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0))
    .slice(0, n);
}

/** Janela de busca das leituras: últimos `dias` dias até hoje (datas AAAA-MM-DD). */
export function janelaLeituras(hoje: Date, dias: number): { de: string; ate: string } {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const ate = new Date(hoje);
  const de = new Date(hoje);
  de.setDate(de.getDate() - (dias - 1));
  return { de: fmt(de), ate: fmt(ate) };
}

function normalizarNome(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sugestão de vínculo: o nome da usina na Solzi costuma carregar o nome
 * do cliente ("Galbier - Sede", "PIRINEUS- MARCELO"). Combina quando uma
 * palavra significativa (4+ letras) de um nome aparece no outro.
 * É só sugestão visual — quem vincula é a pessoa, na aba.
 */
export function nomesCombinam(nomeUsina: string, nomeCliente: string): boolean {
  const a = normalizarNome(nomeUsina);
  const b = normalizarNome(nomeCliente);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const palavras = (s: string) => s.split(" ").filter((p) => p.length >= 4);
  const pa = palavras(a);
  const pb = new Set(palavras(b));
  return pa.some((p) => pb.has(p));
}

/** Leituras da API → linhas de sigma_leituras (descarta dia inválido). */
export function linhasLeiturasDaApi(
  solziUsinaId: string,
  leituras: LeituraSolzi[]
): SigmaLeitura[] {
  const linhas: SigmaLeitura[] = [];
  for (const l of leituras) {
    if (!l.data || typeof l.energia_kwh !== "number") continue;
    linhas.push({
      solzi_usina_id: solziUsinaId,
      data: l.data,
      energia_kwh: l.energia_kwh,
    });
  }
  return linhas;
}
