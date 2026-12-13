/**
 * Motor de regras do GFAT (13/12/2026) — regras SOMENTE da base GFAT.
 * Para cada regra: dispara / não dispara / vira SINAL (conferência
 * manual, sem valor) em vez de AJUSTE (quantificado).
 */
import { describe, it, expect } from "vitest";
import { analisarFaturaGfat } from "./analisar";
import { FATURA_GFAT_VAZIA, type FaturaGfat } from "./fatura";

function fatura(patch: Partial<FaturaGfat>): FaturaGfat {
  return { ...FATURA_GFAT_VAZIA, ...patch };
}

describe("Grupo 7 — iluminação pública", () => {
  it("rural pagando IP vira AJUSTE (correto = 0)", () => {
    const r = analisarFaturaGfat(
      fatura({ classe_subclasse: "B2 — Rural", grupo: "B", valor_iluminacao_publica: 42 })
    );
    expect(r.ajustes).toHaveLength(1);
    expect(r.ajustes[0]).toMatchObject({ grupo: 7, valor_cobrado: 42, valor_correto: 0 });
  });

  it("industrial e filantrópico pagando IP viram AJUSTE", () => {
    for (const classe of ["A4 — Industrial", "B3 — Filantrópico"]) {
      const r = analisarFaturaGfat(fatura({ classe_subclasse: classe, valor_iluminacao_publica: 10 }));
      expect(r.ajustes).toHaveLength(1);
      expect(r.ajustes[0].grupo).toBe(7);
    }
  });

  it("poder público com titular que NÃO é prefeitura vira AJUSTE", () => {
    const r = analisarFaturaGfat(
      fatura({
        classe_subclasse: "B4 — Poder Público",
        titular: "Fundação Estadual de Ensino",
        valor_iluminacao_publica: 90,
      })
    );
    expect(r.ajustes).toHaveLength(1);
    expect(r.ajustes[0]).toMatchObject({ grupo: 7, valor_cobrado: 90, valor_correto: 0 });
  });

  it("poder público da PREFEITURA pagando IP: nada (cobrança é a regra)", () => {
    const r = analisarFaturaGfat(
      fatura({
        classe_subclasse: "B4 — Poder Público",
        titular: "Prefeitura Municipal de Goiânia",
        valor_iluminacao_publica: 90,
      })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.filter((s) => s.grupo === 7)).toHaveLength(0);
  });

  it("poder público SEM titular lido vira SINAL, não ajuste", () => {
    const r = analisarFaturaGfat(
      fatura({ classe_subclasse: "B4 — Poder Público", titular: null, valor_iluminacao_publica: 90 })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.some((s) => s.grupo === 7)).toBe(true);
  });

  it("comercial pagando IP (CIP normal): nada", () => {
    const r = analisarFaturaGfat(
      fatura({ classe_subclasse: "B3 — Comercial", grupo: "B", valor_iluminacao_publica: 25 })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.filter((s) => s.grupo === 7 && /iluminação/i.test(s.titulo))).toHaveLength(0);
  });

  it("sem IP cobrada, nada", () => {
    const r = analisarFaturaGfat(fatura({ classe_subclasse: "B2 — Rural", valor_iluminacao_publica: 0 }));
    expect(r.ajustes).toHaveLength(0);
  });
});

describe("Grupo 1 — energia reativa", () => {
  it("Grupo B com reativo cobrado vira AJUSTE (correto = 0)", () => {
    const r = analisarFaturaGfat(fatura({ grupo: "B", valor_reativo_cobrado: 61.2 }));
    expect(r.ajustes).toHaveLength(1);
    expect(r.ajustes[0]).toMatchObject({ grupo: 1, valor_cobrado: 61.2, valor_correto: 0 });
  });

  it("Grupo B OPTANTE com reativo vira SINAL (optante paga)", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "B", classe_subclasse: "B3 — Comercial (B optante)", valor_reativo_cobrado: 61.2 })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.some((s) => s.grupo === 1)).toBe(true);
  });

  it("Grupo A com FP < 0,92 e reativo vira SINAL projetado, sem ajuste", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "A", fator_potencia: 0.87, valor_reativo_cobrado: 300 })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.some((s) => s.grupo === 1 && /0,92/.test(s.titulo))).toBe(true);
  });

  it("Grupo A com FP ≥ 0,92: nada", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "A", fator_potencia: 0.95, valor_reativo_cobrado: 300 })
    );
    expect(r.sinais.filter((s) => s.grupo === 1)).toHaveLength(0);
  });

  it("sem reativo cobrado, nada", () => {
    const r = analisarFaturaGfat(fatura({ grupo: "B", valor_reativo_cobrado: null }));
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais).toHaveLength(0);
  });
});

describe("Grupo 5 — período de faturamento", () => {
  it("40 dias vira SINAL com a conta proporcional na descrição", () => {
    const r = analisarFaturaGfat(fatura({ dias_periodo: 40, valor_total: 4000 }));
    expect(r.ajustes).toHaveLength(0);
    const sinal = r.sinais.find((s) => s.grupo === 5);
    expect(sinal).toBeTruthy();
    expect(sinal!.descricao).toContain("3.000"); // 4000 × 30/40
  });

  it("20 dias também vira SINAL; 30 dias (e faixa 26–34) não", () => {
    expect(analisarFaturaGfat(fatura({ dias_periodo: 20 })).sinais.some((s) => s.grupo === 5)).toBe(true);
    expect(analisarFaturaGfat(fatura({ dias_periodo: 30 })).sinais.some((s) => s.grupo === 5)).toBe(false);
    expect(analisarFaturaGfat(fatura({ dias_periodo: 26 })).sinais.some((s) => s.grupo === 5)).toBe(false);
    expect(analisarFaturaGfat(fatura({ dias_periodo: 34 })).sinais.some((s) => s.grupo === 5)).toBe(false);
  });
});

describe("Grupo 2 — demanda", () => {
  it("registrada < contratada vira SINAL com a economia % da fórmula da base", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "A", demanda_contratada_kw: 500, demanda_registrada_kw: 400 })
    );
    expect(r.ajustes).toHaveLength(0);
    const sinal = r.sinais.find((s) => s.grupo === 2);
    expect(sinal).toBeTruthy();
    expect(sinal!.descricao).toContain("20%"); // (500−400)/500 × 100
  });

  it("registrada > contratada × 1,05 vira SINAL de ultrapassagem", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "A", demanda_contratada_kw: 500, demanda_registrada_kw: 560 })
    );
    expect(r.sinais.some((s) => s.grupo === 2 && /ultrapassagem/i.test(s.titulo))).toBe(true);
  });

  it("registrada dentro da tolerância (≤ 5% acima): nada", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "A", demanda_contratada_kw: 500, demanda_registrada_kw: 520 })
    );
    expect(r.sinais.filter((s) => s.grupo === 2)).toHaveLength(0);
  });

  it("sem um dos dois valores de demanda: nada", () => {
    const r = analisarFaturaGfat(fatura({ grupo: "A", demanda_contratada_kw: 500 }));
    expect(r.sinais.filter((s) => s.grupo === 2)).toHaveLength(0);
  });
});

describe("Grupo 3 — bandeira, GD e modalidade", () => {
  it("bandeira cobrada vira SINAL de conferência (nunca ajuste)", () => {
    const r = analisarFaturaGfat(
      fatura({ bandeira_cobrada: "Amarela", valor_bandeira_cobrado: 55 })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.some((s) => s.grupo === 3 && /bandeira/i.test(s.titulo))).toBe(true);
  });

  it("sem bandeira informada e sem valor: nada", () => {
    const r = analisarFaturaGfat(fatura({}));
    expect(r.sinais).toHaveLength(0);
  });

  it("GD com compensada e Fio B vira SINAL", () => {
    const r = analisarFaturaGfat(
      fatura({ energia_compensada_kwh: 800, valor_fio_b: 72 })
    );
    expect(r.ajustes).toHaveLength(0);
    expect(r.sinais.some((s) => /Fio B/.test(s.titulo))).toBe(true);
  });

  it("GD sem Fio B cobrado: nada", () => {
    const r = analisarFaturaGfat(fatura({ energia_compensada_kwh: 800, valor_fio_b: 0 }));
    expect(r.sinais.filter((s) => /Fio B/.test(s.titulo))).toHaveLength(0);
  });

  it("Grupo A com ponta e fora-ponta vira SINAL Verde × Azul", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "A", consumo_ponta_kwh: 900, consumo_fora_ponta_kwh: 8000 })
    );
    expect(r.sinais.some((s) => /Verde × Azul/.test(s.titulo))).toBe(true);
  });

  it("Grupo B com ponta/fora-ponta: sem sinal de modalidade", () => {
    const r = analisarFaturaGfat(
      fatura({ grupo: "B", consumo_ponta_kwh: 900, consumo_fora_ponta_kwh: 8000 })
    );
    expect(r.sinais.filter((s) => /Verde/.test(s.titulo))).toHaveLength(0);
  });
});

describe("Grupo 7 — serviços genéricos", () => {
  it("'serviços diversos' e religação viram SINAL por item (não ajuste)", () => {
    const r = analisarFaturaGfat(
      fatura({
        itens_servicos: [
          { descricao: "Serviços diversos", valor: 25 },
          { descricao: "Religação urgente", valor: 80 },
          { descricao: "Parcela de empréstimo", valor: 200 },
        ],
      })
    );
    expect(r.ajustes).toHaveLength(0);
    const sinaisServico = r.sinais.filter((s) => s.grupo === 7);
    expect(sinaisServico).toHaveLength(2);
  });
});

describe("fatura vazia", () => {
  it("não gera ajuste nem sinal", () => {
    const r = analisarFaturaGfat({ ...FATURA_GFAT_VAZIA });
    expect(r.ajustes).toEqual([]);
    expect(r.sinais).toEqual([]);
  });
});
