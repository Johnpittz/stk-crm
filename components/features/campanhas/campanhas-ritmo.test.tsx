// @vitest-environment jsdom
/**
 * AGENDAMENTO FASE 2 (09/12) — ritmo diário de envio (seção "Ritmo de
 * envio" do Novo Disparo): a campanha grande (ex.: planilha de 1000
 * números) envia N contatos por dia e o worker retoma no dia seguinte.
 *
 * O que cobre:
 * - `ritmoDiario` do resumo da revisão ("N por dia" ou null).
 * - O fluxo completo: escolher "Enviar aos poucos", pôr a cota,
 *   revisar (a revisão mostra "Ritmo: N por dia") e confirmar — o
 *   insert grava `por_dia` e o envio imediato acontece igual.
 * - Sem ritmo (padrão "Enviar tudo de uma vez"): o body NÃO ganha o
 *   campo `por_dia` — criação idêntica à de antes da migration 111.
 * - Ritmo + agendamento combinados: insert 'agendada' com
 *   `agendado_para` E `por_dia`, sem chamar /api/bulk/send.
 * - Validação: cota vazia ou menor que 1 barra a revisão com aviso.
 * - Lista/detalhe: o selo "📅 N/dia" na tabela e a linha do ritmo no
 *   modal de detalhe.
 * - Retomar rascunho: `mapearRascunhoParaFormulario` devolve o
 *   `porDia` gravado (e null quando não há ritmo).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import {
  montarResumoRevisao,
  mapearRascunhoParaFormulario,
  CampanhasConteudo,
} from "./campanhas-conteudo";
import { toast } from "sonner";

// jsdom não implementa scrollIntoView — o Radix Select chama ao abrir o
// menu e o erro derrubava a árvore inteira (sem error boundary).
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ---------------------------------------------------------------------------
// Supabase fake (mesmo padrão da Fase 1): insert captura as linhas; o
// `single()` de bulk_campaigns devolve a linha do DISPAROS_DB pelo id.
// ---------------------------------------------------------------------------
const insertMock = vi.fn();
const deleteMock = vi.fn();
let CAMPANHAS_DB: any[] = [];
let DISPAROS_DB: any[] = [];

function makeBuilder(result: any, singleResult?: any) {
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    is: () => builder,
    limit: () => builder,
    insert: (rows: any[]) => {
      insertMock(rows);
      return makeBuilder({ data: rows, error: null }, { data: { id: "novo-1" }, error: null });
    },
    update: () => builder,
    delete: () => {
      deleteMock();
      return builder;
    },
    single: () => Promise.resolve(singleResult ?? result),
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
      insert: (rows: any[]) => {
        insertMock(rows);
        return makeBuilder({ data: rows, error: null }, { data: { id: "novo-1" }, error: null });
      },
      update: () => builder,
      delete: () => {
        deleteMock();
        return builder;
      },
      single: () => {
        const f = filtros.find((x) => x.col === "id" && x.op === "eq");
        const row = f ? DISPAROS_DB.find((d: any) => d.id === f.val) : null;
        return Promise.resolve({ data: row ?? { id: "novo-1" }, error: null });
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

const sendCalls: any[] = [];
const fetchMock = vi.fn(async (url: string, opts?: any) => {
  const u = String(url);
  if (u.includes("/api/instances")) {
    return {
      ok: true,
      json: async () => ({ instancias: [{ name: "STK-3", number: "556299190117" }] }),
    };
  }
  if (u.includes("/api/bulk/send")) {
    sendCalls.push(JSON.parse(opts?.body || "{}"));
    return { ok: true, json: async () => ({ success: true, message: "Campanha iniciada" }) };
  }
  return { ok: true, json: async () => ({}) };
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  sendCalls.length = 0;
  insertMock.mockClear();
  deleteMock.mockClear();
  (toast.success as any).mockClear?.();
  (toast.error as any).mockClear?.();
  CAMPANHAS_DB = [];
  DISPAROS_DB = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function valorDatetimeLocal(dias: number): string {
  const d = new Date(Date.now() + dias * 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

describe("montarResumoRevisao — ritmo diário", () => {
  const base = {
    nome: "Envio 1",
    tipoEnvio: "avulso" as const,
    instanceName: "STK-3",
    mapaNumeros: { "STK-3": "556299190117" },
    telefoneAvulso: "556299190117",
    contatosImportados: [] as Array<{ nome?: string; telefone?: string }>,
    publicoRemarketing: null as { contatos?: any[] } | null,
    fluxoSteps: [] as Array<{ type: "text" | "image"; content?: string; name?: string }>,
    mensagem: "Olá!",
    disparoImage: null as { name?: string } | null,
    intervalo: 5,
    intervaloPassos: 2,
    delayInicial: 0,
    campanhaNome: null as string | null,
  };

  it("com ritmo: o resumo traz 'N por dia'", () => {
    expect(montarResumoRevisao({ ...base, porDia: 40 }).ritmoDiario).toBe("40 por dia");
  });

  it("sem ritmo: ritmoDiario é null", () => {
    expect(montarResumoRevisao(base).ritmoDiario).toBeNull();
    expect(montarResumoRevisao({ ...base, porDia: null }).ritmoDiario).toBeNull();
    expect(montarResumoRevisao({ ...base, porDia: 0 }).ritmoDiario).toBeNull();
  });
});

describe("mapearRascunhoParaFormulario — ritmo", () => {
  it("rascunho com por_dia devolve porDia; sem, devolve null", () => {
    const com = mapearRascunhoParaFormulario({
      id: "r1", tipo: "avulso", numbers: ["556299190117"], por_dia: 25,
    });
    expect(com.porDia).toBe(25);
    const sem = mapearRascunhoParaFormulario({
      id: "r2", tipo: "avulso", numbers: ["556299190117"],
    });
    expect(sem.porDia).toBeNull();
  });
});

describe("fluxo de ritmo no componente (avulso)", () => {
  async function abrirFormularioPreenchido() {
    const utils = render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Disparo/ }));
    fireEvent.change(screen.getByPlaceholderText("Ex: Envio 1 - Clientes Ativos"), {
      target: { value: "Teste Ritmo" },
    });
    const trigger = screen.getByText("Escolha de qual número será o disparo...");
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
    const option = await screen.findByText("STK-3 (556299190117)");
    fireEvent.click(option);
    fireEvent.change(screen.getByPlaceholderText(/556299190117/), {
      target: { value: "556299190117, 556299190118" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("Se não quiser usar fluxo, digite uma mensagem única aqui..."),
      { target: { value: "Olá {{nome}}!" } },
    );
    return utils;
  }

  function escolherAosPoucos(valor?: string) {
    fireEvent.click(screen.getByRole("button", { name: /Enviar aos poucos/ }));
    if (valor !== undefined) {
      fireEvent.change(screen.getByPlaceholderText("Contatos por dia (ex.: 40)"), {
        target: { value: valor },
      });
    }
  }

  it("aos poucos: revisão mostra o ritmo, a criação grava por_dia e o envio acontece", async () => {
    await abrirFormularioPreenchido();
    escolherAosPoucos("40");

    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/40 por dia/)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ por_dia: 40 })]),
    );
    expect(sendCalls.length).toBe(1);
  });

  it("sem ritmo (padrão): o body NÃO ganha por_dia e o envio é o de sempre", async () => {
    await abrirFormularioPreenchido();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.queryByText(/por dia/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    const linhas = insertMock.mock.calls[0][0];
    expect(linhas[0]).not.toHaveProperty("por_dia");
    expect(sendCalls.length).toBe(1);
  });

  it("ritmo + agendar: grava 'agendada' com agendado_para E por_dia, sem enviar", async () => {
    await abrirFormularioPreenchido();
    escolherAosPoucos("25");
    fireEvent.click(screen.getByRole("button", { name: /Agendar para/ }));
    const input = document.querySelector('input[type="datetime-local"]');
    expect(input).not.toBeNull();
    const valor = valorDatetimeLocal(2);
    fireEvent.change(input as Element, { target: { value: valor } });

    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/25 por dia/)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Agendar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          status: "agendada",
          agendado_para: new Date(valor).toISOString(),
          por_dia: 25,
        }),
      ]),
    );
    expect(sendCalls.length).toBe(0);
  });

  it("validação: cota vazia não abre a revisão e avisa", async () => {
    await abrirFormularioPreenchido();
    escolherAosPoucos();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Informe quantos contatos por dia (número inteiro, no mínimo 1)",
      ),
    );
    expect(screen.queryByText("Revise antes de enviar")).toBeNull();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("validação: cota zero não abre a revisão e avisa", async () => {
    await abrirFormularioPreenchido();
    escolherAosPoucos("0");
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Informe quantos contatos por dia (número inteiro, no mínimo 1)",
      ),
    );
    expect(screen.queryByText("Revise antes de enviar")).toBeNull();
    expect(insertMock).not.toHaveBeenCalled();
  });
});

describe("lista e detalhe: disparo com ritmo", () => {
  it("a tabela mostra o selo '📅 40/dia'; o detalhe mostra o ritmo", async () => {
    CAMPANHAS_DB = [
      {
        id: "camp-1",
        nome: "GD Teste",
        descricao: "desc",
        tipo: "promocional",
        status: "em_andamento",
        data_inicio: "",
        data_fim: "",
        meta: 0,
        created_at: "2026-12-09T00:00:00Z",
      },
    ];
    DISPAROS_DB = [
      {
        id: "d-ritmo",
        name: "Planilha da semana",
        status: "running",
        sent: 40,
        failed: 0,
        campanha_id: "camp-1",
        instancia: "STK-3",
        numbers: ["556299190117"],
        created_at: "2026-12-09T00:00:00Z",
        por_dia: 40,
      },
    ];
    render(<CampanhasConteudo />);
    await screen.findByText("GD Teste");
    fireEvent.click(screen.getByText("GD Teste"));
    expect(await screen.findByText("Planilha da semana")).not.toBeNull();
    expect(screen.getByText(/📅 40\/dia/)).not.toBeNull();

    fireEvent.click(screen.getByText("Planilha da semana"));
    expect(await screen.findByText(/Ritmo diário: 40 contatos por dia/)).not.toBeNull();
  });
});
