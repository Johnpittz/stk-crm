/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 2: simulação de
 * financiamento genérico (tabela Price). Premissa documentada na lib:
 * a carência só posterga a 1ª parcela, sem capitalizar juros no saldo.
 */
import { describe, it, expect } from "vitest";
import { simularFinanciamento } from "./financiamento";

describe("simularFinanciamento — tabela Price", () => {
  it("calcula a parcela Price de um caso conhecido", () => {
    // 10.000 a 1%/mês em 12x → parcela de 888,49 (tabela Price clássica)
    const r = simularFinanciamento({ valorR: 10000, taxaMesPct: 1, prazoMeses: 12 });
    expect(r.erros).toEqual([]);
    expect(r.parcelaR).toBeCloseTo(888.49, 2);
    expect(r.totalPagoR).toBeCloseTo(888.49 * 12, 2);
    expect(r.totalJurosR).toBeCloseTo(888.49 * 12 - 10000, 2);
    expect(r.primeiraParcelaMes).toBe(1);
  });

  it("taxa zero divide o valor pelo prazo, sem juros", () => {
    const r = simularFinanciamento({ valorR: 12000, taxaMesPct: 0, prazoMeses: 12 });
    expect(r.parcelaR).toBe(1000);
    expect(r.totalJurosR).toBe(0);
  });

  it("carência só adia a 1ª parcela — NÃO muda a parcela nem o total", () => {
    const sem = simularFinanciamento({ valorR: 10000, taxaMesPct: 1, prazoMeses: 12 });
    const com = simularFinanciamento({
      valorR: 10000,
      taxaMesPct: 1,
      prazoMeses: 12,
      carenciaMeses: 3,
    });
    expect(com.parcelaR).toBe(sem.parcelaR);
    expect(com.totalPagoR).toBe(sem.totalPagoR);
    expect(com.primeiraParcelaMes).toBe(4);
  });

  it("valida entradas e devolve parcela 0 com erro", () => {
    expect(simularFinanciamento({ valorR: 0, taxaMesPct: 1, prazoMeses: 12 }).erros.length).toBeGreaterThan(0);
    expect(simularFinanciamento({ valorR: 1000, taxaMesPct: -0.5, prazoMeses: 12 }).erros.length).toBeGreaterThan(0);
    expect(simularFinanciamento({ valorR: 1000, taxaMesPct: 1, prazoMeses: 0 }).erros.length).toBeGreaterThan(0);
    expect(simularFinanciamento({ valorR: 1000, taxaMesPct: 1, prazoMeses: 12.5 }).erros.length).toBeGreaterThan(0);
    const invalido = simularFinanciamento({ valorR: 0, taxaMesPct: 1, prazoMeses: 12 });
    expect(invalido.parcelaR).toBe(0);
  });

  it("carência maior ou igual ao prazo é erro", () => {
    const r = simularFinanciamento({
      valorR: 1000,
      taxaMesPct: 1,
      prazoMeses: 6,
      carenciaMeses: 6,
    });
    expect(r.erros.length).toBeGreaterThan(0);
  });
});
