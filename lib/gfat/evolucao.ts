/**
 * Evolução mês a mês do GFAT (fase Lote, 2026-12-13).
 *
 * A partir das análises SALVAS que guardam a leitura, monta a série
 * mensal por UC: é a visão de acompanhamento que antes só existia no
 * relatório manual (compensação, saldo e juros/multa ao longo dos
 * meses). Só entram análises com leitura e UC; grupo aparece com 2+
 * meses. Números via motor de gestão — nada é relido nem estimado.
 */
import { analisarGestao } from "./gestao";
import { totalRecuperar } from "./calculos";
import type { GfatAnalise } from "./tipos";

export interface LinhaEvolucao {
  competencia: string;
  consumo_kwh: number | null;
  valor_total: number | null;
  compensacao_pct: number | null;
  saldo_creditos_kwh: number | null;
  juros_multa: number | null;
  retroativo: number;
}

export interface GrupoEvolucao {
  uc: string;
  linhas: LinhaEvolucao[];
}

export function montarEvolucao(analises: GfatAnalise[]): GrupoEvolucao[] {
  const porUc = new Map<string, LinhaEvolucao[]>();
  for (const a of analises) {
    const leitura = a.leitura;
    if (!leitura || !a.uc) continue;
    const competencia = leitura.competencia ?? a.competencias[0];
    if (!competencia) continue;
    const g = analisarGestao(leitura);
    const linha: LinhaEvolucao = {
      competencia,
      consumo_kwh: leitura.consumo_total_kwh,
      valor_total: leitura.valor_total,
      compensacao_pct: g.compensacao_pct,
      saldo_creditos_kwh: leitura.saldo_creditos_kwh,
      juros_multa: g.juros_multa,
      retroativo: totalRecuperar(a.ajustes),
    };
    const lista = porUc.get(a.uc) ?? [];
    lista.push(linha);
    porUc.set(a.uc, lista);
  }
  const grupos: GrupoEvolucao[] = [];
  porUc.forEach((linhas, uc) => {
    if (linhas.length < 2) return;
    linhas.sort((x: LinhaEvolucao, y: LinhaEvolucao) =>
      x.competencia.localeCompare(y.competencia),
    );
    grupos.push({ uc, linhas });
  });
  return grupos.sort((a, b) => a.uc.localeCompare(b.uc));
}
