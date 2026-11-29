// @vitest-environment jsdom
/**
 * ListaAtendimentos — lista principal (Card) do módulo Atendimento.
 * Cobre: loading/vazio, contagem do badge, nome pelo nomeExibicaoAtendimento
 * (telefone tem que bater), prévia "Você:"/"Cliente:", badge NOVO, abrir o
 * chat, marcar como resolvido (PATCH + refresh) e o filtro de status.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }))
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => createClientMock(),
}))

import { ListaAtendimentos } from "./lista-atendimentos"

const SESSAO = {
  auth: {
    getSession: async () => ({
      data: { session: { access_token: "tok-teste" } },
    }),
  },
} as any

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
  createClientMock.mockReturnValue(SESSAO)
  vi.stubGlobal("fetch", fetchMock)
  // jsdom não tem PointerEvent: o Radix Select abre só com button === 0
  if (!(window as any).PointerEvent) (window as any).PointerEvent = MouseEvent
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false)
  window.HTMLElement.prototype.setPointerCapture = vi.fn()
  window.HTMLElement.prototype.releasePointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function base(p: Record<string, unknown> = {}) {
  return {
    id: "AT-1",
    telefone_cliente: "62981269368",
    nome_cliente: "João da Silva",
    assunto: "",
    ultima_mensagem: "Preciso de orçamento",
    ultima_mensagem_data: "2026-01-15T12:00:00.000Z",
    status: "aberto",
    transbordado: false,
    nao_lido: false,
    vendedor_interagiu: true,
    ultima_mensagem_remetente: "cliente",
    data_fechamento: null,
    clientes: null,
    ...p,
  }
}

function abrir(atendimentos: any[], extra: Record<string, unknown> = {}, loading = false) {
  const onRefresh = vi.fn()
  const onAbrirChat = vi.fn()
  const utils = render(
    <ListaAtendimentos
      atendimentos={atendimentos}
      loading={loading}
      onRefresh={onRefresh}
      onAbrirChat={onAbrirChat}
      {...extra}
    />
  )
  return { ...utils, onRefresh, onAbrirChat }
}

describe("ListaAtendimentos", () => {
  it("loading mostra o estado de carregamento", () => {
    abrir([], {}, true)
    expect(screen.getByText("Carregando...")).toBeTruthy()
  })

  it("sem atendimentos mostra 'Nenhum atendimento encontrado' e o contador zerado", () => {
    abrir([])
    expect(screen.getByText("Nenhum atendimento encontrado")).toBeTruthy()
    expect(screen.getByText("0")).toBeTruthy()
  })

  it("renderiza nome, telefone, prévia e o contador filtrado", () => {
    abrir([
      base(),
      base({
        id: "AT-2",
        nome_cliente: "Maria Souza",
        telefone_cliente: "62911112222",
        ultima_mensagem_remetente: "vendedor",
        ultima_mensagem: "Segue a proposta",
      }),
    ])
    expect(screen.getByText("João da Silva")).toBeTruthy()
    expect(screen.getByText("Maria Souza")).toBeTruthy()
    expect(screen.getByText("62981269368")).toBeTruthy()
    expect(screen.getByText("Cliente:")).toBeTruthy()
    expect(screen.getByText("Preciso de orçamento")).toBeTruthy()
    expect(screen.getByText("Você:")).toBeTruthy()
    expect(screen.getByText("Segue a proposta")).toBeTruthy()
    expect(screen.getByText("2")).toBeTruthy()
  })

  it("clique no card abre o chat com o atendimento", () => {
    const { onAbrirChat } = abrir([base()])
    fireEvent.click(screen.getByText("João da Silva").closest("div[class*=cursor-pointer]")!)
    expect(onAbrirChat).toHaveBeenCalledTimes(1)
    expect((onAbrirChat.mock.calls[0][0] as any).id).toBe("AT-1")
  })

  it("Marcar como resolvido faz PATCH fechado e recarrega, sem abrir o chat", async () => {
    const { onRefresh, onAbrirChat } = abrir([base()])
    fireEvent.click(screen.getByTitle("Marcar como resolvido"))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe("/api/atendimentos")
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      id: "AT-1",
      status: "fechado",
    })
    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
    expect(onAbrirChat).not.toHaveBeenCalled()
  })

  it("nome do cliente vinculado só aparece se o telefone bater com a conversa", () => {
    const vinculado = base({
      clientes: {
        id: "c1",
        nome_razao_social: "Maria Loja",
        telefone: "62981269368",
        celular: null,
      },
    })
    const divergente = base({
      id: "AT-2",
      clientes: {
        id: "c2",
        nome_razao_social: "Nome Errado",
        telefone: "62911112222",
        celular: null,
      },
    })
    abrir([vinculado, divergente])
    expect(screen.getByText("Maria Loja")).toBeTruthy()
    expect(screen.queryByText("Nome Errado")).toBeNull()
    // sem batida cai no nome salvo no atendimento
    expect(screen.getByText("João da Silva")).toBeTruthy()
  })

  it("sem nome nenhum usa 'CLIENTE - <telefone>'", () => {
    abrir([base({ nome_cliente: null })])
    expect(screen.getByText("CLIENTE - 62981269368")).toBeTruthy()
    expect(screen.getByText("CL")).toBeTruthy() // iniciais do avatar
  })

  it("não lido ganha badge NOVO, ponto vermelho e fundo destacado", () => {
    abrir([base({ nao_lido: true })])
    expect(screen.getByText("NOVO")).toBeTruthy()
    // ponto vermelho de não-lido (o "1" do contador também existe)
    expect(document.querySelector("span.bg-red-500")).toBeTruthy()
  })

  it("prévia mostra 'Você:' quando quem falou por último foi o vendedor", () => {
    abrir([
      base({ ultima_mensagem_remetente: "vendedor", ultima_mensagem: "Segue a proposta" }),
    ])
    expect(screen.getByText("Você:")).toBeTruthy()
    expect(screen.getByText("Segue a proposta")).toBeTruthy()
    expect(screen.queryByText("Cliente:")).toBeNull()
  })

  it("filtro de status: 'Aberto' esconde os fechados e o contador acompanha", async () => {
    abrir([base(), base({ id: "AT-2", status: "fechado", nome_cliente: "Zé Fechado" })])
    expect(screen.getByText("Zé Fechado")).toBeTruthy()
    expect(screen.getByText("2")).toBeTruthy()

    // abre o Select e escolhe "Aberto" (mesmo padrão dos outros testes do repo)
    fireEvent.click(document.querySelector("[role=combobox]")!)
    const opcao = await screen.findByRole("option", { name: "Aberto" })
    fireEvent.click(opcao)

    expect(await screen.findByText("João da Silva")).toBeTruthy()
    expect(screen.queryByText("Zé Fechado")).toBeNull()
    expect(screen.getByText("1")).toBeTruthy()
  })

  it("filtro sem resultado avisa 'Nenhum atendimento aberto'", async () => {
    abrir([base({ id: "AT-2", status: "fechado", nome_cliente: "Zé Fechado" })])
    fireEvent.click(document.querySelector("[role=combobox]")!)
    const opcao = await screen.findByRole("option", { name: "Aberto" })
    fireEvent.click(opcao)
    expect(await screen.findByText("Nenhum atendimento aberto")).toBeTruthy()
  })
})
