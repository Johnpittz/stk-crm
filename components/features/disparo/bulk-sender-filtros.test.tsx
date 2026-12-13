// @vitest-environment jsdom
/**
 * BARRA DE FILTROS DA VISÃO GERAL no Painel de Envios (13/12/2026,
 * complemento, Parte 1a/1b): com `filtros`, os cartões recalculam só
 * sobre o recorte (inclusive os pares "sem WhatsApp", restritos pelo
 * campaign_id) e a Atividade recente mostra só quem casa, com
 * contador. Sem filtros, os números são os de sempre.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { BulkSender } from "./bulk-sender";
import {
  FILTROS_DISPAROS_INICIAL,
  type FiltrosDisparos,
} from "@/lib/disparo/filtros-disparos";

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

let CAMPANHAS_API: any[] = [];
let LOGS_CHECK: any[] = [];

const fetchMock = vi.fn(async (url: string) => {
  const u = String(url);
  if (u.includes("/api/bulk/campaigns")) {
    return { ok: true, json: async () => ({ campaigns: CAMPANHAS_API }) };
  }
  if (u.includes("/api/instances")) {
    return { ok: true, json: async () => ({ instancias: [] }) };
  }
  return { ok: true, json: async () => ({}) };
});

// Stub do supabase: auth + a cadeia paginada dos pares "sem WhatsApp"
// (from('disparo_logs').select().eq().eq().order().range()) e o
// .single() do conteúdo da linha expandida.
const supabaseStub: any = {
  auth: {
    getSession: async () => ({ data: { session: { access_token: "tok" } } }),
  },
  from: (tabela: string) => {
    if (tabela === "disparo_logs") {
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        range: (inicio: number, fim: number) =>
          Promise.resolve({ data: LOGS_CHECK.slice(inicio, fim + 1), error: null }),
      };
      return builder;
    }
    return {
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }),
    };
  },
};

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => supabaseStub,
}));

const comFiltro = (parcial: Partial<FiltrosDisparos>): FiltrosDisparos => ({
  ...FILTROS_DISPAROS_INICIAL,
  ...parcial,
});

const kpi = (titulo: string): string => {
  const rotulo = screen.getByText(titulo);
  const cartao = rotulo.closest("div")!.parentElement!;
  return cartao.querySelector("p")!.textContent || "";
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  CAMPANHAS_API = [
    {
      id: "m1", name: "Massa GD", message: "oi", numbers: ["1"],
      status: "completed", sent: 100, failed: 50, instancia: "STK-1",
      tipo: "massa", created_at: "2026-12-12T13:00:00.000Z",
    },
    {
      id: "a1", name: "Avulso solto", message: "oi", numbers: ["1"],
      status: "completed", sent: 30, failed: 10, instancia: "STK-2",
      tipo: "avulso", created_at: "2026-12-12T14:00:00.000Z",
    },
  ];
  // 10 pares sem WhatsApp na massa, 4 no avulso
  LOGS_CHECK = [
    ...Array.from({ length: 10 }, (_, i) => ({ campaign_id: "m1", contact_phone: `556291000${i}` })),
    ...Array.from({ length: 4 }, (_, i) => ({ campaign_id: "a1", contact_phone: `556292000${i}` })),
  ];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Painel de Envios com a barra da Visão Geral", () => {
  it("sem filtros: soma tudo (130 enviadas, 14 sem WhatsApp, taxa sobre 176)", async () => {
    render(<BulkSender apenasPainel />);
    expect(await screen.findByText("Massa GD")).toBeTruthy();
    await waitFor(() => expect(kpi("Sem WhatsApp")).toBe("14"));
    expect(kpi("Mensagens enviadas")).toBe("130");
    expect(kpi("Falhas de envio")).toBe("46"); // 60 brutas − 14
    expect(kpi("Taxa de sucesso")).toBe("74%"); // 130 / (130 + 46)
    expect(screen.getByText("Avulso solto")).toBeTruthy();
    expect(screen.queryByText(/no recorte/)).toBeNull();
  });

  it("tipo=massa: cartões e pares só da massa; atividade recente sem o avulso, com contador", async () => {
    render(<BulkSender apenasPainel filtros={comFiltro({ tipo: "massa" })} />);
    expect(await screen.findByText("Massa GD")).toBeTruthy();
    await waitFor(() => expect(kpi("Sem WhatsApp")).toBe("10"));
    expect(kpi("Mensagens enviadas")).toBe("100");
    expect(kpi("Falhas de envio")).toBe("40");
    expect(kpi("Taxa de sucesso")).toBe("71%");
    expect(screen.queryByText("Avulso solto")).toBeNull();
    const contador = screen.getByText(
      (_c, el) =>
        el?.tagName === "P" &&
        (el.textContent || "").includes("1 de 2 disparos no recorte"),
    );
    expect(contador).toBeTruthy();
  });

  it("sessão=STK-2: só o avulso aparece e os pares são os dele", async () => {
    render(<BulkSender apenasPainel filtros={comFiltro({ sessao: "STK-2" })} />);
    expect(await screen.findByText("Avulso solto")).toBeTruthy();
    await waitFor(() => expect(kpi("Sem WhatsApp")).toBe("4"));
    expect(kpi("Mensagens enviadas")).toBe("30");
    expect(screen.queryByText("Massa GD")).toBeNull();
  });

  it("filtro sem casamento: estado vazio amigável (nada de 'nenhum disparo ainda')", async () => {
    render(<BulkSender apenasPainel filtros={comFiltro({ busca: "inexistente" })} />);
    // Dois avisos amigáveis: o da Atividade recente e o do painel vazio.
    // (waitFor: os dois blocos nem sempre montam no mesmo render.)
    await waitFor(() =>
      expect(
        screen.getAllByText(/Nenhum disparo com esses filtros/).length,
      ).toBeGreaterThanOrEqual(2),
    );
    expect(screen.queryByText(/Nenhum disparo ainda/)).toBeNull();
    expect(kpi("Mensagens enviadas")).toBe("0");
  });

  it("avisa a página das sessões presentes (opções da barra)", async () => {
    const onSessoes = vi.fn();
    render(<BulkSender apenasPainel onSessoesChange={onSessoes} />);
    expect(await screen.findByText("Massa GD")).toBeTruthy();
    expect(onSessoes).toHaveBeenCalledWith(["STK-1", "STK-2"]);
  });
});
