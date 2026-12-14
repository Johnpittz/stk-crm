import { describe, it, expect } from "vitest";
import { FATURA_GFAT_VAZIA, type FaturaGfat } from "./fatura";
import type { GfatAnalise } from "./tipos";
import { classificarLote, montarAnaliseDeLeitura, segmentoDaClasse } from "./lote";
import { montarEvolucao } from "./evolucao";

function fatura(parcial: Partial<FaturaGfat>): FaturaGfat {
  return { ...FATURA_GFAT_VAZIA, ...parcial };
}

describe("montarAnaliseDeLeitura", () => {
  it("monta a análise mensal com leitura guardada e custo corrigido = atual", () => {
    const f = fatura({
      competencia: "2025-12",
      uc: "10021614960",
      classe_subclasse: "B3 COMERCIAL",
      distribuidora: "EQUATORIAL GOIAS",
      valor_total: 103.54,
    });
    const a = montarAnaliseDeLeitura(f, []);
    expect(a.titulo).toBe("GFAT — fatura 2025-12");
    expect(a.segmento).toBe("comercial");
    expect(a.competencias).toEqual(["2025-12"]);
    expect(a.custo_atual_medio).toBe(103.54);
    expect(a.custo_corrigido).toBe(103.54);
    expect(a.leitura).toBe(f);
  });

  it("segmentoDaClasse cobre as classes principais", () => {
    expect(segmentoDaClasse("B2 RURAL")).toBe("rural");
    expect(segmentoDaClasse("A4 INDUSTRIAL")).toBe("industrial");
    expect(segmentoDaClasse(null)).toBe("comercial");
  });
});

describe("classificarLote", () => {
  const lidos = [
    { fatura: fatura({ uc: "UC1", competencia: "2025-10", valor_total: 100 }), ajustes: [] },
    { fatura: fatura({ uc: "UC1", competencia: "2025-11", valor_total: 110 }), ajustes: [] },
    { fatura: fatura({ uc: "UC1", competencia: "2025-11", valor_total: 110 }), ajustes: [] },
    { fatura: fatura({ uc: "UC2", competencia: "2025-11", valor_total: 90 }), ajustes: [] },
    { fatura: fatura({ uc: "UC1", competencia: "2025-09", valor_total: 95 }), ajustes: [] },
  ];
  const existentes: Pick<GfatAnalise, "uc" | "competencias">[] = [
    { uc: "UC1", competencias: ["2025-09"] },
  ];
  const itens = classificarLote(lidos, existentes);

  it("itens limpos nascem selecionados", () => {
    expect(itens[0].selecionado).toBe(true);
    expect(itens[0].avisos).toEqual([]);
    expect(itens[1].selecionado).toBe(true);
  });

  it("repetida no lote nasce desmarcada com aviso", () => {
    expect(itens[2].selecionado).toBe(false);
    expect(itens[2].avisos.join(" ")).toContain("repetida");
  });

  it("UC divergente da maioria nasce desmarcada com aviso", () => {
    expect(itens[3].selecionado).toBe(false);
    expect(itens[3].avisos.join(" ")).toContain("UC diferente");
  });

  it("competência já salva nasce desmarcada com aviso", () => {
    expect(itens[4].selecionado).toBe(false);
    expect(itens[4].avisos.join(" ")).toContain("Já existe análise salva");
  });
});

describe("montarEvolucao", () => {
  function analise(uc: string, comp: string, parcial: Partial<FaturaGfat>): GfatAnalise {
    const f = fatura({ uc, competencia: comp, ...parcial });
    return { ...montarAnaliseDeLeitura(f, []), uc };
  }

  it("agrupa por UC, ordena por mês e exige 2+ meses", () => {
    const grupos = montarEvolucao([
      analise("UC1", "2025-12", { consumo_total_kwh: 3513, valor_total: 103.54 }),
      analise("UC1", "2025-11", { consumo_total_kwh: 3400, valor_total: 527.48 }),
      analise("UC2", "2025-11", { consumo_total_kwh: 900, valor_total: 300 }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].uc).toBe("UC1");
    expect(grupos[0].linhas.map((l) => l.competencia)).toEqual(["2025-11", "2025-12"]);
    expect(grupos[0].linhas[1].consumo_kwh).toBe(3513);
  });

  it("análise sem leitura fica fora da série", () => {
    const semLeitura: GfatAnalise = {
      titulo: "manual",
      segmento: "comercial",
      uc: "UC1",
      competencias: ["2025-10"],
      custo_atual_medio: 100,
      custo_corrigido: 100,
      ajustes: [],
      protocolo: { status: "Não protocolado" },
    };
    const grupos = montarEvolucao([
      semLeitura,
      analise("UC1", "2025-11", { consumo_total_kwh: 100, valor_total: 50 }),
    ]);
    expect(grupos).toEqual([]);
  });
});
