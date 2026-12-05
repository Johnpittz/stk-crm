/**
 * 05/12 — produção mostrava 1000 de 1065 clientes (a query não tinha
 * `.limit()` e o Supabase corta no max-rows padrão). Quem vinha depois
 * de "Mateus..." na ordem alfabética não aparecia em nenhum lugar da
 * lista — sem botão, sem scroll.
 */
import { describe, it, expect, vi } from "vitest";
import { buscarTodosClientes, TAMANHO_BLOCO } from "./buscar-todos";

/** Fábrica de builder fake: devolve lotes pré-cortados, registrando ranges. */
function builderFake(lotes: any[][]) {
  const pedidos: Array<[number, number]> = [];
  let i = 0;
  const b = {
    select: () => b,
    order: () => b,
    range: async (de: number, ate: number) => {
      pedidos.push([de, ate]);
      const lote = lotes[i++] ?? [];
      return { data: lote, error: null };
    },
  };
  return { b: b as any, pedidos };
}

describe("buscarTodosClientes — passa do max-rows de 1000", () => {
  it("num lote só, termina no primeiro", async () => {
    const { b, pedidos } = builderFake([[{ id: 1 }, { id: 2 }]]);
    const r = await buscarTodosClientes(b);
    expect(r).toHaveLength(2);
    expect(pedidos).toEqual([[0, TAMANHO_BLOCO - 1]]);
  });

  it("lote cheio pede o próximo (é o caso dos 1065)", async () => {
    const cheio = Array.from({ length: TAMANHO_BLOCO }, (_, i) => ({ id: i }));
    const segundo = Array.from({ length: 65 }, (_, i) => ({ id: 1000 + i }));
    const { b, pedidos } = builderFake([cheio, segundo]);

    const r = await buscarTodosClientes(b);

    expect(r).toHaveLength(1065);
    expect(pedidos).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("lote vazio no fim não gera requisição infinita", async () => {
    const cheio = Array.from({ length: TAMANHO_BLOCO }, (_, i) => ({ id: i }));
    const { b, pedidos } = builderFake([cheio, [], []]);
    const r = await buscarTodosClientes(b);
    expect(r).toHaveLength(TAMANHO_BLOCO);
    expect(pedidos).toHaveLength(2);
  });

  it("propaga erro do Supabase em vez de devolver lista incompleta", async () => {
    const b = {
      select: () => b,
      order: () => b,
      range: async () => ({ data: null, error: { message: "boom" } }),
    };
    await expect(buscarTodosClientes(b as any)).rejects.toThrow("boom");
  });
});
