// @vitest-environment jsdom
/**
 * RETOMAR RASCUNHO — botão no Painel de Envios (antes de publicar a Fase 2).
 *
 * O que cobre: cada rascunho listado ganha "Retomar" (com texto) e clicar
 * chama onRetomarRascunho com o id. A abertura do diálogo pré-preenchido
 * vive em CampanhasConteudo (ver campanhas-retomar.test.tsx).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { BulkSender } from "./bulk-sender";

// jsdom não implementa scrollIntoView — o Radix Select/ScrollArea chama ao
// abrir e o erro derrubava a árvore inteira (sem error boundary).
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

let CAMPANHAS_API: any[] = [];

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

// Singleton (como no teste da Fase 2): o createClient real devolve uma
// instância nova a cada chamada e o efeito de carregar campanhas rodaria
// em loop — o mock devolve sempre o mesmo, para carregar uma só vez.
const supabaseStub: any = {
  auth: {
    getSession: async () => ({ data: { session: { access_token: "tok" } } }),
  },
  from: () => ({
    select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }),
  }),
};

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => supabaseStub,
}));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  CAMPANHAS_API = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Painel de Envios — Retomar rascunho", () => {
  it("cada rascunho tem Retomar com texto; clicar pede a retomada com o id", async () => {
    CAMPANHAS_API = [
      {
        id: "rasc-1",
        name: "Rascunho para retomar",
        message: "Olá!",
        numbers: ["556299190117"],
        status: "rascunho",
        sent: 0,
        failed: 0,
        instancia: "STK-3",
        created_at: "2026-12-08T00:00:00Z",
      },
      {
        id: "rasc-2",
        name: "Outro rascunho",
        message: "Oi!",
        numbers: ["556299190118"],
        status: "pending",
        sent: 0,
        failed: 0,
        instancia: "STK-3",
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    const onRetomar = vi.fn();
    render(<BulkSender apenasPainel onRetomarRascunho={onRetomar} />);
    // Esperar as campanhas carregarem (fetch assíncrono). O nome aparece
    // 2x na tela (rascunhos + atividade recente): mirar a caixa de rascunhos.
    expect(await screen.findAllByText("Rascunho para retomar")).toHaveLength(2);
    // O cabeçalho "💾 2 rascunho(s) salvo(s)" tem o número e o emoji em
    // nós de texto separados: mirar o <p> pelo textContent completo.
    const cabecalho = screen.getByText(
      (_c, el) => el?.tagName === "P" && (el.textContent || "").includes("rascunho(s) salvo"),
    );
    const caixa = cabecalho.closest("div") as HTMLElement;
    expect(within(caixa).getByText("Rascunho para retomar")).not.toBeNull();
    expect(within(caixa).getByText("Outro rascunho")).not.toBeNull();
    const botoes = within(caixa).getAllByRole("button", { name: /Retomar/ });
    expect(botoes).toHaveLength(2);
    fireEvent.click(botoes[1]);
    expect(onRetomar).toHaveBeenCalledTimes(1);
    expect(onRetomar).toHaveBeenCalledWith("rasc-2");
  });

  it("sem rascunhos, não há botão Retomar", async () => {
    CAMPANHAS_API = [
      {
        id: "c-1",
        name: "Já enviado",
        message: "Oi",
        numbers: ["556299190117"],
        status: "completed",
        sent: 1,
        failed: 0,
        instancia: "STK-3",
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    render(<BulkSender apenasPainel onRetomarRascunho={vi.fn()} />);
    expect(await screen.findByText("Já enviado")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Retomar rascunho/ })).toBeNull();
    expect(screen.queryByText(/rascunho\(s\) salvo/)).toBeNull();
  });
});
