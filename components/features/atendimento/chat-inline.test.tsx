// @vitest-environment jsdom
/**
 * ChatInline — conversa aberta dentro do Atendimento.
 * Cobre: placeholder sem conversa, carga das mensagens vindas do polling
 * externo (mensagensExternas), mensagem "virtual" quando a tabela está vazia,
 * cabeçalho (nome/telefone/instância/espelho), transferência com a lista
 * filtrada de vendedores, envio de mensagem e a trava de envio.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react"

// Singleton fiel ao @supabase/ssr: no browser createBrowserClient cacheia o
// cliente (cachedBrowserClient), então a identidade é ESTÁVEL entre renders.
// Devolver um objeto novo a cada chamada muda a identidade dos useCallback
// que dependem de `supabase`, os efeitos re-disparam e o fetch entra em laço
// (o teste de transferência travava a 100% de CPU por isso).
vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste", user: { id: "v-self" } } },
      }),
    },
  }
  return { createClient: () => client }
})

import { ChatInline } from "./chat-inline"

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
  vi.stubGlobal("fetch", fetchMock)
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ATENDIMENTO = {
  id: "AT-1",
  telefone_cliente: "62981269368",
  nome_cliente: "Maria Loja",
  status: "aberto",
  nao_lido: false,
  created_at: "2026-01-05T10:00:00.000Z",
}

const agoraISO = new Date().toISOString()

const MENSAGENS = [
  { id: "m1", remetente: "cliente", conteudo: "Bom dia, quero proposta", created_at: agoraISO, enviada_por: null },
  { id: "m2", remetente: "vendedor", conteudo: "Claro, já te mando", created_at: agoraISO, enviada_por: "v-self" },
]

function stub(rotas: Record<string, { ok: boolean; json: any }>) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const metodo = init?.method || "GET"
    const chave = `${metodo} ${String(url).split("?")[0]}`
    const rota = rotas[chave]
    if (rota) return Promise.resolve({ ok: rota.ok, json: async () => rota.json })
    return Promise.resolve({ ok: true, json: async () => ({}) })
  })
}

function chamadas(metodo: string) {
  return (fetchMock.mock.calls as unknown as Array<[string, RequestInit | undefined]>).filter(
    ([, init]) => (init?.method || "GET") === metodo
  )
}

const propsBase = {
  atendimento: ATENDIMENTO,
  onFechar: vi.fn(),
  onMarcarResolvido: vi.fn(),
  onMensagemEnviada: vi.fn(),
}

describe("ChatInline", () => {
  it("sem conversa selecionada mostra o placeholder", () => {
    render(<ChatInline atendimento={null} />)
    expect(screen.getByText("Selecione uma conversa para iniciar")).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("ao abrir mostra 'Carregando mensagens...' até o polling entregar os dados", () => {
    render(<ChatInline {...propsBase} mensagensExternas={[]} />)
    expect(screen.getByText("Carregando mensagens...")).toBeTruthy()
    expect(screen.queryByText("Bom dia, quero proposta")).toBeNull()
  })

  it("renderiza as mensagens quando o polling traz a lista nova", () => {
    const { rerender } = render(<ChatInline {...propsBase} mensagensExternas={[]} />)
    expect(screen.getByText("Carregando mensagens...")).toBeTruthy()

    rerender(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    expect(screen.getByText("Bom dia, quero proposta")).toBeTruthy()
    expect(screen.getByText("Claro, já te mando")).toBeTruthy()
    expect(screen.queryByText("Carregando mensagens...")).toBeNull()
  })

  it("mesma lista (sem mudança) mantém o estado e não reprocessa", () => {
    const { rerender } = render(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    expect(screen.getByText("Carregando mensagens...")).toBeTruthy()
    rerender(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    // ainda é a primeira carga: sem mensagens locais o loading continua
    expect(screen.getByText("Carregando mensagens...")).toBeTruthy()
  })

  it("lista vazia + ultima_mensagem do atendimento vira mensagem 'virtual'", () => {
    const { rerender } = render(
      <ChatInline {...propsBase} mensagensExternas={[]} />
    )
    rerender(
      <ChatInline
        {...propsBase}
        atendimento={{ ...ATENDIMENTO, ultima_mensagem: "Cliente enviou um boleto" }}
        mensagensExternas={[]}
      />
    )
    expect(screen.getByText("Cliente enviou um boleto")).toBeTruthy()
    expect(screen.queryByText("Nenhuma mensagem ainda")).toBeNull()
  })

  it("lista vazia e sem última mensagem → 'Nenhuma mensagem ainda'", () => {
    const { rerender } = render(<ChatInline {...propsBase} mensagensExternas={[]} />)
    rerender(<ChatInline {...propsBase} mensagensExternas={[]} />)
    expect(screen.getByText("Nenhuma mensagem ainda")).toBeTruthy()
  })

  it("cabeçalho: nome, telefone, sigla da instância e badge de espelho", () => {
    render(
      <ChatInline
        {...propsBase}
        instancias={[{ id: "i1", name: "whatsapp-principal", number: "5562981269368", status: "WORKING" }]}
        instancia="whatsapp-principal"
        mensagensExternas={MENSAGENS}
      />
    )
    expect(screen.getByText("Maria Loja")).toBeTruthy()
    expect(screen.getByText("62981269368")).toBeTruthy()
    // instância ativa (instancia === name) mostra as últimas 4 casas
    expect(screen.getByText("(9368)")).toBeTruthy()
    // número da conversa TAMBÉM é sessão conectada → badge de espelho
    expect(screen.getByText(/🔗 whatsapp-principal/)).toBeTruthy()
    expect(screen.getByTitle(/Número conectado no WAHA/)).toBeTruthy()
  })

  it("instância PARADA não gera badge de espelho (só sessão ativa)", () => {
    render(
      <ChatInline
        {...propsBase}
        instancias={[{ id: "i1", name: "whatsapp-principal", number: "5562981269368", status: "STOPPED" }]}
        mensagensExternas={MENSAGENS}
      />
    )
    expect(screen.queryByTitle(/Número conectado no WAHA/)).toBeNull()
  })

  it("nome só aparece se o telefone da conversa bater com o do cliente vinculado", () => {
    render(
      <ChatInline
        {...propsBase}
        atendimento={{
          ...ATENDIMENTO,
          telefone_cliente: "62911112222",
          nome_cliente: "Nome Salvo no Atendimento",
          clientes: { id: "c1", nome_razao_social: "Nome do Cliente Vinculado", telefone: "62981269368" },
        }}
        mensagensExternas={MENSAGENS}
      />
    )
    // telefones diferentes → cai no nome do atendimento, não no do vínculo
    expect(screen.getByText("Nome Salvo no Atendimento")).toBeTruthy()
    expect(screen.queryByText("Nome do Cliente Vinculado")).toBeNull()
  })

  it("botão Fechar chama onFechar", () => {
    const onFechar = vi.fn()
    render(<ChatInline {...propsBase} onFechar={onFechar} mensagensExternas={MENSAGENS} />)
    fireEvent.click(screen.getByTitle("Fechar chat"))
    expect(onFechar).toHaveBeenCalledTimes(1)
  })

  it("rodapé: botões de arquivo/áudio e aceita só os tipos aceitos pelo WhatsApp", () => {
    render(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    expect(screen.getByTitle("Enviar arquivo")).toBeTruthy()
    expect(screen.getByTitle("Gravar áudio")).toBeTruthy()
    const file = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(file).toBeTruthy()
    expect(file.accept).toBe("image/*,audio/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt")
  })

  it("sem ação de concluir aqui: ações do cabeçalho são só transferir e fechar", () => {
    // A página passa onMarcarResolvido para este componente, mas o chat inline
    // não renderiza botão de concluir — quem conclui é a lista/painel.
    render(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    expect(screen.queryByText(/Conclu/)).toBeNull()
    expect(screen.getByTitle("Transferir atendimento")).toBeTruthy()
    expect(screen.getByTitle("Fechar chat")).toBeTruthy()
  })

  it("marca como lido ao abrir (PATCH com nao_lido: false)", async () => {
    stub({})
    render(<ChatInline {...propsBase} atendimento={{ ...ATENDIMENTO, nao_lido: true }} mensagensExternas={MENSAGENS} />)
    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    const [, init] = chamadas("PATCH")[0]
    expect(JSON.parse(String(init!.body))).toEqual({ id: "AT-1", nao_lido: false })
  })

  it("enviar mensagem: POST com corpo certo, limpa o input e avisa a página", async () => {
    stub({ "POST /api/atendimentos/mensagens": { ok: true, json: { ok: true } } })
    const onMensagemEnviada = vi.fn()
    render(<ChatInline {...propsBase} onMensagemEnviada={onMensagemEnviada} mensagensExternas={MENSAGENS} />)

    const input = screen.getByPlaceholderText("Digite sua resposta...")
    expect((input as HTMLInputElement).disabled).toBe(false)
    fireEvent.change(input, { target: { value: "  Segue a proposta  " } })
    const botao = document.querySelector("button[type=submit]") as HTMLButtonElement
    expect(botao.disabled).toBe(false)
    fireEvent.click(botao)

    await waitFor(() => expect(chamadas("POST")).toHaveLength(1))
    const [url, init] = chamadas("POST")[0]
    expect(String(url).split("?")[0]).toBe("/api/atendimentos/mensagens")
    expect(JSON.parse(String(init!.body))).toEqual({
      atendimento_id: "AT-1",
      conteudo: "Segue a proposta",
      remetente: "vendedor",
      instance: undefined,
    })
    await waitFor(() => expect(onMensagemEnviada).toHaveBeenCalled())
    expect((screen.getByPlaceholderText("Digite sua resposta...") as HTMLInputElement).value).toBe("")
  })

  it("botão enviar fica desabilitado com o input vazio", () => {
    render(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    const botao = document.querySelector("button[type=submit]") as HTMLButtonElement
    expect(botao.disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText("Digite sua resposta..."), { target: { value: "oi" } })
    expect(botao.disabled).toBe(false)
  })

  it("falha no envio mantém o texto no input (usuário pode tentar de novo)", async () => {
    stub({ "POST /api/atendimentos/mensagens": { ok: false, json: { error: "boom" } } })
    const onMensagemEnviada = vi.fn()
    render(<ChatInline {...propsBase} onMensagemEnviada={onMensagemEnviada} mensagensExternas={MENSAGENS} />)
    const input = screen.getByPlaceholderText("Digite sua resposta...")
    fireEvent.change(input, { target: { value: "não foi" } })
    fireEvent.click(document.querySelector("button[type=submit]") as HTMLButtonElement)

    await waitFor(() => expect(chamadas("POST")).toHaveLength(1))
    await act(async () => {})
    expect(onMensagemEnviada).not.toHaveBeenCalled()
    expect((screen.getByPlaceholderText("Digite sua resposta...") as HTMLInputElement).value).toBe("não foi")
  })

  it("transferência: lista filtrada de vendedores e PATCH do novo dono", async () => {
    stub({
      "GET /api/vendedores": {
        ok: true,
        json: {
          vendedores: [
            { id: "v-self", nome_completo: "Eu Mesmo", cargo: "admin" },
            { id: "v2", nome_completo: "Maria Vendedora", cargo: "vendedor" },
            { id: "v3", nome_completo: "   ", cargo: "vendedor" },
            { id: "v4", nome_completo: "Suporte Ti", cargo: "suporte" },
            { id: "v5", nome_completo: "Carlos Gerente", cargo: "gerente_comercial" },
          ],
        },
      },
      "PATCH /api/atendimentos": { ok: true, json: { ok: true } },
    })
    const onMensagemEnviada = vi.fn()
    render(<ChatInline {...propsBase} onMensagemEnviada={onMensagemEnviada} mensagensExternas={MENSAGENS} />)

    fireEvent.click(screen.getByTitle("Transferir atendimento"))
    expect(screen.getByText("Transferir para:")).toBeTruthy()

    expect(await screen.findByText("Maria Vendedora")).toBeTruthy()
    expect(screen.getByText("Carlos Gerente")).toBeTruthy()
    expect(screen.queryByText("Eu Mesmo")).toBeNull() // o próprio
    expect(screen.queryByText("Suporte Ti")).toBeNull() // cargo inválido
    expect(screen.queryByText("Carregando vendedores...")).toBeNull()

    fireEvent.click(screen.getByText("Maria Vendedora").closest("button")!)
    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    const [, init] = chamadas("PATCH")[0]
    expect(JSON.parse(String(init!.body))).toEqual({ id: "AT-1", vendedor_id: "v2" })
    await waitFor(() => expect(onMensagemEnviada).toHaveBeenCalled())
    expect(screen.queryByText("Transferir para:")).toBeNull()
  })

  it("botão X do modo transferência volta para a conversa sem chamar a API", () => {
    stub({})
    render(<ChatInline {...propsBase} mensagensExternas={MENSAGENS} />)
    fireEvent.click(screen.getByTitle("Transferir atendimento"))
    expect(screen.getByText("Transferir para:")).toBeTruthy()
    const [x] = Array.from(document.querySelectorAll("button")).filter(
      (b) => b.querySelector("svg.lucide-x") && !b.title
    )
    fireEvent.click(x)
    expect(screen.queryByText("Transferir para:")).toBeNull()
    expect(chamadas("GET").filter(([u]) => String(u).startsWith("/api/vendedores"))).toHaveLength(0)
  })
})
