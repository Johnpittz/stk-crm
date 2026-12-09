// @vitest-environment jsdom
/**
 * FASE 3 (08/12) — reformular as opções dentro do Novo Disparo.
 *
 * O que cobre:
 * - `EXPLICACAO_TIPO_ENVIO`: cada opção explica o que é e quando usar
 *   (Avulso, Em Massa, Remarketing).
 * - `montarResumoRevisao`: a revisão do remarketing mostra de onde vem o
 *   público (`detalhePublico` — regra 24h + cortes); avulso/massa não
 *   têm o detalhe.
 * - No componente: a explicação aparece no topo de cada opção (Avulso,
 *   Em Massa, Remarketing passo 1 e passo 2); a prévia "N mensagens
 *   serão enviadas" aparece na aba Em Massa e no resumo; a prévia do
 *   público de remarketing aparece no formulário e na revisão.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import {
  EXPLICACAO_TIPO_ENVIO,
  montarResumoRevisao,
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
// Supabase fake (mesmo padrão do teste de retomar, com update rastreado):
// o componente lê campanhas/disparos no mount e busca a linha completa no
// retomar. O `single()` devolve a linha do eq('id', ...) quando é select.
// ---------------------------------------------------------------------------
const insertMock = vi.fn();
const updateMock = vi.fn();
const deleteMock = vi.fn();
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
      if (lastOp === "update") return Promise.resolve({ data: { id: "rasc-1" }, error: null });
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

const PUBLICO = {
  contatos: [
    { nome: "Ana", telefone: "556299190117" },
    { nome: "Beto", telefone: "556299190118" },
    { nome: "", telefone: "556299190119" },
  ],
  total: 5,
  janela_horas: 24,
  nao_rematar_dias: 7,
  cortes: { opt_out: 1, recencia: 1 },
  limitado: false,
  limite: 200,
};

const LEADS = [
  { id: "l1", nome: "Ana", telefone: "556299190117" },
  { id: "l2", nome: "Beto", telefone: "556299190118" },
];

const sendCalls: any[] = [];
const consumido = vi.fn();
const fetchMock = vi.fn(async (url: string, opts?: any) => {
  const u = String(url);
  if (u.includes("/api/instances")) {
    return {
      ok: true,
      json: async () => ({ instancias: [{ name: "STK-3", number: "556299190117" }] }),
    };
  }
  if (u.includes("/api/bulk/publico-remarketing")) {
    return { ok: true, json: async () => PUBLICO };
  }
  if (u.includes("/api/marketing/leads")) {
    return { ok: true, json: async () => ({ data: LEADS }) };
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
  consumido.mockClear();
  (toast.success as any).mockClear?.();
  (toast.error as any).mockClear?.();
  CAMPANHAS_DB = [];
  DISPAROS_DB = [];
});

/**
 * O getByText casa só com os nós de texto diretos do elemento — quando o
 * número está dentro de um <strong>, o regex "3 de 5..." nunca casa.
 * Este matcher casa com o textContent completo do <p> (os ancestrais
 * também contêm o texto, então o filtro é só para <p>).
 */
function porTextoCompleto(texto: string) {
  return (_conteudo: string, elemento: Element | null) =>
    elemento?.tagName === "P" && (elemento.textContent || "").includes(texto);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EXPLICACAO_TIPO_ENVIO — cada opção explica o que é e quando usar", () => {
  it("avulso: poucos contatos, disparo rápido, sem planilha", () => {
    const e = EXPLICACAO_TIPO_ENVIO.avulso;
    expect(e.titulo).toContain("poucos contatos");
    expect(e.texto).toContain("planilha");
    expect(e.texto).toMatch(/rápido/);
  });

  it("massa: listas grandes, planilha ou leads do cadastro", () => {
    const e = EXPLICACAO_TIPO_ENVIO.massa;
    expect(e.titulo).toContain("listas grandes");
    expect(e.texto).toContain("planilha");
    expect(e.texto).toContain("leads");
  });

  it("remarketing: 24h sem resposta, opt-out e 7 dias de fora", () => {
    const e = EXPLICACAO_TIPO_ENVIO.remarketing;
    expect(e.titulo).toContain("não respondeu");
    expect(e.texto).toContain("24h");
    expect(e.texto).toContain("7 dias");
  });
});

describe("montarResumoRevisao — detalhePublico do remarketing", () => {
  const BASE = {
    nome: "Teste Fase 3",
    tipoEnvio: "remarketing" as const,
    instanceName: "STK-3",
    mapaNumeros: { "STK-3": "556299190117" },
    telefoneAvulso: "",
    contatosImportados: [],
    publicoRemarketing: PUBLICO,
    fluxoSteps: [],
    mensagem: "Olá {{nome}}!",
    disparoImage: null,
    intervalo: 5,
    intervaloPassos: 2,
    delayInicial: 0,
    campanhaNome: "GD Teste",
  };

  it("remarketing: detalhe traz quantos, de quantos, a regra e os cortes", () => {
    const r = montarResumoRevisao(BASE);
    expect(r.totalContatos).toBe(3);
    expect(r.detalhePublico).toContain("24h");
    expect(r.detalhePublico).toContain("3 de 5");
    expect(r.detalhePublico).toContain("1 pediu(ram) para parar");
    expect(r.detalhePublico).toContain("7 dias");
  });

  it("remarketing sem público calculado: sem detalhe", () => {
    const r = montarResumoRevisao({ ...BASE, publicoRemarketing: null });
    expect(r.detalhePublico).toBeNull();
  });

  it("avulso e massa: sem detalhe de público", () => {
    expect(
      montarResumoRevisao({ ...BASE, tipoEnvio: "avulso", telefoneAvulso: "556299190117" })
        .detalhePublico,
    ).toBeNull();
    expect(
      montarResumoRevisao({
        ...BASE,
        tipoEnvio: "massa",
        contatosImportados: [{ nome: "Ana", telefone: "556299190117" }],
      }).detalhePublico,
    ).toBeNull();
  });
});

describe("explicações e prévias no componente", () => {
  async function abrirNovoDisparo() {
    render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Disparo/ }));
  }

  async function selecionarWhatsApp() {
    // WhatsApp (Radix Select): abre e escolhe a instância.
    const trigger = screen.getByText("Escolha de qual número será o disparo...");
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
    const option = await screen.findByText("STK-3 (556299190117)");
    fireEvent.click(option);
  }

  it("avulso: a explicação aparece no topo ao abrir o Novo Disparo", async () => {
    await abrirNovoDisparo();
    expect(screen.getByText("Avulso — poucos contatos, disparo rápido")).not.toBeNull();
    expect(screen.getByText(/sem precisar montar planilha/)).not.toBeNull();
  });

  it("massa: explicação no topo e prévia na aba e no resumo", async () => {
    await abrirNovoDisparo();
    // Radix Tabs ativa a aba no mousedown (não no click).
    const abaMassa = screen.getByRole("tab", { name: /Em Massa/ });
    fireEvent.mouseDown(abaMassa);
    fireEvent.click(abaMassa);
    expect(screen.getByText("Em Massa — listas grandes")).not.toBeNull();
    expect(screen.getByText(/cada contato da lista recebe a mensagem/)).not.toBeNull();

    // Escolher leads do cadastro: 2 leads viram 2 contatos da massa.
    fireEvent.click(screen.getByRole("button", { name: /Escolher leads do cadastro/ }));
    await screen.findByText("Ana");
    fireEvent.click(screen.getByLabelText(/Ana/));
    fireEvent.click(screen.getByLabelText(/Beto/));
    fireEvent.click(screen.getByRole("button", { name: /Adicionar à massa/ }));

    // A prévia aparece na aba (junto dos contatos) e no resumo lá embaixo.
    await waitFor(() => {
      expect(screen.getAllByText(/mensagens serão enviadas/).length).toBe(2);
    });
    expect(screen.getByText("2 contatos encontrados")).not.toBeNull();
  });

  it("remarketing: explicação nos dois passos e prévia do público", async () => {
    render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Remarketing/ }));

    // Passo 1 — escolher campanha: a explicação vem antes da escolha.
    expect(screen.getByText("Remarketing — escolher campanha")).not.toBeNull();
    expect(screen.getByText(/reativar clientes que pararam de responder/)).not.toBeNull();

    // Passo 2 — formulário: explicação no topo + público calculado.
    fireEvent.click(screen.getByRole("button", { name: /Sem campanha \(avulso\)/ }));
    expect(screen.getByText("Remarketing — retomar quem não respondeu")).not.toBeNull();
    expect(
      await screen.findByText(porTextoCompleto("3 de 5 conversa(s) receberão esta mensagem")),
    ).not.toBeNull();
    expect(screen.getByText(/nós falamos por último e o cliente não respondeu em 24h/)).not.toBeNull();
    expect(screen.getByText(porTextoCompleto("1 pediu para parar"))).not.toBeNull();
  });

  it("remarketing: aba tem fluxo e mensagem única; criar do zero passa na validação", async () => {
    render(<CampanhasConteudo />);
    await screen.findByText("DISPAROS");
    fireEvent.click(screen.getByRole("button", { name: /^Remarketing/ }));
    fireEvent.click(screen.getByRole("button", { name: /Sem campanha \(avulso\)/ }));

    // O editor de fluxo e a mensagem única vivem na própria aba (antes
    // só existiam nas abas Avulso/Em Massa e o remarketing criado do
    // zero sempre caía na validação de mensagem).
    expect(screen.getByText("Fluxo de Mensagens")).not.toBeNull();
    expect(screen.getByText("Nenhum passo adicionado")).not.toBeNull();
    const campoMensagem = screen.getByPlaceholderText(
      "Se não quiser usar fluxo, digite uma mensagem única aqui...",
    );
    expect(screen.getByText(/Imagem única \(opcional\)/)).not.toBeNull();

    // Público calculado (mock) + nome + WhatsApp + mensagem escrita:
    // a revisão abre em vez do erro "Adicione um fluxo de mensagens...".
    expect(
      await screen.findByText(porTextoCompleto("3 de 5 conversa(s) receberão esta mensagem")),
    ).not.toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Ex: Envio 1 - Clientes Ativos"), {
      target: { value: "Remarketing do zero" },
    });
    await selecionarWhatsApp();
    fireEvent.change(campoMensagem, { target: { value: "Oi, sentimos sua falta!" } });
    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(toast.error).not.toHaveBeenCalledWith(
      "Adicione um fluxo de mensagens ou escreva uma mensagem",
    );
  });

  it("remarketing: a revisão mostra de onde vem o público", async () => {
    // A revisão do remarketing também é coberta pelo caminho do
    // retomar, que pré-preenche o formulário com a mensagem e o
    // público do rascunho (a criação do zero, com o campo de mensagem
    // da própria aba, é coberta no teste anterior).
    CAMPANHAS_DB = [];
    DISPAROS_DB = [
      {
        id: "rasc-1",
        name: "Remarketing Fase 3",
        message: "Oi, sumido!",
        numbers: [
          { nome: "A", telefone: "556299190117" },
          { nome: "B", telefone: "556299190118" },
        ],
        tipo: "remarketing",
        regra: { janela_horas: 24, nao_rematar_dias: 7 },
        instancia: "STK-3",
        campanha_id: null,
        status: "rascunho",
        sent: 0,
        failed: 0,
        created_at: "2026-12-08T00:00:00Z",
      },
    ];
    render(<CampanhasConteudo rascunhoParaRetomarId="rasc-1" aoRetomarConsumido={consumido} />);
    await screen.findByText("DISPAROS");
    const nome = (await screen.findByPlaceholderText(
      "Ex: Envio 1 - Clientes Ativos",
    )) as HTMLInputElement;
    expect(nome.value).toBe("Remarketing Fase 3");

    fireEvent.click(screen.getByRole("button", { name: /Revisar e disparar/ }));
    expect(await screen.findByText("Revise antes de enviar")).not.toBeNull();
    expect(screen.getByText(/2 mensagem\(ns\)/)).not.toBeNull();
    expect(screen.getByText(/Conversas abertas sem resposta há 24h/)).not.toBeNull();
    expect(screen.getByText(/2 de 2 vão receber/)).not.toBeNull();
  });
});
