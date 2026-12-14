/**
 * Lote GFAT (fase Lote, 2026-12-13) — leitura de MUITAS faturas de
 * uma vez, análise mês a mês.
 *
 * Puro e testável: montarAnaliseDeLeitura transforma (fatura lida +
 * ajustes do motor) na análise que será salva — os MESMOS padrões do
 * fluxo de uma fatura (título pela competência, custo corrigido nasce
 * igual ao atual, leitura guardada para o relatório). classificarLote
 * marca duplicidades e divergências ANTES de salvar qualquer coisa.
 */
import type { FaturaGfat } from "./fatura";
import type { AjusteGfat, GfatAnalise, SegmentoGfat } from "./tipos";

/** Segmento a partir da classe impressa (mesma régua da aba). */
export function segmentoDaClasse(classe: string | null): SegmentoGfat {
  const t = (classe ?? "").toLowerCase();
  if (t.includes("rural")) return "rural";
  if (t.includes("industrial")) return "industrial";
  if (t.includes("residencial")) return "residencial";
  if (t.includes("poder público") || t.includes("poder publico")) return "poder_publico";
  if (t.includes("filantr")) return "filantropico";
  if (t.includes("condom")) return "condominio";
  return "comercial";
}

/** Análise pronta para salvar a partir de UMA fatura lida. */
export function montarAnaliseDeLeitura(
  fatura: FaturaGfat,
  ajustes: AjusteGfat[],
): GfatAnalise {
  const total = fatura.valor_total ?? 0;
  return {
    titulo: fatura.competencia
      ? `GFAT — fatura ${fatura.competencia}`
      : "GFAT — leitura de fatura",
    segmento: segmentoDaClasse(fatura.classe_subclasse),
    distribuidora: fatura.distribuidora ?? undefined,
    uc: fatura.uc ?? undefined,
    competencias: fatura.competencia ? [fatura.competencia] : [],
    custo_atual_medio: total,
    custo_corrigido: total,
    ajustes,
    protocolo: { status: "Não protocolado" },
    leitura: fatura,
  };
}

/** Chave de identidade mensal de uma análise: UC + competência. */
export function chaveMensal(uc: string | null | undefined, competencia: string | null | undefined): string {
  return `${(uc ?? "").trim()}|${(competencia ?? "").trim()}`;
}

export interface ItemLote {
  fatura: FaturaGfat;
  ajustes: AjusteGfat[];
  avisos: string[];
  /** Seleção inicial sugerida (duplicado/divergente nasce desmarcado). */
  selecionado: boolean;
}

/**
 * Classifica os itens lidos de um lote contra as análises já salvas
 * e contra o próprio lote. Não salva nada — só marca.
 */
export function classificarLote(
  lidos: { fatura: FaturaGfat; ajustes: AjusteGfat[] }[],
  existentes: Pick<GfatAnalise, "uc" | "competencias">[],
): ItemLote[] {
  const chavesExistentes = new Set<string>();
  for (const a of existentes) {
    for (const c of a.competencias) chavesExistentes.add(chaveMensal(a.uc, c));
  }
  // UC majoritária do lote (a do primeiro item com UC, desempate pela moda)
  const contagem = new Map<string, number>();
  for (const l of lidos) {
    if (l.fatura.uc) contagem.set(l.fatura.uc, (contagem.get(l.fatura.uc) ?? 0) + 1);
  }
  let ucMajoritaria: string | null = null;
  let maior = 0;
  contagem.forEach((n, uc) => {
    if (n > maior) {
      maior = n;
      ucMajoritaria = uc;
    }
  });

  const vistosNoLote = new Set<string>();
  return lidos.map(({ fatura, ajustes }) => {
    const avisos: string[] = [];
    let selecionado = true;
    const chave = chaveMensal(fatura.uc, fatura.competencia);
    if (fatura.competencia) {
      if (vistosNoLote.has(chave)) {
        avisos.push("Competência repetida dentro do próprio lote.");
        selecionado = false;
      } else if (chavesExistentes.has(chave)) {
        avisos.push("Já existe análise salva desta UC nesta competência.");
        selecionado = false;
      }
      vistosNoLote.add(chave);
    } else {
      avisos.push("Competência não identificada na leitura — confira antes de salvar.");
      selecionado = false;
    }
    if (ucMajoritaria && fatura.uc && fatura.uc !== ucMajoritaria) {
      avisos.push(`UC diferente da maioria do lote (${ucMajoritaria}) — pode ser conta de outro cliente.`);
      selecionado = false;
    }
    return { fatura, ajustes, avisos, selecionado };
  });
}
