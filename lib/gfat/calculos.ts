/**
 * Cálculos puros do GFAT (base BASE_GFat.docx).
 *
 * CONVENÇÃO DE SINAL (a mesma da tabela da base):
 *   diferença do ajuste = valor_cobrado − valor_correto
 *   diferença POSITIVA = a distribuidora cobrou a mais → valor A
 *   RECUPERAR a favor do cliente. Diferença negativa = o cliente deve
 *   a diferença à concessionária.
 *
 * Fórmula geral da base:
 *   Valor_Ajustado  = (Medição_Correta × Tarifa_Correta) − Valor_Faturado
 *   Valor_Recuperar = Valor_Ajustado + Juros + Correção
 * (aqui o par cobrado/correto de cada ajuste já traz o Valor_Ajustado
 * como diferença, e a correção/juros entra na coluna própria).
 *
 * PROJETADO (fórmula da base, aba "Projeção futura"):
 *   Economia_mensal = Custo_atual_médio − Custo_corrigido
 *   Economia_futura (anual) = Economia_mensal × 12
 */
import type { AjusteGfat, GfatAnalise, GrupoGfatId } from "./tipos";
import { GRUPOS_GFAT } from "./catalogo";

function arredondar(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Diferença de um ajuste (R$): cobrado − correto. Positiva = a recuperar. */
export function diferencaAjuste(ajuste: AjusteGfat): number {
  return arredondar((ajuste.valor_cobrado || 0) - (ajuste.valor_correto || 0));
}

/**
 * Total RETROATIVO da análise: soma das diferenças de todos os ajustes
 * (é o somatório da coluna "Diferença (R$)" da tabela da base).
 */
export function totalRetroativo(ajustes: AjusteGfat[]): number {
  return arredondar(ajustes.reduce((s, a) => s + diferencaAjuste(a), 0));
}

/** Soma da coluna Correção/Juros de todos os ajustes (R$). */
export function totalCorrecaoJuros(ajustes: AjusteGfat[]): number {
  return arredondar(ajustes.reduce((s, a) => s + (a.correcao_juros || 0), 0));
}

/** Valor total a recuperar = retroativo + correção/juros (fórmula da base). */
export function totalRecuperar(ajustes: AjusteGfat[]): number {
  return arredondar(totalRetroativo(ajustes) + totalCorrecaoJuros(ajustes));
}

export interface TotalGrupo {
  /** Grupo 1–7, ou null para os ajustes não classificados. */
  grupo: GrupoGfatId | null;
  quantidade: number;
  /** Soma das diferenças do grupo (R$). */
  diferenca: number;
  /** Soma da correção/juros do grupo (R$). */
  correcaoJuros: number;
}

/**
 * Totais por grupo: sempre devolve os 7 grupos (mesmo zerados, na ordem
 * da base) e, ao final, a linha dos NÃO CLASSIFICADOS — só quando há
 * algum ajuste sem grupo.
 */
export function totaisPorGrupo(ajustes: AjusteGfat[]): TotalGrupo[] {
  const totais: TotalGrupo[] = GRUPOS_GFAT.map((g) => ({
    grupo: g.id,
    quantidade: 0,
    diferenca: 0,
    correcaoJuros: 0,
  }));
  const naoClassificado: TotalGrupo = {
    grupo: null,
    quantidade: 0,
    diferenca: 0,
    correcaoJuros: 0,
  };
  for (const ajuste of ajustes) {
    const alvo =
      ajuste.grupo === null
        ? naoClassificado
        : totais.find((t) => t.grupo === ajuste.grupo) ?? naoClassificado;
    alvo.quantidade += 1;
    alvo.diferenca = arredondar(alvo.diferenca + diferencaAjuste(ajuste));
    alvo.correcaoJuros = arredondar(alvo.correcaoJuros + (ajuste.correcao_juros || 0));
  }
  if (naoClassificado.quantidade > 0) totais.push(naoClassificado);
  return totais;
}

export interface EconomiaProjetada {
  /** Economia mensal (R$): custo atual médio − custo corrigido. */
  mensal: number;
  /** Economia mensal como % do custo atual médio (0 quando atual é 0). */
  percentual: number;
  /** Economia projetada em 12 meses (R$): mensal × 12. */
  anual: number;
}

/** Economia projetada da análise (seção "Projetado" da base). */
export function economiaProjetada(
  analise: Pick<GfatAnalise, "custo_atual_medio" | "custo_corrigido">
): EconomiaProjetada {
  const atual = analise.custo_atual_medio || 0;
  const corrigido = analise.custo_corrigido || 0;
  const mensal = arredondar(atual - corrigido);
  return {
    mensal,
    percentual: atual > 0 ? Math.round((mensal / atual) * 100 * 100) / 100 : 0,
    anual: arredondar(mensal * 12),
  };
}

/**
 * Custo atual médio sugerido a partir das faturas base (registros
 * legados da aba): média dos valores > 0 lançados. Sem fatura válida,
 * devolve null (nada a sugerir).
 */
export function custoMedioFaturasBase(valores: unknown[]): number | null {
  const validos = valores
    .map((v) => (typeof v === "number" ? v : Number(v)))
    .filter((v) => Number.isFinite(v) && v > 0);
  if (validos.length === 0) return null;
  return arredondar(validos.reduce((s, v) => s + v, 0) / validos.length);
}
