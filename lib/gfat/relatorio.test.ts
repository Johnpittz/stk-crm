import { describe, it, expect } from "vitest";
import { FATURA_GFAT_VAZIA, type FaturaGfat } from "./fatura";
import type { GfatAnalise } from "./tipos";
import { montarRelatorio, rotuloCompetencia } from "./relatorio";

const LEITURA_DEZ_2025: FaturaGfat = {
  ...FATURA_GFAT_VAZIA,
  distribuidora: "EQUATORIAL GOIAS DISTRIBUIDORA DE ENERGIA S/A",
  uc: "10021614960",
  titular: "REAL MERCEARIA E DISTRIBUIDORA DE BEBIDAS LTDA",
  competencia: "2025-12",
  classe_subclasse: "B3 COMERCIAL",
  grupo: "B",
  modalidade: "convencional",
  dias_periodo: 31,
  consumo_total_kwh: 3513,
  valor_iluminacao_publica: 15.8,
  valor_total: 103.54,
  valor_controverso: 532.11,
  itens_fatura: [
    { descricao: "ADC BANDEIRA AMARELA", quantidade_kwh: 30, preco_unitario: 0.020735, valor: 0.62 },
    { descricao: "ADC BANDEIRA VERMELHA", quantidade_kwh: 30, preco_unitario: 0.009441, valor: 0.28 },
    { descricao: "CONSUMO NÃO COMPENSADO", quantidade_kwh: 30, preco_unitario: 1.169735, valor: 35.09 },
    { descricao: "CONSUMO SCEE", quantidade_kwh: 3483, preco_unitario: 0.804075, valor: 2800.59 },
    { descricao: "INJEÇÃO SCEE - UC 10037085067 - GD I", quantidade_kwh: 3483, preco_unitario: 0.804075, valor: -2800.59 },
  ],
  itens_financeiros: [
    { descricao: "JUROS MORATÓRIA", valor: 20.7 },
    { descricao: "MULTA - 10/2025", valor: 31.05 },
  ],
  energia_compensada_kwh: 3483,
  uc_geradora: "10037085067",
  geracao_ciclo_kwh: 8103,
  excedente_recebido_kwh: 3646.35,
  saldo_creditos_kwh: 163.35,
  rateio_percentual: 45,
  debito_anterior_valor: 527.48,
  debito_anterior_referencia: "11/2025",
};

const ANALISE: GfatAnalise = {
  titulo: "GFAT — fatura 2025-12",
  segmento: "comercial",
  competencias: ["2025-12"],
  custo_atual_medio: 103.54,
  custo_corrigido: 103.54,
  ajustes: [],
  protocolo: { status: "Não protocolado" },
  leitura: LEITURA_DEZ_2025,
};

describe("rotuloCompetencia", () => {
  it("2025-12 vira dezembro de 2025", () => {
    expect(rotuloCompetencia("2025-12")).toBe("dezembro de 2025");
    expect(rotuloCompetencia(null)).toContain("não identificada");
  });
});

describe("montarRelatorio — fatura DEZ/2025 (paridade com o relatório de referência)", () => {
  const r = montarRelatorio(ANALISE, LEITURA_DEZ_2025);
  const tudo = JSON.stringify(r);

  it("título e KPIs no estilo do modelo", () => {
    expect(r.titulo).toBe("Relatório de análise da fatura de dezembro de 2025");
    const valores = r.kpis.map((k) => k.valor).join(" ");
    expect(valores).toContain("99,15%");
    expect(valores).toContain("103,54");
    expect(valores).toContain("49,98%");
  });

  it("conclusão combina compensação quase integral + juros/multa + sem erro da distribuidora", () => {
    expect(r.conclusao).toContain("99,15%");
    expect(r.conclusao).toContain("51,75");
    expect(r.conclusao).toContain("não há indício de erro");
  });

  it("seções esperadas existem", () => {
    const titulos = r.secoes.map((s) => s.titulo).join(" | ");
    expect(titulos).toContain("Leitura item a item");
    expect(titulos).toContain("Painel de índices");
    expect(titulos).toContain("SCEE e rateio");
    expect(titulos).toContain("Contrafactual sem GD");
    expect(titulos).toContain("Auditoria GFAT");
    expect(titulos).toContain("Itens financeiros");
    expect(titulos).toContain("Riscos e sensibilidades");
    expect(titulos).toContain("Recomendações");
    expect(titulos).toContain("Limitações");
    expect(titulos).toContain("Conclusão");
  });

  it("números-chave do modelo aparecem: contrafactual, economia, controverso, débito anterior", () => {
    expect(tudo).toContain("4.231,09");
    expect(tudo).toContain("4.179,30");
    expect(tudo).toContain("532,11");
    expect(tudo).toContain("527,48");
    expect(tudo).toContain("42,98%");
    expect(tudo).toContain("68,74%");
  });

  it("memória de cálculo vem preenchida", () => {
    expect(r.memoria.length).toBeGreaterThan(5);
    expect(r.memoria.map((m) => m.calculo).join(" ")).toContain("Contrafactual");
  });
});

describe("montarRelatorio — fatura sem GD com ajuste (caminho retroativo)", () => {
  it("conclusão destaca o valor a recuperar e a seção de auditoria lista o ajuste", () => {
    const leitura: FaturaGfat = {
      ...FATURA_GFAT_VAZIA,
      competencia: "2026-04",
      grupo: "B",
      consumo_total_kwh: 4670,
      dias_periodo: 30,
      valor_total: 6812.13,
      valor_iluminacao_publica: 80,
    };
    const analise: GfatAnalise = {
      ...ANALISE,
      competencias: ["2026-04"],
      custo_atual_medio: 6812.13,
      custo_corrigido: 6732.13,
      ajustes: [
        { grupo: 7, descricao: "Iluminação pública indevida", valor_cobrado: 80, valor_correto: 0 },
      ],
    };
    const r = montarRelatorio(analise, leitura);
    expect(r.conclusao).toContain("80,00");
    const auditoria = r.secoes.find((s) => s.titulo.includes("Auditoria"));
    expect(auditoria?.tabela?.linhas[0].celulas[0]).toContain("Iluminação pública");
    expect(r.secoes.map((s) => s.titulo).join(" ")).not.toContain("SCEE e rateio");
  });
});
