// @vitest-environment jsdom
/**
 * Agenda do Dia (Atendimento) — 2ª leva de testes.
 *
 * Cobre: carregando/vazio/erro, renderização da linha do tempo (hora,
 * cliente, badge "Agora", ações por tipo), conclusão (PATCH → badge
 * "Concluído" e some o botão) e abertura do modal de detalhes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react"

const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

vi.mock("./modal-detalhes-tarefa", () => ({
  ModalDetalhesTarefa: ({ tarefa, aberto, onClose }: any) =>
    aberto ? (
      <div role="dialog" aria-label="Detalhes da tarefa">
        <p>{tarefa?.titulo}</p>
        <button onClick={onClose}>Fechar</button>
      </div>
    ) : null,
}))

import { AgendaDia } from "./agenda-dia"

let apiAgenda: any[] = []

const responder = async (url: any, init: any = {}) => {
  if (String(url).startsWith("/api/tarefas") && init.method === "PATCH") {
    return { ok: true, json: async () => ({}) }
  }
  return { ok: true, json: async () => ({ tarefas: apiAgenda }) }
}
const fetchMock = vi.fn(responder)

function item(parcial: Record<string, any> = {}) {
  return {
    id: "tar-1",
    hora_inicio: "09:30:00",
    titulo: "Visita ao cliente Maria",
    descricao: null,
    clientes: { id: "cli-1", nome_razao_social: "Maria Souza" },
    tipo: "visita",
    prioridade: "alta",
    status: "pendente",
    coluna_kanban: "a_fazer",
    data_inicio: null,
    data_fim: null,
    hora_fim: null,
    resultado: null,
    observacao_resultado: null,
    ...parcial,
  }
}

beforeEach(() => {
  apiAgenda = []
  // zera IMPLEMENTAÇÃO também: um mockRejectedValue/mockImplementation
  // de um teste anterior vaza e derruba os próximos
  fetchMock.mockReset()
  fetchMock.mockImplementation(responder)
  mockSupabase.auth.getSession.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("AgendaDia — estados", () => {
  it("mostra 'Carregando...' enquanto busca", () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    render(<AgendaDia />)
    expect(screen.getByText("Carregando...")).toBeTruthy()
  })

  it("sem tarefas mostra 'Nenhuma tarefa para hoje'", async () => {
    render(<AgendaDia />)
    expect(await screen.findByText("Nenhuma tarefa para hoje")).toBeTruthy()
    expect(screen.queryByText("Carregando...")).toBeNull()
  })

  it("busca falhando cai no estado vazio sem exceção", async () => {
    fetchMock.mockRejectedValue(new Error("sem rede"))
    render(<AgendaDia />)
    expect(await screen.findByText("Nenhuma tarefa para hoje")).toBeTruthy()
  })

  it("busca pela data de hoje (não com a string vazia inicial)", async () => {
    render(<AgendaDia />)
    await screen.findByText("Nenhuma tarefa para hoje")

    const hoje = new Date().toISOString().split("T")[0]
    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls).toContain(`/api/tarefas?data=${hoje}`)
  })

  it("cabeçalho mostra o título com a data no formato dd/mm", async () => {
    apiAgenda = [item()]
    render(<AgendaDia />)
    const titulo = await screen.findByText(/Agenda do Dia/)
    expect(titulo.textContent).toMatch(/\d{2}\/\d{2}/)
  })
})

describe("AgendaDia — renderização dos itens", () => {
  beforeEach(() => {
    apiAgenda = [
      item(),
      item({
        id: "tar-2",
        titulo: "Ligar para José",
        tipo: "ligacao",
        coluna_kanban: "em_andamento",
        clientes: null,
        hora_inicio: null,
      }),
      item({
        id: "tar-3",
        titulo: "Reunião fechada",
        coluna_kanban: "concluida",
        clientes: null,
        cliente_nome: "Empresa XYZ",
        hora_inicio: "14:00:00",
      }),
    ]
  })

  it("mostra hora, título, cliente e as ações do tipo", async () => {
    render(<AgendaDia />)
    await screen.findByText("Visita ao cliente Maria")

    expect(screen.getByText("09:30")).toBeTruthy()
    expect(screen.getByText("Maria Souza")).toBeTruthy()
    expect(screen.getByText("Check-in")).toBeTruthy()
    // ligação sem cliente usa o ícone padrão e não mostra nome de cliente
    expect(screen.getByText("Ligar")).toBeTruthy()
    expect(screen.getByText("Whats")).toBeTruthy()
    // item sem hora_inicio exibe o traço
    expect(screen.getByText("—")).toBeTruthy()
  })

  it("tarefa em andamento ganha o badge 'Agora'", async () => {
    render(<AgendaDia />)
    await screen.findByText("Ligar para José")
    expect(screen.getByText("Agora")).toBeTruthy()
  })

  it("tarefa concluída mostra 'Concluído' e não oferece ações", async () => {
    render(<AgendaDia />)
    await screen.findByText("Reunião fechada")

    expect(screen.getByText("Concluído")).toBeTruthy()
    const concluida = screen.getByText("Reunião fechada").closest(".cursor-pointer") as HTMLElement
    expect(within(concluida).queryByRole("button")).toBeNull()
    // as demais continuam com ações
    expect(screen.getByText("Check-in")).toBeTruthy()
  })

  it("clicar no item abre o modal de detalhes e 'Fecha' fecha", async () => {
    render(<AgendaDia />)
    const titulo = await screen.findByText("Visita ao cliente Maria")
    fireEvent.click(titulo.closest(".cursor-pointer")!)

    const dialogo = await screen.findByRole("dialog")
    expect(within(dialogo).getByText("Visita ao cliente Maria")).toBeTruthy()

    fireEvent.click(within(dialogo).getByText("Fechar"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})

describe("AgendaDia — conclusão", () => {
  it("botão de concluir faz PATCH {coluna_kanban: concluida} e o item vira 'Concluído'", async () => {
    apiAgenda = [item()]
    render(<AgendaDia />)
    await screen.findByText("Visita ao cliente Maria")

    const itemEl = screen.getByText("Visita ao cliente Maria").closest(
      ".cursor-pointer"
    ) as HTMLElement
    const concluir = within(itemEl)
      .getAllByRole("button")
      .find((b) => b.className.includes("hover:text-emerald-600")) as HTMLElement
    expect(concluir).toBeTruthy()

    fireEvent.click(concluir)

    await waitFor(() => expect(chamadasPatch()).toHaveLength(1))
    expect(JSON.parse(chamadasPatch()[0][1].body)).toEqual({
      id: "tar-1",
      coluna_kanban: "concluida",
      status: "concluida",
    })

    // estado local: vira Concluído sem precisar de reload
    expect(await screen.findByText("Concluído")).toBeTruthy()
    expect(screen.queryByText("Check-in")).toBeNull()
  })

  it("conclusão recusada pela API (não ok) mantém o item em aberto", async () => {
    apiAgenda = [item()]
    fetchMock.mockImplementation(async (url: any, init: any = {}) => {
      if (init?.method === "PATCH") return { ok: false, json: async () => ({ error: "negado" }) }
      return { ok: true, json: async () => ({ tarefas: apiAgenda }) }
    })
    render(<AgendaDia />)
    await screen.findByText("Visita ao cliente Maria")

    const itemEl = screen.getByText("Visita ao cliente Maria").closest(
      ".cursor-pointer"
    ) as HTMLElement
    fireEvent.click(
      within(itemEl)
        .getAllByRole("button")
        .find((b) => b.className.includes("hover:text-emerald-600")) as HTMLElement
    )

    await waitFor(() => expect(chamadasPatch()).toHaveLength(1))
    expect(screen.queryByText("Concluído")).toBeNull()
    expect(screen.getByText("Check-in")).toBeTruthy()
  })
})

function chamadasPatch() {
  return fetchMock.mock.calls.filter(([, init]: any) => init?.method === "PATCH") as Array<
    [string, any]
  >
}
