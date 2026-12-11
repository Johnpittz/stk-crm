/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 1: PREÇO QUE FECHA A CONTA.
 *
 * ⚠️ TABELA PLACEHOLDER: os valores abaixo são um ponto de partida
 * editável, NÃO a tabela real do fornecedor. Quando o João passar a
 * tabela real (faixas de kWp ou planilha), é só trocar os números de
 * FAIXAS_PRECO_KWP — todo o resto (tela, PDF, payback, funil) continua
 * igual, porque todos leem o preço daqui.
 *
 * Regra de precedência (decisão do desenho aprovado):
 *   preço manual do vendedor (quando preenchido) > preço sugerido.
 * Extras (instalação/estrutura/homologação) somam por cima da base.
 */

export interface FaixaPreco {
  /** limite superior da faixa, em kWp (Infinity = sem limite). */
  ateKwp: number;
  /** preço por kWp dentro da faixa, em R$. */
  precoPorKwpR: number;
}

/** Tabela padrão editável — PLACEHOLDER até a tabela real do fornecedor. */
export const FAIXAS_PRECO_KWP: FaixaPreco[] = [
  { ateKwp: 3, precoPorKwpR: 5200 },
  { ateKwp: 6, precoPorKwpR: 4600 },
  { ateKwp: 10, precoPorKwpR: 4100 },
  { ateKwp: 20, precoPorKwpR: 3700 },
  { ateKwp: Infinity, precoPorKwpR: 3300 },
];

/** R$/kWp da faixa em que o sistema cai; 0 se a potência for inválida. */
export function precoPorKwp(kwpInstalado: number): number {
  const kwp = Number(kwpInstalado);
  if (!(kwp > 0)) return 0;
  const faixa = FAIXAS_PRECO_KWP.find((f) => kwp <= f.ateKwp);
  return faixa ? faixa.precoPorKwpR : 0;
}

/** Preço sugerido do pacote para a potência instalada (R$, 2 casas). */
export function precoSugerido(kwpInstalado: number): number {
  const kwp = Number(kwpInstalado);
  if (!(kwp > 0)) return 0;
  return Math.round(kwp * precoPorKwp(kwp) * 100) / 100;
}

export interface PrecoResolvido {
  /** base usada: manual quando preenchido, senão o sugerido da tabela. */
  baseR: number;
  /** preço que a tabela sugeriu (para exibir "sugerido: R$ X"). */
  sugeridoR: number;
  /** extras somados (instalação/estrutura/homologação). */
  extrasR: number;
  /** base + extras — é o valor que vai para payback, PDF e funil. */
  totalR: number;
  /** de onde veio a base: "manual" | "sugerido" | null (sem preço). */
  origem: "manual" | "sugerido" | null;
}

export function resolverPreco(entrada: {
  kwpInstalado: number;
  precoManualR?: number | null;
  extrasR?: number | null;
}): PrecoResolvido {
  const sugeridoR = precoSugerido(entrada.kwpInstalado);
  const manual = Number(entrada.precoManualR ?? 0);
  const extrasR = Math.max(0, Number(entrada.extrasR ?? 0) || 0);
  const temManual = manual > 0;
  const baseR = temManual ? manual : sugeridoR;
  return {
    baseR,
    sugeridoR,
    extrasR,
    totalR: Math.round((baseR + extrasR) * 100) / 100,
    origem: temManual ? "manual" : baseR > 0 ? "sugerido" : null,
  };
}
