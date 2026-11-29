// @vitest-environment jsdom
/**
 * Modal de Nova Tarefa (Kanban de Tarefas) — 2ª leva de testes.
 *
 * Cobre: abertura/fechamento, validação (título), data de hoje
 * pré-preenchida, Selects de tipo/prioridade, payload do POST
 * (/api/tarefas), sucesso (fecha + onSuccess) e recusa da API.
 *
 * O radix Select renderiza também um <select> nativo oculto: cada valor
 * aparece 2x no DOM, por isso os helpers `valor`/`opcao`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

import { NovaTarefaModal } from "./nova-tarefa-modal"

// jsdom não implementa scrollIntoView (o Select do radix chama ao abrir)
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

const onSuccess = vi.fn()

const responder = async (url: any, init: any = {}) => {
  if (String(url).startsWith("/api/tarefas") && init.method === "POST") {
    return { ok: true, json: async () => ({ id: "tar-nova" }) }
  }
  return { ok: true, json: async () => ({}) }
}
const fetchMock = vi.fn(responder)

beforeEach(() => {
  onSuccess.mockClear()
  fetchMock.mockReset()
  fetchMock.mockImplementation(responder)
  mockSupabase.auth.getSession.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const valor = (texto: string) => screen.getAllByText(texto).filter((el) => el.tagName === "SPAN")
const opcao = (texto: string) =>
  screen.getAllByText(texto).find((el) => el.closest("[role=option]")) as HTMLElement

function dispararSelect(texto: string) {
  fireEvent.click(valor(texto)[0].closest("[role=combobox]") as HTMLElement)
}

function botao(texto: string) {
  return screen.getAllByText(texto).find((el) => el.tagName === "BUTTON") as HTMLElement
}

function abrir() {
  render(<NovaTarefaModal onSuccess={onSuccess} />)
  fireEvent.click(botao("Nova Tarefa"))
  return screen.getByRole("dialog")
}

function chamadasPost() {
  return fetchMock.mock.calls.filter(([, init]: any) => init?.method === "POST") as Array<
    [string, any]
  >
}

describe("NovaTarefaModal — abertura e validação", () => {
  it("o gatilho abre o diálogo com título e campos", () => {
    const dialogo = abrir()
    expect(dialogo).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Nova Tarefa" })).toBeTruthy()
    expect(screen.getByLabelText("Título *")).toBeTruthy()
    expect(screen.getByLabelText("Cliente")).toBeTruthy()
    expect(screen.getByLabelText("Descrição / Observação")).toBeTruthy()
  })

  it("sem título o botão criar fica desabilitado", () => {
    abrir()
    expect((botao("Criar Tarefa") as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Follow up" } })
    expect((botao("Criar Tarefa") as HTMLButtonElement).disabled).toBe(false)
  })

  it("abre com a data de hoje preenchida", () => {
    abrir()
    const hoje = new Date().toISOString().split("T")[0]
    expect((screen.getByLabelText("Data") as HTMLInputElement).value).toBe(hoje)
  })

  it("'Cancelar' fecha sem criar", () => {
    abrir()
    fireEvent.click(botao("Cancelar"))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(chamadasPost()).toHaveLength(0)
  })
})

describe("NovaTarefaModal — criação", () => {
  it("criar faz POST /api/tarefas com o formulário completo", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Follow up proposta" } })
    fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: "Empresa ABC" } })
    fireEvent.change(screen.getByLabelText("Hora"), { target: { value: "14:00" } })
    fireEvent.change(screen.getByLabelText("Descrição / Observação"), {
      target: { value: "Ligar após as 14h" },
    })

    fireEvent.click(botao("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    const [url, init] = chamadasPost()[0]
    expect(url).toBe("/api/tarefas")
    expect(init.headers.Authorization).toBe("Bearer tok-teste")

    const hoje = new Date().toISOString().split("T")[0]
    expect(JSON.parse(String(init.body))).toEqual({
      titulo: "Follow up proposta",
      cliente_nome: "Empresa ABC",
      tipo: "ligacao",
      prioridade: "media",
      data_inicio: hoje,
      hora_inicio: "14:00",
      descricao: "Ligar após as 14h",
    })
  })

  it("troca tipo e prioridade pelos Selects e manda no payload", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Visita" } })

    dispararSelect("📞 Ligação")
    fireEvent.click(opcao("🏢 Visita"))

    dispararSelect("Média")
    fireEvent.click(opcao("Urgente"))

    fireEvent.click(botao("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    const body = JSON.parse(String(chamadasPost()[0][1].body))
    expect(body.tipo).toBe("visita")
    expect(body.prioridade).toBe("urgente")
  })

  it("cliente vazio vira null no payload (o campo não é obrigatório)", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Sem cliente" } })
    fireEvent.click(botao("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    const body = JSON.parse(String(chamadasPost()[0][1].body))
    expect(body.cliente_nome).toBeNull()
    expect(body.hora_inicio).toBeNull() // não preenchida
  })

  it("sucesso: fecha, reseta e avisa onSuccess", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Criada" } })
    fireEvent.click(botao("Criar Tarefa"))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    fireEvent.click(botao("Nova Tarefa"))
    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe("")
    expect(valor("📞 Ligação")).toHaveLength(1)
  })

  it("a API recusando mantém o diálogo e não avisa onSuccess", async () => {
    fetchMock.mockImplementation(async (url: any, init: any = {}) => {
      if (init?.method === "POST") return { ok: false, json: async () => ({ error: "erro" }) }
      return responder(url, init)
    })
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Recusada" } })
    fireEvent.click(botao("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    expect(onSuccess).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe("Recusada")
  })
})
