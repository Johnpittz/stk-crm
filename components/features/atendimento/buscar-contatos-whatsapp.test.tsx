// @vitest-environment jsdom
/**
 * BuscarContatosWhatsApp — modal de busca de contatos no WAHA.
 * Cobre: guarda `deveBuscarContatos` (fechado = sem requisição), debounce de
 * 300 ms, montagem da URL (search/instance/limit), estados vazio/carregando/
 * erro, render dos contatos (nome, número extraído do JID, badges Salvo e
 * Grupo), seleção e fechamento.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

import { BuscarContatosWhatsApp } from "./buscar-contatos-whatsapp"

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ contacts: [] }) })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const CONTATOS = [
  {
    id: "1",
    remoteJid: "5562981269368@s.whatsapp.net",
    pushName: "Maria Loja",
    profilePicUrl: null,
    isSaved: true,
    isGroup: false,
    type: "chat",
  },
  {
    id: "2",
    remoteJid: "556291112222@s.whatsapp.net",
    pushName: null,
    profilePicUrl: null,
    isSaved: false,
    isGroup: true,
    type: "chat",
  },
]

function abrir(props: Record<string, unknown> = {}) {
  const onContact = vi.fn()
  const onClose = vi.fn()
  const utils = render(
    <BuscarContatosWhatsApp
      open
      onClose={onClose}
      onSelect={onContact}
      {...props}
    />
  )
  return { ...utils, onContact, onClose }
}

describe("BuscarContatosWhatsApp", () => {
  it("fechado não renderiza nada e NÃO dispara requisição (deveBuscarContatos)", async () => {
    const { container } = render(
      <BuscarContatosWhatsApp open={false} onClose={vi.fn()} onSelect={vi.fn()} />
    )
    expect(container.innerHTML).toBe("")
    await new Promise((r) => setTimeout(r, 450))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("aberto: cabeçalho, campo de busca e o texto inicial", () => {
    abrir()
    expect(screen.getByText("Buscar Contatos WhatsApp")).toBeTruthy()
    expect(screen.getByPlaceholderText("Buscar por nome ou número...")).toBeTruthy()
    expect(screen.getByText("Digite para buscar contatos")).toBeTruthy()
  })

  it("busca só depois do debounce de 300 ms, com search/instance/limit na URL", async () => {
    abrir({ instance: "principal" })
    const campo = screen.getByPlaceholderText("Buscar por nome ou número...")
    fireEvent.change(campo, { target: { value: "6298" } })

    // antes dos 300 ms não há requisição
    expect(fetchMock).not.toHaveBeenCalled()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 2000 })

    const url = String(fetchMock.mock.calls[0][0])
    expect(url.startsWith("/api/whatsapp/contacts?")).toBe(true)
    expect(url).toContain("search=6298")
    expect(url).toContain("instance=principal")
    expect(url).toContain("limit=100")
  })

  it("digitar rápido reseta o debounce: uma única requisição", async () => {
    abrir()
    const campo = screen.getByPlaceholderText("Buscar por nome ou número...")
    fireEvent.change(campo, { target: { value: "6" } })
    fireEvent.change(campo, { target: { value: "62" } })
    fireEvent.change(campo, { target: { value: "629" } })
    await waitFor(() => expect(fetchMock).toHaveBeenCalled(), { timeout: 2000 })
    await new Promise((r) => setTimeout(r, 450))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain("search=629")
  })

  it("renderiza nome, número extraído do JID, badges e o rodapé de contagem", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ contacts: CONTATOS }) })
    abrir()
    expect(await screen.findByText("Maria Loja")).toBeTruthy()
    expect(screen.getByText("5562981269368")).toBeTruthy()
    expect(screen.getByText("Salvo")).toBeTruthy()
    // sem nome → rótulo padrão; grupo → badge e número sem o sufixo
    expect(screen.getByText("Sem nome")).toBeTruthy()
    expect(screen.getByText("Grupo")).toBeTruthy()
    expect(screen.getByText("556291112222")).toBeTruthy()
    expect(screen.getByText("2 contato(s) encontrado(s)")).toBeTruthy()
  })

  it("sem resultados com termo digitado avisa 'Nenhum contato encontrado'", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ contacts: [] }) })
    abrir()
    fireEvent.change(screen.getByPlaceholderText("Buscar por nome ou número..."), {
      target: { value: "999" },
    })
    expect(await screen.findByText("Nenhum contato encontrado")).toBeTruthy()
    expect(screen.getByText("0 contato(s) encontrado(s)")).toBeTruthy()
  })

  it("falha na API mostra a mensagem de erro", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) })
    abrir()
    expect(await screen.findByText("Erro ao buscar contatos")).toBeTruthy()
    expect(screen.queryByText("Digite para buscar contatos")).toBeNull()
  })

  it("selecionar um contato devolve o contato, fecha e limpa a busca", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ contacts: CONTATOS }) })
    const { onContact, onClose } = abrir()
    fireEvent.click(await screen.findByText("Maria Loja"))
    expect(onContact).toHaveBeenCalledWith(CONTATOS[0])
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Maria Loja")).toBeNull()
  })

  it("o X do cabeçalho fecha o modal", () => {
    const { onClose, container } = abrir()
    const [x] = Array.from(container.querySelectorAll("button"))
    fireEvent.click(x)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("mostra 'Buscando contatos...' enquanto a requisição está pendente", async () => {
    let resolver: ((v: unknown) => void) | null = null
    fetchMock.mockImplementation(
      () =>
        new Promise((r) => {
          resolver = r
        })
    )
    abrir()
    expect(await screen.findByText("Buscando contatos...")).toBeTruthy()
    resolver!({ ok: true, json: async () => ({ contacts: [] }) })
    await waitFor(() => expect(screen.queryByText("Buscando contatos...")).toBeNull())
  })

  // 28/11 — o modal só fechava pelo X. ESC e clique no fundo não faziam nada,
  // e o overlay ficava aberto interceptando o clique do próximo passo da tela
  // (a bateria de usabilidade reprovou "Fechar painel" e "Novo Contato" por
  // causa disso).
  it("ESC fecha o modal", () => {
    const { onClose } = abrir()
    fireEvent.keyDown(document, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("clique no fundo (backdrop) fecha; clique DENTRO do painel não", () => {
    const { onClose, container } = abrir()
    const backdrop = container.firstElementChild as HTMLElement
    expect(backdrop).toBeTruthy()

    fireEvent.mouseDown(screen.getByPlaceholderText("Buscar por nome ou número..."))
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.mouseDown(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
