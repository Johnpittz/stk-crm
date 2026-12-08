// @vitest-environment jsdom
/**
 * FASE 2 (08/12) — envio em um clique com revisão (estilo Meta Ads).
 *
 * O que cobre:
 * - `montarResumoRevisao`: o resumo que o modal mostra antes de confirmar.
 * - O fluxo de revisão no componente: abre o resumo, "Voltar e revisar"
 *   preserva os dados, "Efetuar disparo" dispara de fato (insert como
 *   rascunho + /api/bulk/send), "Salvar como rascunho" cria sem enviar.
 * - A ausência do botão Enviar no detalhe: um rascunho na tabela não
 *   tem mais como ser enviado por ali.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { montarResumoRevisao, CampanhasConteudo } from "./campanhas-conteudo";
import { toast } from "sonner";

// jsdom não implementa scrollIntoView — o Radix Select chama ao abrir o
// menu e o erro derrubava a árvore inteira (sem error boundary).
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ---------------------------------------------------------------------------
// Supabase fake: o componente lê campanhas/disparos no mount e insere na
// criação. O `from('bulk_campaigns')` respeita os filtros de campanha_id
// que o loadCampanhas usa, para o teste do detalhe ver o rascunho certo.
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

// O createClient real devolve uma instância NOVA a cada chamada — no
// componente isso faz o efeito de mount rodar em loop (cada render cria
// outro cliente). O mock devolve um singleton, para o efeito rodar uma
// só vez no teste. (O loop existe em produção também; é pré-existente e
// fora do escopo da Fase 2.)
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
      single: () => Promise.resolve({ data: { id: "novo-1" }, error: null }),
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

describe("montarResumoRevisao — o resumo do modal de revisão", () => {
  const base = {
    nome: "Envio 1",
    tipoEnvio: "avulso" as const,
    instanceName: "STK-3",
    mapaNumeros: { "STK-3": "556299190117" },
    telefoneAvulso: "556299190117, 556299190118",
    contatosImportados: [] as Array<{ nome?: string; telefone?: string }>,
    publicoRemarketing: null as { contatos?: any[] } | null,
    fluxoSteps: [] as Array<{ type: "text" | "image"; content?: string; name?: string }>,
    mensagem: "Olá {{nome}}!",
    disparoImage: null as { name?: string } | null,
    intervalo: 5,
    intervaloPassos: 2,
    delayInicial: 0,
    campanhaNome: null as string | null,
  };

  it("avulso: conta os números, resolve a origem e mostra a mensagem única", () => {
    const r = montarResumoRevisao(base);
    expect(r.totalContatos).toBe(2);
    expect(r.origem).toBe("STK-3 · +55 62 9919-0117");
    expect(r.tipoRotulo).toBe("Avulso");
    expect(r.mensagemUnica).toBe("Olá {{nome}}!");
    expect(r.passos).toEqual([]);
    expect(r.campanha).toBe("Sem campanha (avulso)");
  });

  it("massa: total vem da planilha; remarketing: total vem do público calculado", () => {
    const massa = montarResumoRevisao({
      ...base,
      tipoEnvio: "massa",
      contatosImportados: [
        { nome: "A", telefone: "1" },
        { nome: "B", telefone: "2" },
        { nome: "C", telefone: "3" },
      ],
    });
    expect(massa.totalContatos).toBe(3);
    expect(massa.tipoRotulo).toBe("Em Massa");

    const remarketing = montarResumoRevisao({
      ...base,
      tipoEnvio: "remarketing",
      publicoRemarketing: { contatos: [{ telefone: "1" }, { telefone: "2" }] },
    });
    expect(remarketing.totalContatos).toBe(2);
    expect(remarketing.tipoRotulo).toBe("Remarketing");
  });

  it("fluxo: resume os passos (texto truncado, imagem pelo nome) e esconde a mensagem única", () => {
    const r = montarResumoRevisao({
      ...base,
      fluxoSteps: [
        { type: "text", content: "Primeira mensagem do fluxo" },
        { type: "image", name: "arte.png" },
        { type: "text", content: "x".repeat(100) },
      ],
      mensagem: "não deve aparecer",
    });
    expect(r.passos).toEqual([
      { tipo: "texto", resumo: "Primeira mensagem do fluxo" },
      { tipo: "imagem", resumo: "arte.png" },
      { tipo: "texto", resumo: `${"x".repeat(80)}…` },
    ]);
    expect(r.mensagemUnica).toBeNull();
  });

  it("origem sem WhatsApp mostra traço; sem número no mapa mostra só o nome da sessão", () => {
    expect(montarResumoRevisao({ ...base, instanceName: "" }).origem).toBe("—");
    expect(
      montarResumoRevisao({ ...base, instanceName: "STK-9", mapaNumeros: {} }).origem,
    ).toBe("STK-9");
  });

  it("intervalos e campanha vinculada vão para o resumo; imagem única aparece sem fluxo", () => {
    const r = montarResumoRevisao({
      ...base,
      intervalo: 10,
      intervaloPassos: 3,
      delayInicial: 30,
      campanhaNome: "GD Teste",
      disparoImage: { name: "foto.jpg" },
    });
    expect(r.intervalo).toBe(10);
    expect(r.intervaloPassos).toBe(3);
    expect(r.delayInicial).toBe(30);
    expect(r.campanha).toBe("GD Teste");
    expect(r.imagemUnica).toBe("foto.jpg");
  });
});

describe("fluxo de revisão no componente (avulso)", () => {
  async function abrirFormularioPreenchido() {
    render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Disparo/ }));
    fireEvent.change(screen.getByPlaceholderText("Ex: Envio 1 - Clientes Ativos"), {
      target: { value: "Teste Fase 2" },
    });
    // WhatsApp (Radix Select): abre e escolhe a instância.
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

  it("revisão: abre o resumo, voltar preserva os dados, confirmar dispara de fato", async () => {
    await abrirFormularioPreenchido();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText("Teste Fase 2")).not.toBeNull();
    expect(screen.getByText(/2 mensagem\(ns\)/)).not.toBeNull();

    // Voltar e revisar: o formulário volta com os dados intactos.
    fireEvent.click(screen.getByRole("button", { name: /Voltar e revisar/ }));
    expect(
      (screen.getByPlaceholderText("Ex: Envio 1 - Clientes Ativos") as HTMLInputElement).value,
    ).toBe("Teste Fase 2");

    // Confirmar: cria como rascunho e promove para running via /api/bulk/send.
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await screen.findByText("Revise antes de enviar");
    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(sendCalls.length).toBe(1));
    expect(sendCalls[0]).toEqual({ campaignId: "novo-1" });
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ status: "rascunho", name: "Teste Fase 2" }),
      ]),
    );
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Disparo iniciado!"));
  });

  it("salvar como rascunho: cria sem chamar o envio", async () => {
    await abrirFormularioPreenchido();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await screen.findByText("Revise antes de enviar");
    fireEvent.click(screen.getByRole("button", { name: /Salvar como rascunho/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(sendCalls.length).toBe(0);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Rascunho salvo!"));
  });
});

describe("detalhe do grupo: sem botão Enviar", () => {
  it("um rascunho na tabela não tem mais como ser enviado por ali", async () => {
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
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    DISPAROS_DB = [
      {
        id: "d-1",
        name: "Rascunho teste",
        status: "rascunho",
        sent: 0,
        failed: 0,
        campanha_id: "camp-1",
        instancia: "STK-3",
        numbers: ["556299190117"],
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    render(<CampanhasConteudo />);
    await screen.findByText("GD Teste");
    fireEvent.click(screen.getByText("GD Teste"));
    expect(await screen.findByText("Rascunho teste")).not.toBeNull();
    expect(screen.queryByTitle("Enviar disparo")).toBeNull();
  });
});
