// @vitest-environment jsdom
/**
 * AGENDAMENTO FASE 1 (09/12) — agendar o disparo para data/hora
 * (seção "Quando enviar" do Novo Disparo).
 *
 * O que cobre:
 * - `formatarAgendadoPara` e o campo `agendadoPara` do resumo da revisão.
 * - `normalizarStatusDisparo`/`statusDoGrupo`/`FILTROS_STATUS` com o
 *   status novo 'agendada'.
 * - O fluxo completo: escolher "Agendar para", pôr data futura, revisar
 *   (a revisão mostra "Agendado para dd/mm/aaaa hh:mm" e o botão vira
 *   "Agendar disparo") e confirmar — o insert grava status 'agendada' +
 *   `agendado_para` em UTC e NÃO chama /api/bulk/send.
 * - A validação: data no passado ou data vazia barram a revisão com
 *   mensagem clara.
 * - Lista/detalhe: o disparo agendado mostra o badge "Agendada" e a
 *   data/hora na tabela do grupo e no modal de detalhe.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import {
  montarResumoRevisao,
  formatarAgendadoPara,
  normalizarStatusDisparo,
  statusDoGrupo,
  FILTROS_STATUS,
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
// Supabase fake (mesmo padrão da Fase 2): insert captura as linhas; o
// `single()` de bulk_campaigns devolve a linha do DISPAROS_DB pelo id,
// para o modal de detalhe abrir com os dados certos.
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

// ---------------------------------------------------------------------------
// Helpers de data: monta a string do input datetime-local (hora local)
// a partir de um deslocamento em dias a partir de agora.
// ---------------------------------------------------------------------------
function valorDatetimeLocal(dias: number): string {
  const d = new Date(Date.now() + dias * 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

describe("formatarAgendadoPara", () => {
  it("formata datetime-local como dd/mm/aaaa hh:mm", () => {
    expect(formatarAgendadoPara("2026-12-15T14:30")).toBe("15/12/2026 14:30");
    expect(formatarAgendadoPara("2027-01-03T08:05")).toBe("03/01/2027 08:05");
  });

  it("vazio ou inválido retorna null", () => {
    expect(formatarAgendadoPara("")).toBeNull();
    expect(formatarAgendadoPara(null)).toBeNull();
    expect(formatarAgendadoPara(undefined)).toBeNull();
    expect(formatarAgendadoPara("não é data")).toBeNull();
  });
});

describe("montarResumoRevisao — agendamento", () => {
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

  it("com agendamento: o resumo traz a data formatada", () => {
    const r = montarResumoRevisao({ ...base, agendadoPara: "2026-12-15T14:30" });
    expect(r.agendadoPara).toBe("15/12/2026 14:30");
  });

  it("sem agendamento (envio imediato): agendadoPara é null", () => {
    expect(montarResumoRevisao(base).agendadoPara).toBeNull();
    expect(montarResumoRevisao({ ...base, agendadoPara: null }).agendadoPara).toBeNull();
  });
});

describe("status 'agendada' no filtro e nos badges", () => {
  it("normaliza 'agendada' (e o legado 'agendado')", () => {
    expect(normalizarStatusDisparo("agendada")).toBe("agendada");
    expect(normalizarStatusDisparo("agendado")).toBe("agendada");
  });

  it("grupo só de agendados deriva 'agendada'; o filtro lista a opção", () => {
    expect(statusDoGrupo([{ status: "agendada" }])).toBe("agendada");
    expect(FILTROS_STATUS.map((f) => f.valor)).toContain("agendada");
  });
});

describe("fluxo de agendamento no componente (avulso)", () => {
  async function abrirFormularioPreenchido() {
    const utils = render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Disparo/ }));
    fireEvent.change(screen.getByPlaceholderText("Ex: Envio 1 - Clientes Ativos"), {
      target: { value: "Teste Agendamento" },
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

  function escolherAgendar(valor: string) {
    fireEvent.click(screen.getByRole("button", { name: /Agendar para/ }));
    // O diálogo do Radix renderiza num portal (document.body), fora do
    // container do render() — por isso a busca é no document.
    const input = document.querySelector('input[type="datetime-local"]');
    expect(input).not.toBeNull();
    fireEvent.change(input as Element, { target: { value: valor } });
  }

  it("agendar: revisão mostra a data, o botão vira 'Agendar disparo' e a criação grava 'agendada' sem chamar o envio", async () => {
    await abrirFormularioPreenchido();
    const valor = valorDatetimeLocal(2);
    escolherAgendar(valor);

    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/Agendado para:/)).not.toBeNull();
    expect(screen.getByText(new RegExp(formatarAgendadoPara(valor) as string))).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Efetuar disparo/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Agendar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Teste Agendamento",
          status: "agendada",
          agendado_para: new Date(valor).toISOString(),
        }),
      ]),
    );
    expect(sendCalls.length).toBe(0);
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("Disparo agendado para"),
    );
  });

  it("validação: data no passado não abre a revisão e avisa", async () => {
    await abrirFormularioPreenchido();
    escolherAgendar(valorDatetimeLocal(-1));
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "A data do agendamento precisa ser no futuro",
      ),
    );
    expect(screen.queryByText("Revise antes de enviar")).toBeNull();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("validação: agendar sem data não abre a revisão e avisa", async () => {
    await abrirFormularioPreenchido();
    fireEvent.click(screen.getByRole("button", { name: /Agendar para/ }));
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Escolha a data e a hora do agendamento",
      ),
    );
    expect(screen.queryByText("Revise antes de enviar")).toBeNull();
    expect(insertMock).not.toHaveBeenCalled();
  });
});

describe("lista e detalhe: disparo agendado", () => {
  const ISO = "2026-12-20T12:00:00+00:00";

  it("a tabela do grupo mostra o badge 'Agendada' e a data; o detalhe repete a data", async () => {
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
        id: "d-ag",
        name: "Disparo futuro",
        status: "agendada",
        sent: 0,
        failed: 0,
        campanha_id: "camp-1",
        instancia: "STK-3",
        numbers: ["556299190117"],
        created_at: "2026-12-09T00:00:00Z",
        agendado_para: ISO,
      },
    ];
    render(<CampanhasConteudo />);
    await screen.findByText("GD Teste");
    fireEvent.click(screen.getByText("GD Teste"));
    expect(await screen.findByText("Disparo futuro")).not.toBeNull();
    // Cartão do grupo + linha da tabela: os dois mostram o badge.
    expect(screen.getAllByText("Agendada").length).toBeGreaterThanOrEqual(2);
    const formatada = formatarAgendadoPara(ISO) as string;
    expect(screen.getByText(new RegExp(`🗓 ${formatada}`))).not.toBeNull();

    // Detalhe do disparo: a data agendada aparece junto do "Criado em".
    fireEvent.click(screen.getByText("Disparo futuro"));
    expect(await screen.findByText(/Agendado para:/)).not.toBeNull();
    expect(screen.getByText(new RegExp(`🗓 Agendado para: ${formatada}`))).not.toBeNull();
  });
});
