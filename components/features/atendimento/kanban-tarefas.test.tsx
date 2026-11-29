// @vitest-environment jsdom
/**
 * Kanban de Tarefas / Funil de Vendas (Atendimento) — 2ª leva de testes.
 *
 * Cobre: carregando/vazio, renderização do card (prioridade, cliente, hora,
 * valor, origem), filtros (busca, período, etapa do cabeçalho), abertura do
 * modal de detalhes, drag & drop (PATCH de coluna/ordem), o atalho de
 * conclusão da última coluna e exclusão com confirm().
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

const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

// ─── Modal de detalhe: só precisamos saber se abriu (e em modo conclusão) ───
vi.mock("./modal-detalhes-tarefa", () => ({
  ModalDetalhesTarefa: ({ tarefa, aberto, onClose, iniciarConcluindo }: any) =>
    aberto ? (
      <div role="dialog" aria-label="Detalhes da tarefa">
        <p>{tarefa?.titulo}</p>
        {iniciarConcluindo && <span>Modo conclusão</span>}
        <button onClick={onClose}>Fechar</button>
      </div>
    ) : null,
}))

import { KanbanTarefas } from "./kanban-tarefas"

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

let apiTarefas: any[] = []
const fetchMock = vi.fn(async (url: any, init: any = {}) => {
  if (String(url) === "/api/tarefas" && !init.method) {
    return { ok: true, json: async () => ({ tarefas: apiTarefas }) }
  }
  return { ok: true, json: async () => ({}) }
})

function tar(parcial: Record<string, any> = {}) {
  return {
    id: "tar-1",
    titulo: "Ligar para João",
    descricao: null,
    tipo: "ligacao",
    prioridade: "alta",
    status: "pendente",
    data_inicio: "2026-01-10",
    hora_inicio: "09:30:00",
    data_fim: null,
    hora_fim: null,
    resultado: null,
    observacao_resultado: null,
    valor_venda: null,
    cliente_nome: null,
    coluna_kanban: "recebeu_conta",
    ordem: 0,
    origem_lead: null,
    created_at: "2026-01-10T09:00:00.000Z",
    clientes: null,
    ...parcial,
  }
}

function renderKanban(props: any = {}) {
  return render(
    <KanbanTarefas atendimentos={[]} onAbrirChat={() => {}} {...props} />
  )
}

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

/** Card da tarefa (div com cursor-grab). */
function cardDaTarefa(texto: string): HTMLElement {
  return screen.getByText(texto).closest(".cursor-grab") as HTMLElement
}

function botaoExcluir(card: HTMLElement): HTMLElement {
  return Array.from(card.querySelectorAll("button")).find((b) =>
    b.className.includes("hover:text-red-400")
  ) as HTMLElement
}

beforeEach(() => {
  apiTarefas = []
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

describe("KanbanTarefas — renderização", () => {
  it("mostra 'Carregando...' enquanto busca", () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}))
    renderKanban()
    expect(screen.getByText("Carregando...")).toBeTruthy()
    expect(screen.queryByText("Arraste para aqui")).toBeNull()
  })

  it("sem tarefas mostra as 7 colunas do funil com estado vazio", async () => {
    renderKanban()
    expect(await screen.findAllByText("Arraste para aqui")).toHaveLength(7)
    expect(contarColuna("Recebeu a Conta")).toBe(0)
    expect(contarColuna("Comissão Paga")).toBe(0)
  })

  it("card mostra título, prioridade, cliente, hora, valor e origem", async () => {
    apiTarefas = [
      tar({
        titulo: "Visita técnica",
        valor_venda: 1500,
        origem_lead: "whatsapp",
        prioridade: "urgente",
        clientes: { id: "cli-1", nome_razao_social: "Maria Souza" },
      }),
    ]
    renderKanban()

    expect(await screen.findByText("Visita técnica")).toBeTruthy()
    expect(contarColuna("Recebeu a Conta")).toBe(1)
    expect(screen.getByText("urgente")).toBeTruthy()
    expect(screen.getByText("Maria Souza")).toBeTruthy()
    expect(screen.getByText("09:30")).toBeTruthy()
    expect(screen.getByText("R$ 1.500,00")).toBeTruthy()
    expect(screen.getByText("💬 WhatsApp")).toBeTruthy()
    // as outras 6 colunas continuam vazias
    expect(screen.getAllByText("Arraste para aqui")).toHaveLength(6)
  })

  it("sem cliente mostra '—' e sem hora não mostra o relógio", async () => {
    apiTarefas = [tar({ hora_inicio: null })]
    renderKanban()
    expect(await screen.findByText("—")).toBeTruthy()
    expect(screen.queryByText("09:30")).toBeNull()
  })

  it("origem desconhecida não ganha badge", async () => {
    apiTarefas = [tar({ origem_lead: "qualquer_coisa" })]
    renderKanban()
    await screen.findByText("Ligar para João")
    expect(screen.queryByText(/WhatsApp|Indicação|Site|Manual|Prospecção/)).toBeNull()
  })
})

describe("KanbanTarefas — filtros", () => {
  beforeEach(() => {
    apiTarefas = [
      tar({
        id: "tar-1",
        titulo: "Tarefa do João",
        clientes: { id: "cli-1", nome_razao_social: "João Pedro" },
        created_at: "2026-01-10T12:00:00.000Z",
        data_inicio: "2026-01-10",
      }),
      tar({
        id: "tar-2",
        titulo: "Tarefa da Maria",
        clientes: { id: "cli-2", nome_razao_social: "Maria Souza" },
        created_at: "2026-03-10T12:00:00.000Z",
        data_inicio: "2026-03-10",
        data_fim: "2026-03-20",
      }),
    ]
  })

  it("filtra por busca", async () => {
    renderKanban({ busca: "maria" })
    expect(await screen.findByText("Tarefa da Maria")).toBeTruthy()
    expect(screen.queryByText("Tarefa do João")).toBeNull()
  })

  it("filtra por período", async () => {
    const { rerender } = renderKanban({ dataInicio: "2026-01-01", dataFim: "2026-01-31" })
    expect(await screen.findByText("Tarefa do João")).toBeTruthy()
    expect(screen.queryByText("Tarefa da Maria")).toBeNull()

    rerender(
      <KanbanTarefas
        atendimentos={[]}
        onAbrirChat={() => {}}
        dataInicio="2026-03-01"
        dataFim="2026-03-31"
      />
    )
    await waitFor(() => expect(screen.getByText("Tarefa da Maria")).toBeTruthy())
    expect(screen.queryByText("Tarefa do João")).toBeNull()
  })

  it("filtro do cabeçalho deixa só a etapa escolhida", async () => {
    renderKanban()
    expect(await screen.findByText("Tarefa do João")).toBeTruthy()

    fireEvent.click(screen.getByRole("combobox"))
    fireEvent.click(await screen.findByText("📝 Proposta a Ser Feita"))

    await waitFor(() => expect(screen.queryByText("Tarefa do João")).toBeNull())
    expect(screen.getByText("Proposta a Ser Feita")).toBeTruthy()
  })
})

describe("KanbanTarefas — interações", () => {
  it("clique no card abre o modal de detalhes e 'Fecha' fecha", async () => {
    apiTarefas = [tar()]
    renderKanban()
    fireEvent.click(await screen.findByText("Ligar para João"))

    const dialogo = screen.getByRole("dialog")
    expect(within(dialogo).getByText("Ligar para João")).toBeTruthy()

    fireEvent.click(within(dialogo).getByText("Fechar"))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("arrastar para outra coluna grava {id, coluna_kanban, ordem} e move o card", async () => {
    apiTarefas = [tar({ id: "tar-1", coluna_kanban: "recebeu_conta" })]
    renderKanban()
    expect(await screen.findByText("Ligar para João")).toBeTruthy()

    arrastar("tar-1", "recebeu_conta", "contrato_enviado")

    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    const [url, init] = chamadas("PATCH")[0]
    expect(url).toBe("/api/tarefas")
    expect(JSON.parse(init.body)).toEqual({
      id: "tar-1",
      coluna_kanban: "contrato_enviado",
      ordem: 0,
    })
    await waitFor(() => expect(contarColuna("Contrato Enviado")).toBe(1))
    expect(contarColuna("Recebeu a Conta")).toBe(0)
  })

  it("arrastar para a mesma coluna não faz requisição", async () => {
    apiTarefas = [tar()]
    renderKanban()
    await screen.findByText("Ligar para João")
    arrastar("tar-1", "recebeu_conta", "recebeu_conta")
    await new Promise((r) => setTimeout(r, 20))
    expect(chamadas("PATCH")).toHaveLength(0)
  })

  it("arrastar para Comissão Paga abre o modal em modo conclusão (sem PATCH)", async () => {
    apiTarefas = [tar({ coluna_kanban: "contrato_assinado" })]
    renderKanban()
    await screen.findByText("Contrato Assinado")

    arrastar("tar-1", "contrato_assinado", "comissao_paga")

    expect(await screen.findByRole("dialog")).toBeTruthy()
    expect(screen.getByText("Modo conclusão")).toBeTruthy()
    expect(chamadas("PATCH")).toHaveLength(0)
  })

  it("excluir: confirm() sim → DELETE e o card some", async () => {
    apiTarefas = [tar()]
    renderKanban()
    await screen.findByText("Ligar para João")
    const card = cardDaTarefa("Ligar para João")
    fireEvent.click(botaoExcluir(card))

    await waitFor(() => expect(chamadas("DELETE")).toHaveLength(1))
    expect(chamadas("DELETE")[0][0]).toBe("/api/tarefas?id=tar-1")
    await waitFor(() => expect(screen.queryByText("Ligar para João")).toBeNull())
    expect(screen.getAllByText("Arraste para aqui")).toHaveLength(7)
  })

  it("excluir: confirm() não → mantém o card e não chama a API", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false))
    apiTarefas = [tar()]
    renderKanban()
    const card = await screen.findByText("Ligar para João").then((el) =>
      el.closest(".cursor-grab") as HTMLElement
    )
    fireEvent.click(botaoExcluir(card))

    await new Promise((r) => setTimeout(r, 20))
    expect(chamadas("DELETE")).toHaveLength(0)
    expect(screen.getByText("Ligar para João")).toBeTruthy()
  })

  it("refaz a busca quando os atendimentos mudam com onRefresh", async () => {
    const at1 = { id: "at-1" } as any
    const at2 = { id: "at-2" } as any
    const soPrimeiro = [at1]
    const osDois = [at1, at2]
    const onRefresh = () => {} // mesma referência entre os renders

    const { rerender } = renderKanban({ atendimentos: soPrimeiro, onRefresh })
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1))
    const inicial = fetchMock.mock.calls.length

    rerender(<KanbanTarefas atendimentos={osDois} onAbrirChat={() => {}} onRefresh={onRefresh} />)
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(inicial))

    // mesma referência de atendimentos → não refaz
    const depois = fetchMock.mock.calls.length
    rerender(<KanbanTarefas atendimentos={osDois} onAbrirChat={() => {}} onRefresh={onRefresh} />)
    await new Promise((r) => setTimeout(r, 30))
    expect(fetchMock.mock.calls.length).toBe(depois)
  })

  it("sem onRefresh não refaz a busca ao mudar os atendimentos", async () => {
    const at1 = { id: "at-1" } as any
    const at2 = { id: "at-2" } as any
    const { rerender } = renderKanban({ atendimentos: [at1] })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    rerender(<KanbanTarefas atendimentos={[at1, at2]} onAbrirChat={() => {}} />)
    await new Promise((r) => setTimeout(r, 30))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
