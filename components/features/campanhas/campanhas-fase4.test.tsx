// @vitest-environment jsdom
/**
 * FASE 4 (09/12) — Entregues/Lidos reais no Disparo.
 *
 * O que cobre:
 * - `getCampanhaStats` soma os contadores entregues/lidos de
 *   bulk_campaigns (migration 110, alimentados pelo webhook message.ack)
 *   em vez dos zeros cravados de antes.
 * - Disparo legado sem contador conta 0 (não quebra a soma).
 * - Render: o modal do grupo mostra os números reais nos cartões
 *   Entregues/Lidos.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { getCampanhaStats, CampanhasConteudo } from "./campanhas-conteudo";

// jsdom não implementa scrollIntoView — o Radix Select chama ao abrir o
// menu e o erro derrubava a árvore inteira (sem error boundary).
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ---------------------------------------------------------------------------
// Supabase fake (mesmo padrão das Fases 1-3): campanhas e bulk_campaigns
// leem das "tabelas" em memória; o resto devolve vazio.
// ---------------------------------------------------------------------------
let CAMPANHAS_DB: any[] = [];
let DISPAROS_DB: any[] = [];

function makeBuilder(result: any) {
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    is: () => builder,
    limit: () => builder,
    insert: () => builder,
    update: () => builder,
    delete: () => builder,
    single: () => Promise.resolve(result),
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
  };
  return builder;
}

function supabaseFrom(table: string) {
  if (table === "campanhas") {
    return makeBuilder({ data: CAMPANHAS_DB, error: null });
  }
  if (table === "bulk_campaigns") {
    let filtros: Array<{ col: string; val: any; op: string }> = [];
    const builder: any = {
      select: () => builder,
      eq: (col: string, val: any) => {
        filtros.push({ col, val, op: "eq" });
        return builder;
      },
      is: (col: string, val: any) => {
        filtros.push({ col, val, op: "is" });
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      insert: () => builder,
      update: () => builder,
      delete: () => builder,
      single: () => {
        const f = filtros.find((x) => x.col === "id" && x.op === "eq");
        const row = f ? DISPAROS_DB.find((d: any) => d.id === f.val) : null;
        return Promise.resolve({ data: row ?? null, error: null });
      },
      then: (resolve: any, reject: any) => {
        let data = DISPAROS_DB;
        for (const f of filtros) {
          if (f.op === "eq" && f.col === "campanha_id") {
            data = data.filter((d: any) => d.campanha_id === f.val);
          }
          if (f.op === "is" && f.col === "campanha_id" && f.val === null) {
            data = data.filter((d: any) => d.campanha_id == null);
          }
        }
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return builder;
  }
  return makeBuilder({ data: [], error: null });
}

const supabaseStub = { from: supabaseFrom };

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => supabaseStub,
}));

const fetchMock = vi.fn(async (url: string) => {
  const u = String(url);
  if (u.includes("/api/instances")) {
    return {
      ok: true,
      json: async () => ({ instancias: [{ name: "STK-1", number: "556295094949" }] }),
    };
  }
  return { ok: true, json: async () => ({}) };
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  CAMPANHAS_DB = [];
  DISPAROS_DB = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------

describe("getCampanhaStats — Fase 4", () => {
  it("soma entregues/lidos dos disparos do grupo", () => {
    const stats = getCampanhaStats({
      disparos: [
        { sent: 10, failed: 1, entregues: 7, lidos: 3 },
        { sent: 5, failed: 0, entregues: 5, lidos: 5 },
      ],
    } as any);
    expect(stats.totalDisparos).toBe(2);
    expect(stats.totalEnviados).toBe(15);
    expect(stats.totalEntregues).toBe(12);
    expect(stats.totalLidos).toBe(8);
    expect(stats.totalFalhas).toBe(1);
  });

  it("disparo legado sem contador conta 0 (e não quebra)", () => {
    const stats = getCampanhaStats({
      disparos: [{ sent: 4, failed: 2 }],
    } as any);
    expect(stats.totalEntregues).toBe(0);
    expect(stats.totalLidos).toBe(0);
    expect(stats.totalEnviados).toBe(4);
  });

  it("grupo sem disparos zera tudo", () => {
    const stats = getCampanhaStats({ disparos: [] } as any);
    expect(stats).toEqual({
      totalDisparos: 0,
      totalEnviados: 0,
      totalEntregues: 0,
      totalLidos: 0,
      totalFalhas: 0,
    });
  });
});

describe("CampanhasConteudo — cartões Entregues/Lidos (Fase 4)", () => {
  it("modal do grupo mostra os números reais dos contadores", async () => {
    CAMPANHAS_DB = [
      {
        id: "g1",
        nome: "GD Fase 4",
        descricao: "grupo de teste",
        tipo: "promocional",
        status: "ativa",
        data_inicio: "",
        data_fim: "",
        meta: 0,
        created_at: "2026-12-01T00:00:00Z",
      },
    ];
    DISPAROS_DB = [
      {
        id: "d1",
        name: "Disparo 1",
        status: "completed",
        sent: 10,
        failed: 1,
        entregues: 7,
        lidos: 3,
        campanha_id: "g1",
        instancia: "STK-1",
        numbers: ["STK-1"],
        created_at: "2026-12-09T10:00:00Z",
        error_log: null,
      },
    ];

    render(<CampanhasConteudo />);

    const titulo = await screen.findByText("GD Fase 4");
    fireEvent.click(titulo);

    const rotuloEntregues = await screen.findByText("Entregues");
    expect(rotuloEntregues.parentElement?.textContent).toContain("7");
    const rotuloLidos = screen.getByText("Lidos");
    expect(rotuloLidos.parentElement?.textContent).toContain("3");
  });
});
