// @vitest-environment jsdom
/**
 * RETOMAR RASCUNHO — antes de publicar a Fase 2 (08/12).
 *
 * O que cobre:
 * - `mapearRascunhoParaFormulario`: a linha do banco vira estado do
 *   formulário (avulso/massa/remarketing, fluxo com imagem por URL,
 *   imagem única, tipo ausente).
 * - O fluxo no componente: o rascunho abre pré-preenchido no diálogo,
 *   dá para editar, revisar e "Efetuar disparo" — que ATUALIZA a linha
 *   (sem insert, sem duplicata) e chama /api/bulk/send com o id dela.
 * - "Salvar como rascunho" no retomado atualiza sem enviar.
 * - Rascunho que sumiu no meio do caminho: cria de novo (fallback).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { mapearRascunhoParaFormulario, CampanhasConteudo } from "./campanhas-conteudo";
import { toast } from "sonner";

// jsdom não implementa scrollIntoView — o Radix Select chama ao abrir o
// menu e o erro derrubava a árvore inteira (sem error boundary).
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ---------------------------------------------------------------------------
// Supabase fake (mesmo padrão do teste da Fase 2, com update rastreado):
// o componente lê campanhas/disparos no mount, busca a linha completa no
// retomar e insere/atualiza na criação. O `single()` devolve a linha do
// eq('id', ...) quando é select, e respeita UPDATE_BEHAVIOR no update.
// ---------------------------------------------------------------------------
const insertMock = vi.fn();
const updateMock = vi.fn();
const deleteMock = vi.fn();
let UPDATE_BEHAVIOR: "ok" | "missing" = "ok";
let CAMPANHAS_DB: any[] = [];
let DISPAROS_DB: any[] = [];

type Filtro = { col: string; val: any; op: string };

function makeTableBuilder(db: any[]) {
  let lastOp: "select" | "insert" | "update" | "delete" | null = null;
  let filtros: Filtro[] = [];
  let insertRows: any[] = [];
  const builder: any = {
    select: () => {
      if (!lastOp) lastOp = "select";
      return builder;
    },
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
      lastOp = "insert";
      insertMock(rows);
      insertRows = rows.map((r: any, i: number) => ({ ...r, id: r.id || `novo-${i}` }));
      return builder;
    },
    update: (rows: any) => {
      lastOp = "update";
      updateMock(rows);
      return builder;
    },
    delete: () => {
      lastOp = "delete";
      deleteMock();
      return builder;
    },
    single: () => {
      if (lastOp === "insert") return Promise.resolve({ data: { id: "novo-1" }, error: null });
      if (lastOp === "update") {
        if (UPDATE_BEHAVIOR === "missing") {
          return Promise.resolve({ data: null, error: { code: "PGRST116", message: "no rows" } });
        }
        return Promise.resolve({ data: { id: "rasc-1" }, error: null });
      }
      const idFiltro = filtros.find((f) => f.col === "id" && f.op === "eq");
      const row = idFiltro ? (db.find((d: any) => d.id === idFiltro.val) ?? null) : (db[0] ?? null);
      return Promise.resolve({ data: row, error: row ? null : { code: "PGRST116", message: "no rows" } });
    },
    then: (resolve: any, reject: any) => {
      if (lastOp === "insert") {
        return Promise.resolve({ data: insertRows, error: null }).then(resolve, reject);
      }
      let data = db;
      for (const f of filtros) {
        if (f.op === "eq" && f.col === "campanha_id") data = data.filter((d: any) => d.campanha_id === f.val);
        if (f.op === "is" && f.col === "campanha_id" && f.val === null) {
          data = data.filter((d: any) => d.campanha_id == null);
        }
      }
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    },
  };
  return builder;
}

function supabaseFrom(table: string) {
  if (table === "campanhas") return makeTableBuilder(CAMPANHAS_DB);
  if (table === "bulk_campaigns") return makeTableBuilder(DISPAROS_DB);
  return makeTableBuilder([]);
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

const consumido = vi.fn();

const CAMP_GD = {
  id: "camp-1",
  nome: "GD Teste",
  descricao: "desc",
  tipo: "promocional",
  status: "em_andamento",
  data_inicio: "",
  data_fim: "",
  meta: 0,
  created_at: "2026-12-08T00:00:00Z",
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  sendCalls.length = 0;
  insertMock.mockClear();
  updateMock.mockClear();
  deleteMock.mockClear();
  consumido.mockClear();
  (toast.success as any).mockClear?.();
  (toast.error as any).mockClear?.();
  UPDATE_BEHAVIOR = "ok";
  CAMPANHAS_DB = [];
  DISPAROS_DB = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("mapearRascunhoParaFormulario — a linha vira estado do formulário", () => {
  it("avulso: números viram texto (um por linha), mensagem e intervalos voltam", () => {
    const f = mapearRascunhoParaFormulario({
      id: "rasc-1",
      name: "Envio avulso",
      message: "Olá {{nome}}!",
      numbers: [
        { nome: "Ana", telefone: "556299190117" },
        "556299190118",
      ],
      tipo: "avulso",
      instancia: "STK-3",
      intervalo: 7,
      intervalo_passos: 3,
      delay_inicial: 10,
      promocao_id: "promo-1",
      campanha_id: "camp-1",
    });
    expect(f.tipoEnvio).toBe("avulso");
    expect(f.novoDisparo.nome).toBe("Envio avulso");
    expect(f.novoDisparo.mensagem).toBe("Olá {{nome}}!");
    expect(f.novoDisparo.telefone_avulso).toBe("556299190117\n556299190118");
    expect(f.novoDisparo.instanceName).toBe("STK-3");
    expect(f.novoDisparo.intervalo).toBe(7);
    expect(f.novoDisparo.intervalo_passos).toBe(3);
    expect(f.novoDisparo.delay_inicial).toBe(10);
    expect(f.novoDisparo.promocao_id).toBe("promo-1");
    expect(f.campanhaId).toBe("camp-1");
    expect(f.contatosImportados).toEqual([]);
    expect(f.publicoRemarketing).toBeNull();
    expect(f.rascunhoId).toBe("rasc-1");
  });

  it("massa: números viram contatos importados; remarketing: público vem da regra", () => {
    const massa = mapearRascunhoParaFormulario({
      id: "rasc-2",
      name: "Massa",
      numbers: [
        { nome: "A", telefone: "556299190117" },
        { nome: "B", telefone: "556299190118" },
      ],
      tipo: "massa",
      campanha_id: null,
    });
    expect(massa.tipoEnvio).toBe("massa");
    expect(massa.contatosImportados).toEqual([
      { nome: "A", telefone: "556299190117" },
      { nome: "B", telefone: "556299190118" },
    ]);
    expect(massa.novoDisparo.telefone_avulso).toBe("");

    const remarketing = mapearRascunhoParaFormulario({
      id: "rasc-3",
      name: "Remarketing",
      numbers: [{ nome: "", telefone: "556299190117" }],
      tipo: "remarketing",
      regra: { janela_horas: 24, nao_rematar_dias: 7 },
      campanha_id: "camp-1",
    });
    expect(remarketing.tipoEnvio).toBe("remarketing");
    expect(remarketing.publicoRemarketing?.contatos).toEqual([{ nome: "", telefone: "556299190117" }]);
    expect(remarketing.publicoRemarketing?.total).toBe(1);
    expect(remarketing.publicoRemarketing?.janela_horas).toBe(24);
    expect(remarketing.publicoRemarketing?.nao_rematar_dias).toBe(7);
  });

  it("fluxo: texto intacto, imagem por URL reaproveitada sem base64; imagem única volta como preview", () => {
    const f = mapearRascunhoParaFormulario({
      id: "rasc-4",
      name: "Fluxo",
      message: "",
      numbers: ["556299190117"],
      tipo: "avulso",
      fluxo_mensagens: [
        { type: "text", content: "Primeira" },
        { type: "image", url: "https://storage/disparos/arte.jpg", mimetype: "image/jpeg" },
      ],
    });
    expect(f.fluxoSteps).toHaveLength(2);
    expect(f.fluxoSteps[0]).toMatchObject({ type: "text", content: "Primeira" });
    expect(f.fluxoSteps[1]).toMatchObject({
      type: "image",
      url: "https://storage/disparos/arte.jpg",
      preview: "https://storage/disparos/arte.jpg",
    });
    expect(f.fluxoSteps[1].base64).toBeUndefined();
    expect(f.disparoImage).toBeNull();

    const unica = mapearRascunhoParaFormulario({
      id: "rasc-5",
      name: "Imagem única",
      message: "Olha a foto",
      numbers: ["556299190117"],
      tipo: "avulso",
      imagem_url: "https://storage/disparos/foto.jpg",
    });
    expect(unica.fluxoSteps).toEqual([]);
    expect(unica.disparoImage?.preview).toBe("https://storage/disparos/foto.jpg");
    expect(unica.disparoImage?.base64).toBe("");
    expect(unica.imagemUrl).toBe("https://storage/disparos/foto.jpg");
  });

  it("tipo ausente/inválido vira avulso; fluxo em string JSON é parseado", () => {
    const f = mapearRascunhoParaFormulario({
      id: "rasc-6",
      name: "Antigo",
      numbers: [],
      fluxo_mensagens: JSON.stringify([{ type: "text", content: "Oi" }]),
    });
    expect(f.tipoEnvio).toBe("avulso");
    expect(f.fluxoSteps).toHaveLength(1);
    expect(f.fluxoSteps[0]).toMatchObject({ type: "text", content: "Oi" });
  });
});

describe("retomar rascunho no componente", () => {
  const RASC_AVULSO = {
    id: "rasc-1",
    name: "Rascunho avulso",
    message: "Olá!",
    numbers: [
      { nome: "Ana", telefone: "556299190117" },
      { nome: "", telefone: "556299190118" },
    ],
    tipo: "avulso",
    instancia: "STK-3",
    intervalo: 5,
    intervalo_passos: 2,
    delay_inicial: 0,
    campanha_id: "camp-1",
    status: "rascunho",
    sent: 0,
    failed: 0,
    created_at: "2026-12-08T00:00:00Z",
  };

  async function renderRetomado(id = "rasc-1") {
    render(<CampanhasConteudo rascunhoParaRetomarId={id} aoRetomarConsumido={consumido} />);
    await screen.findByText("DISPAROS");
    const nome = (await screen.findByPlaceholderText(
      "Ex: Envio 1 - Clientes Ativos",
    )) as HTMLInputElement;
    return nome;
  }

  it("retoma avulso pré-preenchido, edita, revisa e efetua atualizando (sem duplicar)", async () => {
    CAMPANHAS_DB = [CAMP_GD];
    DISPAROS_DB = [RASC_AVULSO];
    const nome = await renderRetomado();
    expect(nome.value).toBe("Rascunho avulso");
    const telefones = screen.getByPlaceholderText(/556299190117/) as HTMLTextAreaElement;
    expect(telefones.value).toContain("556299190117");
    expect(telefones.value).toContain("556299190118");
    expect(
      (screen.getByPlaceholderText("Se não quiser usar fluxo, digite uma mensagem única aqui...") as HTMLTextAreaElement).value,
    ).toBe("Olá!");
    const vinculo = screen.getByText(/Vinculado à campanha:/).closest("p");
    expect(vinculo?.textContent || "").toContain("GD Teste");
    await waitFor(() => expect(consumido).toHaveBeenCalledTimes(1));

    // Editar depois de retomar: o update tem que levar o nome novo.
    fireEvent.change(nome, { target: { value: "Rascunho avulso (editado)" } });
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/2 mensagem\(ns\)/)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(sendCalls.length).toBe(1));
    expect(sendCalls[0]).toEqual({ campaignId: "rasc-1" });
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Rascunho avulso (editado)" }),
    );
    const payload = updateMock.mock.calls[0][0];
    expect("sent" in payload).toBe(false);
    expect("failed" in payload).toBe(false);
    expect(insertMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Disparo iniciado!"));
  });

  it("salvar como rascunho no retomado atualiza sem enviar", async () => {
    CAMPANHAS_DB = [CAMP_GD];
    DISPAROS_DB = [RASC_AVULSO];
    await renderRetomado();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await screen.findByText("Revise antes de enviar");
    fireEvent.click(screen.getByRole("button", { name: /Salvar como rascunho/ }));
    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    expect(sendCalls.length).toBe(0);
    expect(insertMock).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Rascunho atualizado!"));
  });

  it("rascunho sumiu no meio do caminho: cria de novo sem travar", async () => {
    UPDATE_BEHAVIOR = "missing";
    CAMPANHAS_DB = [CAMP_GD];
    DISPAROS_DB = [RASC_AVULSO];
    await renderRetomado();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await screen.findByText("Revise antes de enviar");
    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(insertMock).toHaveBeenCalled());
    expect(updateMock).toHaveBeenCalled();
    await waitFor(() => expect(sendCalls.length).toBe(1));
    expect(sendCalls[0]).toEqual({ campaignId: "novo-1" });
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Disparo iniciado!"));
  });

  it("retoma remarketing com o público do rascunho e efetua sem duplicar", async () => {
    CAMPANHAS_DB = [CAMP_GD];
    DISPAROS_DB = [
      {
        id: "rasc-1",
        name: "Remarketing retomado",
        message: "Oi, sumido!",
        numbers: [
          { nome: "A", telefone: "556299190117" },
          { nome: "B", telefone: "556299190118" },
        ],
        tipo: "remarketing",
        regra: { janela_horas: 24, nao_rematar_dias: 7 },
        instancia: "STK-3",
        campanha_id: "camp-1",
        status: "rascunho",
        sent: 0,
        failed: 0,
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    const nome = await renderRetomado();
    expect(nome.value).toBe("Remarketing retomado");
    const linhaPublico = screen.getByText("conversa(s) sem resposta serão retomadas");
    expect(linhaPublico.textContent || "").toContain("2");
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await screen.findByText("Revise antes de enviar");
    expect(screen.getByText(/2 mensagem\(ns\)/)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(sendCalls.length).toBe(1));
    expect(sendCalls[0]).toEqual({ campaignId: "rasc-1" });
    expect(updateMock).toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("retoma massa com os contatos da planilha", async () => {
    CAMPANHAS_DB = [];
    DISPAROS_DB = [
      {
        id: "rasc-1",
        name: "Massa retomada",
        message: "",
        numbers: [
          { nome: "A", telefone: "556299190117" },
          { nome: "B", telefone: "556299190118" },
          { nome: "C", telefone: "556299190119" },
        ],
        tipo: "massa",
        instancia: "STK-3",
        campanha_id: null,
        status: "rascunho",
        sent: 0,
        failed: 0,
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    const nome = await renderRetomado();
    expect(nome.value).toBe("Massa retomada");
    expect(
      screen.getByRole("button", { name: /Revisar e disparar \(3 contatos\)/ }),
    ).not.toBeNull();
  });

  it("fluxo com imagem por URL: revisão mostra os passos e o envio não re-sobe a imagem", async () => {
    CAMPANHAS_DB = [];
    DISPAROS_DB = [
      {
        id: "rasc-1",
        name: "Fluxo retomado",
        message: "",
        numbers: ["556299190117"],
        tipo: "avulso",
        fluxo_mensagens: [
          { type: "text", content: "Olá!" },
          { type: "image", url: "https://storage/disparos/arte.jpg", mimetype: "image/jpeg" },
        ],
        instancia: "STK-3",
        campanha_id: null,
        status: "rascunho",
        sent: 0,
        failed: 0,
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    await renderRetomado();
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    await screen.findByText("Revise antes de enviar");
    expect(screen.getByText(/Fluxo de mensagens \(2 passo/)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Efetuar disparo/ }));
    await waitFor(() => expect(sendCalls.length).toBe(1));
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        fluxo_mensagens: expect.arrayContaining([
          expect.objectContaining({ type: "image", url: "https://storage/disparos/arte.jpg" }),
        ]),
      }),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/upload-media"),
      expect.anything(),
    );
  });

  it("rascunho inexistente: avisa e não abre o diálogo", async () => {
    CAMPANHAS_DB = [];
    DISPAROS_DB = [];
    render(<CampanhasConteudo rascunhoParaRetomarId="inexistente" aoRetomarConsumido={consumido} />);
    await screen.findByText("DISPAROS");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Não encontrei esse rascunho")),
    );
    expect(screen.queryByPlaceholderText("Ex: Envio 1 - Clientes Ativos")).toBeNull();
    await waitFor(() => expect(consumido).toHaveBeenCalledTimes(1));
  });
});
