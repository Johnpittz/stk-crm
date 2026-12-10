// @vitest-environment jsdom
/**
 * AGENDAMENTO FASE 3 (10/12) — os dois refinamentos do agendamento:
 *
 * A) EDITAR AGENDAMENTO — disparo 'agendada' ganha a ação "Editar
 *    agendamento" (lista e detalhe): diálogo com a data/hora
 *    pré-preenchida e, se o disparo tem `por_dia`, a cota editável
 *    junto. Salvar é um update direto em bulk_campaigns (o mesmo
 *    caminho de pararDisparo) — o worker promove pela coluna.
 *
 * B) JANELA DE HORÁRIO — bloco "Janela de horário" nos campos comuns
 *    do Novo Disparo: ligada, grava `janela_inicio`/`janela_fim`
 *    (migration 112) e a revisão mostra "Janela: HH:MM às HH:MM";
 *    desligada, o body NÃO ganha os campos (criação idêntica à de
 *    antes da migration). Fim <= início barra a revisão (janela que
 *    vira a meia-noite não é suportada nesta versão).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import {
  montarResumoRevisao,
  mapearRascunhoParaFormulario,
  formatarJanelaEnvio,
  normalizarHora,
  paraDatetimeLocal,
  CampanhasConteudo,
} from "./campanhas-conteudo";
import { toast } from "sonner";

// jsdom não implementa scrollIntoView — o Radix Select chama ao abrir.
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ---------------------------------------------------------------------------
// Supabase fake (padrão das Fases 1/2) + captura dos updates, para
// provar o caminho de escrita do "Editar agendamento".
// ---------------------------------------------------------------------------
const insertMock = vi.fn();
const updateMock = vi.fn();
const deleteMock = vi.fn();
let CAMPANHAS_DB: any[] = [];
let DISPAROS_DB: any[] = [];

function supabaseFrom(table: string) {
  if (table === "campanhas") {
    const builder: any = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      is: () => builder,
      limit: () => builder,
      insert: (rows: any[]) => {
        insertMock(rows);
        const b: any = {
          select: () => b,
          limit: () => b,
          single: () =>
            Promise.resolve({ data: { id: "camp-tecnica", ...rows[0] }, error: null }),
          then: (resolve: any, reject: any) =>
            Promise.resolve({ data: rows, error: null }).then(resolve, reject),
        };
        return b;
      },
      update: (payload: any) => {
        updateMock(payload);
        return builder;
      },
      single: () => Promise.resolve({ data: CAMPANHAS_DB[0] ?? null, error: null }),
      then: (resolve: any, reject: any) =>
        Promise.resolve({ data: CAMPANHAS_DB, error: null }).then(resolve, reject),
    };
    return builder;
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
        const b: any = {
          select: () => b,
          single: () => Promise.resolve({ data: { id: "novo-1" }, error: null }),
          then: (resolve: any, reject: any) =>
            Promise.resolve({ data: rows, error: null }).then(resolve, reject),
        };
        return b;
      },
      update: (payload: any) => {
        updateMock(payload);
        return builder;
      },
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
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    is: () => builder,
    limit: () => builder,
    update: (payload: any) => {
      updateMock(payload);
      return builder;
    },
    single: () => Promise.resolve({ data: null, error: null }),
    then: (resolve: any, reject: any) =>
      Promise.resolve({ data: [], error: null }).then(resolve, reject),
  };
  return builder;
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
  updateMock.mockClear();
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

const CAMPANHA_BASE = {
  id: "camp-1",
  nome: "GD Teste",
  descricao: "desc",
  tipo: "promocional",
  status: "em_andamento",
  data_inicio: "",
  data_fim: "",
  meta: 0,
  created_at: "2026-12-09T00:00:00Z",
};

// ---------------------------------------------------------------------------
// Helpers puros da janela + pré-preenchimento do diálogo de edição
// ---------------------------------------------------------------------------
describe("helpers da Fase 3 (janela e datetime-local)", () => {
  it("normalizarHora: aceita HH:MM e HH:MM:SS; inválido vira null", () => {
    expect(normalizarHora("08:00")).toBe("08:00");
    expect(normalizarHora("08:00:00")).toBe("08:00");
    expect(normalizarHora("8:05")).toBe("08:05");
    expect(normalizarHora("25:00")).toBeNull();
    expect(normalizarHora("")).toBeNull();
    expect(normalizarHora(null)).toBeNull();
    expect(normalizarHora(undefined)).toBeNull();
  });

  it("formatarJanelaEnvio: 'HH:MM às HH:MM' ou null", () => {
    expect(formatarJanelaEnvio("08:00:00", "18:00:00")).toBe("08:00 às 18:00");
    expect(formatarJanelaEnvio("09:30", "17:45")).toBe("09:30 às 17:45");
    expect(formatarJanelaEnvio(null, "18:00")).toBeNull();
    expect(formatarJanelaEnvio("08:00", null)).toBeNull();
    expect(formatarJanelaEnvio(null, null)).toBeNull();
  });

  it("paraDatetimeLocal: ISO do banco vira o valor do input (hora local)", () => {
    const local = new Date(2026, 11, 15, 14, 30); // 15/12/2026 14:30 local
    expect(paraDatetimeLocal(local.toISOString())).toBe("2026-12-15T14:30");
    expect(paraDatetimeLocal("")).toBe("");
    expect(paraDatetimeLocal(null)).toBe("");
    expect(paraDatetimeLocal("não é data")).toBe("");
  });
});

describe("montarResumoRevisao — janela de horário", () => {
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

  it("com janela: o resumo traz 'HH:MM às HH:MM'", () => {
    const r = montarResumoRevisao({ ...base, janelaInicio: "08:00", janelaFim: "18:00" });
    expect(r.janelaEnvio).toBe("08:00 às 18:00");
  });

  it("sem janela: janelaEnvio é null", () => {
    expect(montarResumoRevisao(base).janelaEnvio).toBeNull();
    expect(
      montarResumoRevisao({ ...base, janelaInicio: null, janelaFim: null }).janelaEnvio,
    ).toBeNull();
  });
});

describe("mapearRascunhoParaFormulario — janela", () => {
  it("rascunho com janela devolve os horários normalizados; sem, devolve null", () => {
    const com = mapearRascunhoParaFormulario({
      id: "r1", tipo: "avulso", numbers: ["556299190117"],
      janela_inicio: "08:00:00", janela_fim: "18:00:00",
    });
    expect(com.janelaInicio).toBe("08:00");
    expect(com.janelaFim).toBe("18:00");
    const sem = mapearRascunhoParaFormulario({
      id: "r2", tipo: "avulso", numbers: ["556299190117"],
    });
    expect(sem.janelaInicio).toBeNull();
    expect(sem.janelaFim).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Fluxo da janela no formulário de criação
// ---------------------------------------------------------------------------
describe("fluxo da janela no componente (avulso)", () => {
  async function abrirFormularioPreenchido() {
    render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Disparo/ }));
    fireEvent.change(screen.getByPlaceholderText("Ex: Envio 1 - Clientes Ativos"), {
      target: { value: "Teste Janela" },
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
  }

  function ativarJanela(inicio?: string, fim?: string) {
    fireEvent.click(screen.getByRole("button", { name: /Só dentro de um horário/ }));
    const inputs = document.querySelectorAll('input[type="time"]');
    expect(inputs.length).toBe(2);
    if (inicio !== undefined) {
      fireEvent.change(inputs[0], { target: { value: inicio } });
    }
    if (fim !== undefined) {
      fireEvent.change(inputs[1], { target: { value: fim } });
    }
  }

  it("janela ativa: a revisão mostra 'Janela: ...' e a criação grava os dois campos", async () => {
    await abrirFormularioPreenchido();
    ativarJanela("09:00", "17:00");

    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/09:00 às 17:00/)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ janela_inicio: "09:00", janela_fim: "17:00" }),
      ]),
    );
    expect(sendCalls.length).toBe(1);
  });

  it("sem janela (padrão): o body NÃO ganha janela_inicio/janela_fim", async () => {
    await abrirFormularioPreenchido();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.queryByText(/Janela:/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    const linhas = insertMock.mock.calls
      .flatMap((c: any[]) => c[0] as any[])
      .filter((r: any) => r && r.name === "Teste Janela");
    expect(linhas.length).toBe(1);
    expect(linhas[0]).not.toHaveProperty("janela_inicio");
    expect(linhas[0]).not.toHaveProperty("janela_fim");
    expect(sendCalls.length).toBe(1);
  });

  it("validação: fim antes do início (virada de meia-noite) barra a revisão", async () => {
    await abrirFormularioPreenchido();
    ativarJanela("18:00", "08:00");
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "O fim da janela precisa ser depois do início (janela que vira a meia-noite ainda não é suportada)",
      ),
    );
    expect(screen.queryByText("Revise antes de enviar")).toBeNull();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("janela + agendar: grava 'agendada' com a janela, sem enviar", async () => {
    await abrirFormularioPreenchido();
    ativarJanela(); // padrões 08:00–18:00
    fireEvent.click(screen.getByRole("button", { name: /Agendar para/ }));
    const input = document.querySelector('input[type="datetime-local"]');
    expect(input).not.toBeNull();
    fireEvent.change(input as Element, { target: { value: valorDatetimeLocal(2) } });

    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/08:00 às 18:00/)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Agendar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          status: "agendada",
          janela_inicio: "08:00",
          janela_fim: "18:00",
        }),
      ]),
    );
    expect(sendCalls.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Lista e detalhe: selo da janela
// ---------------------------------------------------------------------------
describe("lista e detalhe: disparo com janela", () => {
  it("a tabela mostra o selo '🕐 ...'; o detalhe mostra a janela", async () => {
    CAMPANHAS_DB = [CAMPANHA_BASE];
    DISPAROS_DB = [
      {
        id: "d-janela",
        name: "Planilha comercial",
        status: "running",
        sent: 3,
        failed: 0,
        campanha_id: "camp-1",
        instancia: "STK-3",
        numbers: ["556299190117"],
        created_at: "2026-12-09T00:00:00Z",
        janela_inicio: "08:00:00",
        janela_fim: "18:00:00",
      },
    ];
    render(<CampanhasConteudo />);
    await screen.findByText("GD Teste");
    fireEvent.click(screen.getByText("GD Teste"));
    expect(await screen.findByText("Planilha comercial")).not.toBeNull();
    expect(screen.getByText(/🕐 08:00 às 18:00/)).not.toBeNull();

    fireEvent.click(screen.getByText("Planilha comercial"));
    expect(await screen.findByText(/Janela de envio: 08:00 às 18:00/)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Refinamento A — Editar agendamento
// ---------------------------------------------------------------------------
describe("editar agendamento (disparo 'agendada')", () => {
  const AGENDADO_PARA = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();

  function montarLista(disparo: any) {
    CAMPANHAS_DB = [CAMPANHA_BASE];
    DISPAROS_DB = [disparo];
  }

  async function abrirDialogoEdicao() {
    render(<CampanhasConteudo />);
    await screen.findByText("GD Teste");
    fireEvent.click(screen.getByText("GD Teste"));
    const botao = await screen.findByTitle("Editar agendamento");
    fireEvent.click(botao);
    expect(await screen.findByText("Editar agendamento", { selector: "h2" })).not.toBeNull();
  }

  it("abre pré-preenchido (data atual + ritmo) e salvar grava os dois campos", async () => {
    montarLista({
      id: "d-ag",
      name: "Campanha agendada",
      status: "agendada",
      sent: 0,
      failed: 0,
      campanha_id: "camp-1",
      instancia: "STK-3",
      numbers: ["556299190117"],
      created_at: "2026-12-09T00:00:00Z",
      agendado_para: AGENDADO_PARA,
      por_dia: 30,
    });
    await abrirDialogoEdicao();

    const inputData = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(inputData).not.toBeNull();
    expect(inputData.value).toBe(paraDatetimeLocal(AGENDADO_PARA));
    const inputRitmo = document.querySelector('input[type="number"]') as HTMLInputElement;
    expect(inputRitmo).not.toBeNull();
    expect(inputRitmo.value).toBe("30");

    const novoValor = valorDatetimeLocal(5);
    fireEvent.change(inputData, { target: { value: novoValor } });
    fireEvent.change(inputRitmo, { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar agendamento/ }));

    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    expect(updateMock).toHaveBeenCalledWith({
      agendado_para: new Date(novoValor).toISOString(),
      por_dia: 50,
    });
    expect(toast.success).toHaveBeenCalled();
  });

  it("validação: data no passado não salva e avisa", async () => {
    montarLista({
      id: "d-ag2",
      name: "Campanha agendada 2",
      status: "agendada",
      sent: 0,
      failed: 0,
      campanha_id: "camp-1",
      instancia: "STK-3",
      numbers: ["556299190117"],
      created_at: "2026-12-09T00:00:00Z",
      agendado_para: AGENDADO_PARA,
    });
    await abrirDialogoEdicao();

    const inputData = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(inputData, { target: { value: valorDatetimeLocal(-1) } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar agendamento/ }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("A data do agendamento precisa ser no futuro"),
    );
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("sem ritmo: o diálogo não mostra a cota e o update só leva a data", async () => {
    montarLista({
      id: "d-ag3",
      name: "Campanha agendada 3",
      status: "agendada",
      sent: 0,
      failed: 0,
      campanha_id: "camp-1",
      instancia: "STK-3",
      numbers: ["556299190117"],
      created_at: "2026-12-09T00:00:00Z",
      agendado_para: AGENDADO_PARA,
    });
    await abrirDialogoEdicao();

    expect(document.querySelector('input[type="number"]')).toBeNull();
    const inputData = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    const novoValor = valorDatetimeLocal(4);
    fireEvent.change(inputData, { target: { value: novoValor } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar agendamento/ }));

    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    const payload = updateMock.mock.calls[0][0];
    expect(payload).toEqual({ agendado_para: new Date(novoValor).toISOString() });
    expect(payload).not.toHaveProperty("por_dia");
  });
});
