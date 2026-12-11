/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 1: preço sugerido por faixa
 * de kWp (tabela PLACEHOLDER editável) + precedência do preço manual e
 * soma dos extras. Função pura — sem UI/banco.
 */
import { describe, it, expect } from "vitest";
import {
  FAIXAS_PRECO_KWP,
  precoPorKwp,
  precoSugerido,
  resolverPreco,
} from "./precos";

describe("precoSugerido — tabela por faixas", () => {
  it("usa o R$/kWp da faixa da potência instalada", () => {
    // faixa até 3 kWp: 5.200/kWp
    expect(precoSugerido(2)).toBe(10400);
    // faixa >3 até 6 kWp: 4.600/kWp
    expect(precoSugerido(5)).toBe(23000);
    // faixa >6 até 10 kWp: 4.100/kWp
    expect(precoSugerido(8.25)).toBe(33825);
    // faixa >10 até 20: 3.700 · acima de 20: 3.300
    expect(precoSugerido(15)).toBe(55500);
    expect(precoSugerido(30)).toBe(99000);
  });

  it("potência no limite da faixa usa a faixa do limite", () => {
    expect(precoPorKwp(3)).toBe(FAIXAS_PRECO_KWP[0].precoPorKwpR);
    expect(precoPorKwp(3.01)).toBe(FAIXAS_PRECO_KWP[1].precoPorKwpR);
  });

  it("potência inválida devolve 0 (sem preço inventado)", () => {
    expect(precoSugerido(0)).toBe(0);
    expect(precoSugerido(-5)).toBe(0);
    expect(precoSugerido(Number.NaN)).toBe(0);
  });
});

describe("resolverPreco — precedência e extras", () => {
  it("sem preço manual, a base é o sugerido da tabela", () => {
    const r = resolverPreco({ kwpInstalado: 5 });
    expect(r.origem).toBe("sugerido");
    expect(r.baseR).toBe(23000);
    expect(r.totalR).toBe(23000);
  });

  it("preço manual do vendedor prevalece sobre o sugerido", () => {
    const r = resolverPreco({ kwpInstalado: 5, precoManualR: 20000 });
    expect(r.origem).toBe("manual");
    expect(r.baseR).toBe(20000);
    expect(r.sugeridoR).toBe(23000); // sugerido continua visível p/ comparar
    expect(r.totalR).toBe(20000);
  });

  it("extras somam por cima da base (manual ou sugerida)", () => {
    expect(resolverPreco({ kwpInstalado: 5, extrasR: 1500 }).totalR).toBe(24500);
    expect(
      resolverPreco({ kwpInstalado: 5, precoManualR: 20000, extrasR: 1500 }).totalR
    ).toBe(21500);
  });

  it("extras negativos ou inválidos são ignorados (nunca abatem o preço)", () => {
    expect(resolverPreco({ kwpInstalado: 5, extrasR: -900 }).extrasR).toBe(0);
  });

  it("sem potência e sem manual não há preço (origem null)", () => {
    const r = resolverPreco({ kwpInstalado: 0 });
    expect(r.totalR).toBe(0);
    expect(r.origem).toBeNull();
  });
});
