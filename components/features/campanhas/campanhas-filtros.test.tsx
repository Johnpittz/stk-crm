// @vitest-environment jsdom
/**
 * FILTRO COMPLETO DOS DISPAROS (13/12/2026) — a barra na tela: a busca
 * estreita a lista ao vivo, o contador mostra "N disparos", o estado
 * vazio é amigável e "Limpar filtros" devolve a lista inteira. As
 * combinações de tipo/status/sessão/período moram nos testes puros
 * (campanhas-filtros.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { CampanhasConteudo } from "./campanhas-conteudo";

// jsdom não implementa scrollIntoView — o Radix Select chama ao abrir.
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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
    single: () => Promise.resolve({ data: null, error: null }),
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
  };
  return builder;
}

function supabaseFrom(table: string) {
  if (table === "campanhas") return makeBuilder({ data: CAMPANHAS_DB, error: null });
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
      single: () => Promise.resolve({ data: null, error: null }),
      then: (resolve: any, reject: any) => {
        let data = DISPAROS_DB;
        for (const f of filtros) {
          if (f.op === "eq" && f.col === "campanha_id") data = data.filter((d: any) => d.campanha_id === f.val);
          if (f.op === "is" && f.col === "campanha_id" && f.val === null) data = data.filter((d: any) => d.campanha_id == null);
        }
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return builder;
  }
  return makeBuilder({ data: [], error: null });
}

const supabaseStub = { from: supabaseFrom };
vi.mock("@/lib/supabase/client", () => ({ createClient: () => supabaseStub }));

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ instancias: [] }) })),
  );
  CAMPANHAS_DB = [
    { id: "g1", nome: "Campanha GD", descricao: "", status: "ativa", created_at: "2026-12-10T13:00:00.000Z" },
  ];
  DISPAROS_DB = [
    { id: "d1", name: "Black Friday GD", status: "completed", tipo: "massa", instancia: "STK-1", campanha_id: "g1", sent: 10, failed: 0, numbers: [], created_at: "2026-12-10T13:00:00.000Z" },
    { id: "d2", name: "Aviso Avulso", status: "failed", tipo: "avulso", instancia: "STK-2", campanha_id: null, sent: 0, failed: 3, numbers: [], created_at: "2026-12-10T14:00:00.000Z" },
  ];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const contador = (container: HTMLElement) =>
  container.querySelector('[aria-live="polite"]')?.textContent || "";

describe("barra de filtros da aba Disparos", () => {
  it("lista tudo e o contador mostra o total de disparos", async () => {
    const { container } = render(<CampanhasConteudo />);
    await waitFor(() => expect(contador(container)).toContain("2 disparos"));
    expect(screen.getByText("Campanha GD")).toBeTruthy();
    expect(screen.getByText("Disparos avulsos (sem campanha)")).toBeTruthy();
  });

  it("a busca estreita a lista e o contador acompanha; limpar devolve tudo", async () => {
    const { container } = render(<CampanhasConteudo />);
    await waitFor(() => expect(contador(container)).toContain("2 disparos"));

    fireEvent.change(screen.getByPlaceholderText(/Nome do disparo ou da campanha/), {
      target: { value: "Aviso" },
    });
    await waitFor(() => expect(contador(container)).toContain("1 disparo"));
    expect(screen.queryByText("Campanha GD")).toBeNull();
    expect(screen.getByText("Disparos avulsos (sem campanha)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    await waitFor(() => expect(contador(container)).toContain("2 disparos"));
    expect(screen.getByText("Campanha GD")).toBeTruthy();
  });

  it("busca sem resultado → estado vazio amigável com botão de limpar", async () => {
    render(<CampanhasConteudo />);
    await waitFor(() => expect(screen.getByText("Campanha GD")).toBeTruthy());

    fireEvent.change(screen.getByPlaceholderText(/Nome do disparo ou da campanha/), {
      target: { value: "inexistente" },
    });
    await waitFor(() =>
      expect(screen.getByText("Nenhum disparo com esses filtros")).toBeTruthy(),
    );
    // com filtro ativo há dois "Limpar filtros" (barra + estado vazio) —
    // qualquer um reseta a lista
    fireEvent.click(screen.getAllByRole("button", { name: "Limpar filtros" })[0]!);
    await waitFor(() => expect(screen.getByText("Campanha GD")).toBeTruthy());
  });
});
