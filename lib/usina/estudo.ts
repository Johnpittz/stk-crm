/**
 * 25/11/2026 — Fase1: persistência do ESTUDO de usina.
 *
 * O estudo mora DENTRO da coluna `clientes.usina` (JSON que a AXS consome:
 * { CRI, usina, potencia }). Acrescentamos a chave `estudo` sem migration.
 * Testado em lib/usina/estudo.test.ts.
 */

/** Simulação de financiamento genérico gravada junto do estudo (bloco 2). */
export interface FinanciamentoEstudo {
  valorFinanciadoR: number;
  /** taxa de juros ao mês, em %. */
  taxaMesPct: number;
  prazoMeses: number;
  carenciaMeses: number;
  /** parcela calculada por lib/usina/financiamento (tabela Price). */
  parcelaR: number;
}

export interface EstudoUsina {
  geradoEm: string;
  consumoMensalKwh: number;
  tarifaRpkwh: number;
  metaPct: number;
  modulo: { marca: string; modelo: string; wp: number };
  inversor?: { marca: string; modelo: string; kw: number } | null;
  /**
   * PREÇO EFETIVO do pacote (base + extras) — é o que alimenta payback,
   * PDF e funil. Desde o bloco 1 (11/12/2026) a base pode vir da tabela
   * sugerida (lib/usina/precos) quando o vendedor não digita o valor.
   */
  precoKitR?: number | null;
  /** base usada no preço efetivo (manual ou sugerida), sem os extras. */
  precoBaseR?: number | null;
  /** preço que a tabela sugeriu para a potência (comparação na tela). */
  precoSugeridoR?: number | null;
  /** de onde veio a base: digitada pelo vendedor ou tabela sugerida. */
  precoOrigem?: "manual" | "sugerido" | null;
  /** extras somados (instalação/estrutura/homologação), em R$. */
  extrasR?: number | null;
  /** simulação de financiamento, quando o vendedor preencheu (bloco 2). */
  financiamento?: FinanciamentoEstudo | null;
  /** vendedor responsável (nome/contato) — vai para a proposta (bloco 3). */
  vendedorNome?: string | null;
  vendedorContato?: string | null;
  observacao?: string;
  resultado: {
    kwpNecessario: number;
    kwpInstalado: number;
    numPaineis: number;
    geracaoMensalKwh: number;
    cobrePct: number;
    economiaMensalR: number;
    economiaAnualR: number;
    paybackAnos: number | null;
    co2EvitadoTons: number;
    areaM2: number;
  };
}

/** Lê o JSON atual da coluna usina (tolerante a vazio/corrompido). */
function parseAtual(valor: string | null | undefined): Record<string, unknown> {
  if (!valor) return {};
  try {
    const obj = JSON.parse(valor);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? (obj as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Merge: preserva CRI/usina/potencia (e QUALQUER outra chave já gravada)
 * e grava/atualiza `estudo`.
 */
export function gravarEstudo(valorUsinaAtual: string | null | undefined, estudo: EstudoUsina): string {
  return JSON.stringify({ ...parseAtual(valorUsinaAtual), estudo });
}

/** Lê o estudo gravado; null quando não existe/inválido. */
export function parseEstudo(valorUsina: string | null | undefined): EstudoUsina | null {
  const bruto = parseAtual(valorUsina)["estudo"];
  if (!bruto || typeof bruto !== "object") return null;
  return bruto as EstudoUsina;
}
