// @vitest-environment jsdom
/**
 * Kanban de Oportunidades (Followup) — 2ª leva de testes do ATENDIMENTO.
 *
 * Cobre: renderização (7 colunas do funil, card, badge de origem/prioridade),
 * estados de carregando/vazio, filtros (busca, período, etapa do cabeçalho,
 * pasta do cliente), abertura/fechamento do modal, drag & drop (regra de
 * etapa/ordem no PATCH) e exclusão com confirm().
 *
 * O @hello-pangea/dnd é substituído por um mock que expõe o onDragEnd real
 * do componente: o que interessa testar é a regra do quadro, não a lib.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react"

// ─── dnd: guardamos o onDragEnd real para disparar o drop no teste ───
let mockOnDragEnd: ((result: any) => void) | null = null
vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children, onDragEnd }: any) => {
    mockOnDragEnd = onDragEnd
    return <>{children}</>
  },
  Droppable: ({ children }: any) =>
    children(
      { innerRef: () => {}, droppableProps: {}, placeholder: null },
      { isDraggingOver: false }
    ),
  Draggable: ({ children }: any) =>
    children(
      { innerRef: () => {}, draggableProps: {}, dragHandleProps: {} },
      { isDragging: false }
    ),
}))

// ─── Supabase: sessão fixa + leitura da régua de "parada" (worker_rotinas) ───
const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
  from: vi.fn(() => ({
    select: () => ({ eq: () => ({ maybeSingle: vi.fn(async () => ({ data: null })) }) }),
  })),
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

// ─── Modal de detalhe: só queremos saber se abriu/fechou ───
vi.mock("./modal-detalhes-oportunidade", () => ({
  ModalDetalhesOportunidade: ({ oportunidade, aberto, onClose, iniciarConcluindo }: any) =>
    aberto ? (
      <div role="dialog" aria-label="Detalhes da oportunidade">
        <p>{oportunidade?.titulo}</p>
        {iniciarConcluindo && <span>Modo conclusão</span>}
        <button onClick={onClose}>Fechar</button>
      </div>
    ) : null,
}))

import { KanbanOportunidades } from "./kanban-oportunidades"

// jsdom não tem scrollIntoView (radix Select precisa)
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

let apiOportunidades: any[] = []
const fetchMock = vi.fn(async (url: any, init: any = {}) => {
  if (String(url).startsWith("/api/oportunidades") && !init.method) {
    return { ok: true, json: async () => ({ oportunidades: apiOportunidades }) }
  }
  return { ok: true, json: async () => ({}) }
})

function opp(parcial: Record<string, any>) {
  return {
    id: "opp-1",
    titulo: "Conta de energia - jan/26",
    descricao: null,
    tipo: "visita",
    prioridade: "media",
    status: "pendente",
    etapa: "recebeu_conta",
    data_inicio: "2026-01-10",
    hora_inicio: "09:00",
    data_fim: null,
    hora_fim: null,
    resultado: null,
    observacao_resultado: null,
    valor_venda: null,
    cliente_nome: null,
    origem_lead: null,
    ordem: 0,
    created_at: "2026-01-02T10:00:00.000Z",
    updated_at: new Date().toISOString(),
    clientes: null,
    ...parcial,
  }
}

function renderKanban(props: any = {}) {
  return render(
    <KanbanOportunidades atendimentos={[]} onAbrirChat={() => {}} {...props} />
  )
}

/** Contagem mostrada no canto direito do cabeçalho da coluna. */
function contarColuna(titulo: string): number {
  const h3 = screen.getByText(titulo)
  const header = h3.parentElement!.parentElement as HTMLElement
  const contador = Array.from(header.children).find((el) => el.tagName === "SPAN")
  return Number(contador?.textContent ?? NaN)
}

function arrastar(draggableId: string, de: string, para: string) {
  mockOnDragEnd!({
    draggableId,
    source: { droppableId: de, index: 0 },
    destination: { droppableId: para, index: 0 },
    combine: null,
    reason: "DROP",
  })
}

function chamadas(method: string) {
  return fetchMock.mock.calls.filter(([, init]: any) => init?.method === method) as Array<
    [string, any]
  >
}

beforeEach(() => {
  apiOportunidades = []
  fetchMock.mockClear()
  mockSupabase.auth.getSession.mockClear()
  mockOnDragEnd = null
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("confirm", vi.fn(() => true))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("KanbanOportunidades — renderização", () => {
  it("mostra 'Carregando...' enquanto a busca não responde", () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}))
    renderKanban()
    expect(screen.getByText("Carregando...")).toBeTruthy()
    expect(screen.queryByText("Arraste para aqui")).toBeNull()
  })

  it("sem cards mostra as 7 colunas do funil, todas vazias", async () => {
    renderKanban()
    expect(await screen.findAllByText("Arraste para aqui")).toHaveLength(7)
    expect(screen.getByText("Recebeu a Conta")).toBeTruthy()
    expect(screen.getByText("Comissão Paga")).toBeTruthy()
    expect(contarColuna("Recebeu a Conta")).toBe(0)
  })

  it("coloca o card na coluna da SUA etapa e mostra cliente, valor, prioridade e origem", async () => {
    apiOportunidades = [
      opp({
        id: "opp-1",
        etapa: "contrato_enviado",
        valor_venda: 5000,
        prioridade: "urgente",
        origem_lead: "vendedor",
        clientes: { id: "cli-1", nome_razao_social: "João Pedro", origem_tipo: "parceiro" },
      }),
      opp({ id: "opp-2", titulo: "Outra conta", etapa: "recebeu_conta" }),
    ]
    renderKanban()

    expect(await screen.findByText("João Pedro")).toBeTruthy()
    expect(contarColuna("Contrato Enviado")).toBe(1)
    expect(contarColuna("Recebeu a Conta")).toBe(1)
    // o título só aparece quando há cliente vinculado
    expect(screen.getByText("Conta de energia - jan/26")).toBeTruthy()
    expect(screen.getByText("R$ 5.000")).toBeTruthy()
    expect(screen.getByText("urgente")).toBeTruthy()
    // origem da OPORTUNIDADE vence a do cliente
    expect(screen.getByText("👤 Vendedor")).toBeTruthy()
    expect(screen.queryByText("🤝 Parceiro")).toBeNull()
  })

  it("sem origem própria nem do cliente não ganha badge de origem", async () => {
    apiOportunidades = [opp({ id: "opp-1" })]
    renderKanban()
    await screen.findByText("Recebeu a Conta")
    expect(screen.queryByText(/Vendedor|Parceiro|Marketing|WhatsApp/)).toBeNull()
  })

  it("badge de parada: conta as >72h e ignora a etapa final (comissão paga)", async () => {
    apiOportunidades = [
      opp({ id: "opp-1", etapa: "recebeu_conta", updated_at: "2026-01-01T00:00:00.000Z" }),
      opp({ id: "opp-2", etapa: "recebeu_conta", updated_at: new Date().toISOString() }),
      opp({ id: "opp-3", etapa: "comissao_paga", updated_at: "2026-01-01T00:00:00.000Z" }),
    ]
    renderKanban()
    await screen.findByText("Recebeu a Conta")

    const aviso = screen.getByTitle(/oportunidade\(s\) sem mudança de etapa/)
    expect(aviso.textContent).toContain("1")
    // etapa final nunca gera alerta
    expect(screen.queryByTitle(/oportunidade\(s\) sem mudança de etapa há mais de/)).toBeTruthy()
    expect(aviso.getAttribute("title")).toContain("72h")
  })
})

describe("KanbanOportunidades — filtros", () => {
  beforeEach(() => {
    apiOportunidades = [
      opp({
        id: "opp-1",
        titulo: "Conta João",
        clientes: { id: "cli-1", nome_razao_social: "João Pedro", origem_tipo: null },
        created_at: "2026-01-10T12:00:00.000Z",
        data_inicio: "2026-01-10",
        data_fim: "2026-01-20",
      }),
      opp({
        id: "opp-2",
        titulo: "Conta Maria",
        clientes: { id: "cli-2", nome_razao_social: "Maria Souza", origem_tipo: null },
        created_at: "2026-03-10T12:00:00.000Z",
        data_inicio: "2026-03-10",
        data_fim: "2026-03-20",
      }),
    ]
  })

  it("filtra por busca no título/descrição/cliente", async () => {
    renderKanban({ busca: "maria" })
    expect(await screen.findByText("Maria Souza")).toBeTruthy()
    expect(screen.queryByText("João Pedro")).toBeNull()
  })

  it("filtra por período (created_at/data_inicio/data_fim)", async () => {
    const { rerender } = renderKanban({ dataInicio: "2026-01-01", dataFim: "2026-01-31" })
    expect(await screen.findByText("João Pedro")).toBeTruthy()
    expect(screen.queryByText("Maria Souza")).toBeNull()

    rerender(
      <KanbanOportunidades
        atendimentos={[]}
        onAbrirChat={() => {}}
        dataInicio="2026-03-01"
        dataFim="2026-03-31"
      />
    )
    await waitFor(() => expect(screen.getByText("Maria Souza")).toBeTruthy())
    expect(screen.queryByText("João Pedro")).toBeNull()
  })

  it("embutido na pasta do cliente: busca só os cards daquele cliente", async () => {
    renderKanban({ clienteId: "cli-2" })
    expect(await screen.findByText("Maria Souza")).toBeTruthy()
    expect(screen.queryByText("João Pedro")).toBeNull()
    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls).toContain("/api/oportunidades?cliente_id=cli-2")
  })

  it("filtro do cabeçalho deixa só a etapa escolhida", async () => {
    apiOportunidades = [
      opp({ id: "opp-1", etapa: "recebeu_conta" }),
      opp({ id: "opp-2", titulo: "Outra", etapa: "contrato_enviado" }),
    ]
    renderKanban()
    expect(await screen.findByText("Recebeu a Conta")).toBeTruthy()

    fireEvent.click(screen.getByRole("combobox"))
    fireEvent.click(await screen.findByText("📤 Contrato Enviado"))

    await waitFor(() =>
      expect(screen.queryByText("Recebeu a Conta")).toBeNull()
    )
    expect(screen.getByText("Contrato Enviado")).toBeTruthy()
    expect(contarColuna("Contrato Enviado")).toBe(1)
  })
})

describe("KanbanOportunidades — comportamento", () => {
  it("preCriado não busca cards e mostra só as colunas", async () => {
    renderKanban({ preCriado: true })
    expect(await screen.findAllByText("Arraste para aqui")).toHaveLength(7)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("clique no card abre o modal e 'Fecha'", async () => {
    apiOportunidades = [opp({ id: "opp-1" })]
    renderKanban()
    expect(await screen.findByText("Recebeu a Conta")).toBeTruthy()

    // o card inteiro é clicável (sem cliente, o nome exibido é o título)
    fireEvent.click(screen.getByText("Conta de energia - jan/26"))
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByText("Modo conclusão")).toBeNull()

    fireEvent.click(screen.getByText("Fechar"))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("arrastar para outra coluna grava {id, etapa, ordem} e o card muda de coluna", async () => {
    apiOportunidades = [
      opp({ id: "opp-1", etapa: "recebeu_conta" }),
      opp({ id: "opp-2", titulo: "Outra", etapa: "proposta_feita" }),
    ]
    renderKanban()
    expect(await screen.findByText("Recebeu a Conta")).toBeTruthy()

    arrastar("opp-1", "recebeu_conta", "contrato_enviado")

    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    const [url, init] = chamadas("PATCH")[0]
    expect(url).toBe("/api/oportunidades")
    expect(JSON.parse(init.body)).toEqual({
      id: "opp-1",
      etapa: "contrato_enviado",
      ordem: 0,
    })
    // regra de negócio: a etapa enviada é a coluna de destino (a API gera o
    // PDF de proposta quando etapa === "contrato_enviado")
    expect(JSON.parse(init.body).etapa).toBe("contrato_enviado")

    await waitFor(() => expect(contarColuna("Contrato Enviado")).toBe(1))
    expect(contarColuna("Recebeu a Conta")).toBe(0)
  })

  it("arrastar para a mesma coluna não faz nenhuma requisição", async () => {
    apiOportunidades = [opp({ id: "opp-1", etapa: "recebeu_conta" })]
    renderKanban()
    await screen.findByText("Recebeu a Conta")

    arrastar("opp-1", "recebeu_conta", "recebeu_conta")
    await new Promise((r) => setTimeout(r, 20))
    expect(chamadas("PATCH")).toHaveLength(0)
  })

  it("arrastar para Comissão Paga abre o modal de conclusão em vez de salvar às cegas", async () => {
    apiOportunidades = [opp({ id: "opp-1", etapa: "contrato_assinado" })]
    renderKanban()
    await screen.findByText("Contrato Assinado")

    arrastar("opp-1", "contrato_assinado", "comissao_paga")

    expect(await screen.findByRole("dialog")).toBeTruthy()
    expect(screen.getByText("Modo conclusão")).toBeTruthy()
    expect(chamadas("PATCH")).toHaveLength(0)
  })

  it("excluir: confirm() sim → DELETE e o card some", async () => {
    apiOportunidades = [opp({ id: "opp-1" })]
    renderKanban()
    const card = (await screen.findByText("Conta de energia - jan/26")).closest(
      ".cursor-grab"
    ) as HTMLElement
    const botoes = within(card).getAllByRole("button")
    const excluir = botoes.find((b) => !b.getAttribute("title")) as HTMLElement
    expect(excluir).toBeTruthy()

    fireEvent.click(excluir)

    await waitFor(() => expect(chamadas("DELETE")).toHaveLength(1))
    expect(chamadas("DELETE")[0][0]).toBe("/api/oportunidades?id=opp-1")
    await waitFor(() => expect(screen.queryByText("Conta de energia - jan/26")).toBeNull())
    expect(await screen.findAllByText("Arraste para aqui")).toHaveLength(7)
  })

  it("excluir: confirm() não → mantém o card e não chama a API", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false))
    apiOportunidades = [opp({ id: "opp-1" })]
    renderKanban()
    const card = (await screen.findByText("Conta de energia - jan/26")).closest(
      ".cursor-grab"
    ) as HTMLElement
    const excluir = within(card)
      .getAllByRole("button")
      .find((b) => !b.getAttribute("title")) as HTMLElement

    fireEvent.click(excluir)
    await new Promise((r) => setTimeout(r, 20))
    expect(chamadas("DELETE")).toHaveLength(0)
    expect(screen.getByText("Conta de energia - jan/26")).toBeTruthy()
  })

  it("refaz a busca só quando os atendimentos mudam de verdade e há onRefresh", async () => {
    const at1 = { id: "at-1" } as any
    const at2 = { id: "at-2" } as any
    const soPrimeiro = [at1]
    const osDois = [at1, at2] // mesma referência entre os renders
    const { rerender } = renderKanban({ atendimentos: soPrimeiro, onRefresh: () => {} })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    // mudança REAL posterior à primeira carga → refaz
    rerender(
      <KanbanOportunidades atendimentos={osDois} onAbrirChat={() => {}} onRefresh={() => {}} />
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    // mesma referência de atendimentos → não refaz
    rerender(
      <KanbanOportunidades atendimentos={osDois} onAbrirChat={() => {}} onRefresh={() => {}} />
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
