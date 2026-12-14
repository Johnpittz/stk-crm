import { describe, it, expect } from "vitest";
import { FATURA_GFAT_VAZIA, type FaturaGfat } from "./fatura";
import { analisarGestao } from "./gestao";

/**
 * Fixture = fatura REAL DEZ/2025 (Equatorial GO, UC 10021614960,
 * Real Mercearia) com GD/SCEE. Os esperados são os números do
 * relatório manual de referência da sócia para a MESMA fatura —
 * o motor tem que reproduzi-los a partir dos campos lidos.
 */
const FATURA_DEZ_2025: FaturaGfat = {
  ...FATURA_GFAT_VAZIA,
  distribuidora: "EQUATORIAL GOIAS DISTRIBUIDORA DE ENERGIA S/A",
  uc: "10021614960",
  titular: "REAL MERCEARIA E DISTRIBUIDORA DE BEBIDAS LTDA",
  competencia: "2025-12",
  classe_subclasse: "B3 COMERCIAL OU SERVIÇOS E OUTRAS ATIVIDADES - COMERCIAL",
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
  energia_injetada_kwh: 3483,
  energia_compensada_kwh: 3483,
  uc_geradora: "10037085067",
  geracao_ciclo_kwh: 8103,
  excedente_recebido_kwh: 3646.35,
  saldo_creditos_kwh: 163.35,
  saldo_expirar_30_kwh: 0,
  saldo_expirar_60_kwh: 0,
  rateio_percentual: 45,
  debito_anterior_valor: 527.48,
  debito_anterior_referencia: "11/2025",
};

describe("analisarGestao — fatura DEZ/2025 com GD (números do relatório de referência)", () => {
  const g = analisarGestao(FATURA_DEZ_2025);

  it("índices básicos batem", () => {
    expect(g.consumo_dia_kwh!).toBeCloseTo(113.32, 2);
    expect(g.potencia_media_kw!).toBeCloseTo(4.72, 2);
    expect(g.subtotal_fornecimento!).toBeCloseTo(35.99, 2);
    expect(g.fornecimento_mais_ip!).toBeCloseTo(51.79, 2);
  });

  it("composição do total bate (34,76 / 15,26 / 49,98)", () => {
    expect(g.composicao!.fornecimento_pct).toBeCloseTo(34.76, 1);
    expect(g.composicao!.ip_pct).toBeCloseTo(15.26, 1);
    expect(g.composicao!.financeiros_pct).toBeCloseTo(49.98, 1);
  });

  it("custos por kWh batem (0,02947 com financeiros; 0,01474 sem)", () => {
    expect(g.custo_efetivo_kwh!).toBeCloseTo(0.02947, 4);
    expect(g.custo_sem_financeiros_kwh!).toBeCloseTo(0.01474, 4);
    expect(g.juros_multa!).toBeCloseTo(51.75, 2);
    expect(g.financeiros_sobre_energia_pct!).toBeCloseTo(99.92, 1);
  });

  it("compensação SCEE bate (99,15%; saldo 4,65% = 1,44 dia)", () => {
    expect(g.compensacao_pct!).toBeCloseTo(99.15, 2);
    expect(g.nao_compensado_kwh!).toBeCloseTo(30, 2);
    expect(g.excedente_sobre_consumo_pct!).toBeCloseTo(103.8, 1);
    expect(g.saldo_sobre_consumo_pct!).toBeCloseTo(4.65, 2);
    expect(g.saldo_dias!).toBeCloseTo(1.44, 2);
  });

  it("rateio e margem batem (mínimo 42,98%; geração mínima 7.740; margem 363)", () => {
    expect(g.rateio_minimo_pct!).toBeCloseTo(42.98, 2);
    expect(g.geracao_minima_kwh!).toBeCloseTo(7740, 0);
    expect(g.margem_geracao_kwh!).toBeCloseTo(363, 0);
  });

  it("tarifas e valor do saldo batem (crédito = 68,74% da cheia; saldo R$ 131,35–196,01)", () => {
    expect(g.credito_vs_cheia_pct!).toBeCloseTo(68.74, 2);
    expect(g.saldo_valor_min!).toBeCloseTo(131.35, 1);
    expect(g.saldo_valor_max!).toBeCloseTo(196.01, 1);
  });

  it("contrafactual sem GD bate (≈ R$ 4.231,09; economia ≈ R$ 4.179,30 = 98,78%)", () => {
    expect(g.contrafactual_sem_gd!).toBeCloseTo(4231.09, 0);
    expect(g.economia_gd!).toBeCloseTo(4179.3, 0);
    expect(g.economia_gd_pct!).toBeCloseTo(98.78, 1);
  });

  it("memória de cálculo registra as fórmulas principais", () => {
    const textos = g.memoria.map((m) => m.calculo).join(" | ");
    expect(textos).toContain("Compensação do consumo");
    expect(textos).toContain("Contrafactual sem créditos");
    expect(textos).toContain("Rateio mínimo teórico");
  });
});

describe("analisarGestao — fatura SEM GD e fatura vazia", () => {
  it("sem compensação: índices GD e contrafactual ficam null (nunca chute)", () => {
    const f: FaturaGfat = {
      ...FATURA_GFAT_VAZIA,
      consumo_total_kwh: 4670,
      dias_periodo: 30,
      valor_total: 6812.13,
      valor_iluminacao_publica: 80,
      itens_fatura: [
        { descricao: "CONSUMO", quantidade_kwh: 4670, preco_unitario: 1.125925, valor: 5258.07 },
      ],
    };
    const g = analisarGestao(f);
    expect(g.compensacao_pct).toBeNull();
    expect(g.contrafactual_sem_gd).toBeNull();
    expect(g.economia_gd).toBeNull();
    expect(g.consumo_dia_kwh!).toBeCloseTo(155.67, 2);
  });

  it("fatura vazia: tem_dados false e tudo null", () => {
    const g = analisarGestao(FATURA_GFAT_VAZIA);
    expect(g.tem_dados).toBe(false);
    expect(g.consumo_dia_kwh).toBeNull();
    expect(g.memoria).toEqual([]);
  });
});
