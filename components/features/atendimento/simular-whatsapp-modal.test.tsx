// @vitest-environment jsdom
/**
 * SimularWhatsAppModal — botão "Simular WhatsApp" que enfileira uma mensagem
 * em /api/atendimentos. Cobre: abertura do dialog, campos e valor padrão,
 * trava de envio sem telefone, corpo da requisição (só dígitos), mensagens
 * de sucesso (criado/atualizado), erro de API, ausência de sessão e o fecho
 * automático com onSuccess depois dos 800 ms.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }))

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => createClientMock(),
}))

import { SimularWhatsAppModal } from "./simular-whatsapp-modal"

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
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
  createClientMock.mockReturnValue(SESSAO)
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function chamadasPost() {
  return fetchMock.mock.calls.filter(
    ([, i]) => (i as RequestInit | undefined)?.method === "POST"
  ) as Array<[string, RequestInit]>
}

function abrirDialogo() {
  render(<SimularWhatsAppModal />)
  fireEvent.click(screen.getByText("Simular WhatsApp"))
  return screen.getByRole("dialog")
}

describe("SimularWhatsAppModal", () => {
  it("começa fechado mostrando só o gatilho", () => {
    render(<SimularWhatsAppModal />)
    expect(screen.getByText("Simular WhatsApp")).toBeTruthy()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("ao abrir mostra o título, os campos e a mensagem padrão", () => {
    abrirDialogo()
    expect(screen.getByText("Simular Mensagem WhatsApp")).toBeTruthy()
    expect(screen.getByLabelText(/Telefone do cliente/)).toBeTruthy()
    expect(screen.getByLabelText(/Nome \(opcional/)).toBeTruthy()
    expect((screen.getByLabelText("Mensagem *") as HTMLTextAreaElement).value).toBe(
      "Oi, gostaria de um orcamento"
    )
  })

  it("sem telefone o envio fica travado e nada vai para a API", () => {
    const dialogo = abrirDialogo()
    const submit = dialogo.querySelector("button[type=submit]") as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.click(submit)
    expect(chamadasPost()).toHaveLength(0)
  })

  it("envia telefone só com dígitos, nome nulo e a mensagem digitada", async () => {
    fetchMock.mockImplementation((url: unknown) => {
      if (String(url).startsWith("/api/atendimentos")) {
        return Promise.resolve({ ok: true, json: async () => ({ ok: true, updated: false }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({}) })
    })
    abrirDialogo()
    fireEvent.change(screen.getByPlaceholderText("Ex: 62981269368"), {
      target: { value: "(62) 98126-9368" },
    })
    fireEvent.change(screen.getByLabelText("Mensagem *"), {
      target: { value: "Bom dia, precisa de orçamento?" },
    })
    fireEvent.click(screen.getByText("Simular Mensagem"))

    expect(await screen.findByText("Atendimento criado! Atualizando lista...")).toBeTruthy()
    const [url, init] = chamadasPost()[0]
    expect(String(url)).toBe("/api/atendimentos")
    expect(JSON.parse(String(init.body))).toEqual({
      telefone_cliente: "62981269368",
      nome_cliente: null,
      mensagem: "Bom dia, precisa de orçamento?",
    })
  })

  it("quando a API atualiza um atendimento existente muda a mensagem", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, updated: true }),
    })
    abrirDialogo()
    fireEvent.change(screen.getByPlaceholderText("Ex: 62981269368"), {
      target: { value: "62981269368" },
    })
    fireEvent.click(screen.getByText("Simular Mensagem"))
    expect(await screen.findByText("Atendimento atualizado! Atualizando lista...")).toBeTruthy()
  })

  it("resposta de erro mostra ERRO e mantém o dialog aberto", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Telefone inválido" }),
    })
    abrirDialogo()
    fireEvent.change(screen.getByPlaceholderText("Ex: 62981269368"), {
      target: { value: "123" },
    })
    fireEvent.click(screen.getByText("Simular Mensagem"))
    expect(await screen.findByText("ERRO: Telefone inválido")).toBeTruthy()
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("sem sessão do supabase não chama a API e avisa", async () => {
    createClientMock.mockReturnValue({
      auth: { getSession: async () => ({ data: { session: null } }) },
    } as any)
    render(<SimularWhatsAppModal />)
    fireEvent.click(screen.getByText("Simular WhatsApp"))
    fireEvent.change(screen.getByPlaceholderText("Ex: 62981269368"), {
      target: { value: "62981269368" },
    })
    fireEvent.click(screen.getByText("Simular Mensagem"))
    expect(await screen.findByText("ERRO: Nao autenticado")).toBeTruthy()
    expect(chamadasPost()).toHaveLength(0)
  })

  it("Cancelar fecha o dialog sem enviar", () => {
    const dialogo = abrirDialogo()
    fireEvent.click(screen.getByText("Cancelar"))
    expect(dialogo).toBeTruthy()
    expect(screen.queryByText("Simular Mensagem WhatsApp")).toBeNull()
    expect(chamadasPost()).toHaveLength(0)
  })

  it("sucesso: depois de 800 ms fecha, limpa e chama onSuccess", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, updated: false }),
    })
    const onSuccess = vi.fn()
    render(<SimularWhatsAppModal onSuccess={onSuccess} />)
    fireEvent.click(screen.getByText("Simular WhatsApp"))
    fireEvent.change(screen.getByPlaceholderText("Ex: 62981269368"), {
      target: { value: "62981269368" },
    })
    fireEvent.click(screen.getByText("Simular Mensagem"))

    await waitFor(() => expect(onSuccess).toHaveBeenCalled(), { timeout: 3000 })
    expect(screen.queryByText("Simular Mensagem WhatsApp")).toBeNull()
  })
})
