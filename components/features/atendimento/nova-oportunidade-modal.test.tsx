// @vitest-environment jsdom
/**
 * Modal de Nova Oportunidade (Kanban de Oportunidades) — 2ª leva de testes.
 *
 * Cobre: abertura/fechamento do diálogo, gatilho, validação (título
 * obrigatório), data de hoje pré-preenchida, Select de tipo/prioridade,
 * busca e filtro de produtos (ativo !== false), payload do POST
 * (/api/oportunidades) e o fluxo de sucesso/falha.
 *
 * OBS: o rótulo do gatilho/título é "Nova Tarefa" (herança da renomeação
 * Tarefa → Oportunidade) — aqui o teste fixa o COMPORTAMENTO (cria uma
 * OPORTUNIDADE), não a palavra.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

import { NovaOportunidadeModal } from "./nova-oportunidade-modal"

// jsdom não implementa scrollIntoView (o Select do radix chama ao abrir)
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

let apiProdutos: any[] = []

const responder = async (url: any, init: any = {}) => {
  const u = String(url)
  if (u.startsWith("/api/produtos")) {
    return { ok: true, json: async () => ({ produtos: apiProdutos }) }
  }
  if (u.startsWith("/api/oportunidades") && init.method === "POST") {
    return { ok: true, json: async () => ({ id: "opp-nova" }) }
  }
  return { ok: true, json: async () => ({}) }
}
const fetchMock = vi.fn(responder)

beforeEach(() => {
  apiProdutos = []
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

// O radix Select renderiza também um <select> nativo oculto: o texto do
// valor aparece 2x (SPAN do gatilho + <option>). Estes helpers separam.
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
  render(<NovaOportunidadeModal onSuccess={onSuccess} />)
  fireEvent.click(botao("Nova Tarefa"))
  return screen.getByRole("dialog")
}

const onSuccess = vi.fn()

function chamadasPost() {
  return fetchMock.mock.calls.filter(([, init]: any) => init?.method === "POST") as Array<
    [string, any]
  >
}

describe("NovaOportunidadeModal — abertura e validação", () => {
  it("o gatilho abre o diálogo com título e campos", () => {
    const dialogo = abrir()
    expect(screen.getByRole("heading", { name: "Nova Tarefa" })).toBeTruthy()
    expect(screen.getByPlaceholderText("Ex: Follow up proposta")).toBeTruthy()
    expect(screen.getByLabelText("Título *")).toBeTruthy()
    expect(dialogo).toBeTruthy()
  })

  it("sem título o botão de criar fica desabilitado", () => {
    abrir()
    const criar = screen.getByText("Criar Tarefa").closest("button") as HTMLButtonElement
    expect(criar.disabled).toBe(true)

    fireEvent.change(screen.getByPlaceholderText("Ex: Follow up proposta"), {
      target: { value: "Follow up proposta X" },
    })
    expect((screen.getByText("Criar Tarefa").closest("button") as HTMLButtonElement).disabled).toBe(
      false
    )
  })

  it("abre já com a data de hoje no campo Data", () => {
    abrir()
    const hoje = new Date().toISOString().split("T")[0]
    expect((screen.getByLabelText("Data") as HTMLInputElement).value).toBe(hoje)
  })

  it("'Cancelar' fecha sem criar nada", () => {
    abrir()
    fireEvent.click(screen.getByText("Cancelar"))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(chamadasPost()).toHaveLength(0)
  })
})

describe("NovaOportunidadeModal — criação", () => {
  it("criar faz POST /api/oportunidades com o formulário completo", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), {
      target: { value: "Follow up proposta" },
    })
    fireEvent.change(screen.getByLabelText("Cliente"), {
      target: { value: "Empresa ABC" },
    })
    fireEvent.change(screen.getByLabelText("Hora"), { target: { value: "09:30" } })
    fireEvent.change(screen.getByLabelText("Descrição / Observação"), {
      target: { value: "Cliente pediu retorno" },
    })

    fireEvent.click(screen.getByText("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    const [url, init] = chamadasPost()[0]
    expect(url).toBe("/api/oportunidades")
    expect(init.headers.Authorization).toBe("Bearer tok-teste")

    const body = JSON.parse(String(init.body))
    const hoje = new Date().toISOString().split("T")[0]
    expect(body).toEqual({
      titulo: "Follow up proposta",
      cliente_nome: "Empresa ABC",
      tipo: "ligacao",
      prioridade: "media",
      data_inicio: hoje,
      hora_inicio: "09:30",
      descricao: "Cliente pediu retorno",
      produto_id: null,
    })
  })

  it("troca tipo e prioridade pelos Selects e manda no payload", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Visita técnica" } })

    dispararSelect("📞 Ligação")
    fireEvent.click(opcao("🏢 Visita"))

    dispararSelect("Média")
    fireEvent.click(opcao("Alta"))

    fireEvent.click(screen.getByText("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    const body = JSON.parse(String(chamadasPost()[0][1].body))
    expect(body.tipo).toBe("visita")
    expect(body.prioridade).toBe("alta")
  })

  it("produto: busca ao abrir, some os inativos e manda o id escolhido", async () => {
    apiProdutos = [
      { id: "prod-1", nome: "Inversor 5kW", ativo: true },
      { id: "prod-2", nome: "Descontinuado", ativo: false },
    ]
    abrir()
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u]) => String(u) === "/api/produtos?limite=200")
      ).toBe(true)
    )

    dispararSelect("Sem produto")
    await waitFor(() => expect(opcao("Inversor 5kW")).toBeTruthy())
    expect(screen.queryByText("Descontinuado")).toBeNull()

    fireEvent.click(opcao("Inversor 5kW"))

    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Com Inversor" } })
    fireEvent.click(screen.getByText("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    expect(JSON.parse(String(chamadasPost()[0][1].body)).produto_id).toBe("prod-1")
  })

  it("sucesso: fecha, reseta o form e avisa onSuccess", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Criada" } })
    fireEvent.click(screen.getByText("Criar Tarefa"))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // reabre limpo (tipo/prioridade de volta ao padrão, data de hoje de novo)
    fireEvent.click(botao("Nova Tarefa"))
    expect(valor("📞 Ligação")).toHaveLength(1)
    expect(valor("Média")).toHaveLength(1)
    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe("")
  })

  it("a API recusando mantém o diálogo aberto e não avisa onSuccess", async () => {
    fetchMock.mockImplementation(async (url: any, init: any = {}) => {
      if (init?.method === "POST") return { ok: false, json: async () => ({ error: "inválido" }) }
      return responder(url, init)
    })
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Recusada" } })
    fireEvent.click(screen.getByText("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    expect(onSuccess).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe("Recusada")
  })

  it("sem rede não propaga exceção e o diálogo continua utilizável", async () => {
    fetchMock.mockImplementation(async (url: any, init: any = {}) => {
      if (init?.method === "POST") throw new Error("rede caiu")
      return responder(url, init)
    })
    abrir()
    fireEvent.change(screen.getByLabelText("Título *"), { target: { value: "Offline" } })
    fireEvent.click(screen.getByText("Criar Tarefa"))

    await waitFor(() => expect(chamadasPost()).toHaveLength(1))
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
