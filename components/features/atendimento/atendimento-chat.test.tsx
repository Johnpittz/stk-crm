// @vitest-environment jsdom
/**
 * AtendimentoChat — modal de conversa (dialog) do módulo Atendimento.
 * Cobre: abertura/fechamento do dialog, carga de mensagens (com a mensagem
 * "virtual" de atendimento antigo), envio, envio duplicado, resolver,
 * transferência para vendedor (com o filtro de quem pode receber) e o
 * marcador de lido.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react"

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste", user: { id: "v1" } } },
      }),
    },
  }
  return { createClient: () => client }
})

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

import { AtendimentoChat } from "./atendimento-chat"

const ATENDIMENTO = {
  id: "at-1",
  telefone_cliente: "62981269368",
  nome_cliente: "João da Silva",
  status: "aberto",
  ultima_mensagem: null as string | null,
  ultima_mensagem_data: null as string | null,
  nao_lido: false,
  created_at: "2026-11-01T10:00:00.000Z",
}

const MENSAGENS = [
  {
    id: "m1",
    remetente: "cliente",
    conteudo: "Bom dia, quero uma proposta de GD",
    created_at: "2026-11-20T10:00:00.000Z",
    enviada_por: null,
  },
  {
    id: "m2",
    remetente: "vendedor",
    conteudo: "Bom dia! Já te mando",
    created_at: "2026-11-20T10:01:00.000Z",
    enviada_por: "v1",
  },
]

type Rota = { ok: boolean; json?: unknown }

function stubApi(respostas: Record<string, Rota | (() => Rota)>) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const chave = `${init?.method ?? "GET"} ${String(url).split("?")[0]}`
    const r = respostas[chave]
    if (!r) return { ok: true, json: async () => ({}) }
    const rota = typeof r === "function" ? r() : r
    return { ok: rota.ok, json: async () => rota.json ?? {} }
  })
}

const chamadas = (metodo: string) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === metodo)

function abrir(props: Partial<Parameters<typeof AtendimentoChat>[0]> = {}) {
  const onClose = vi.fn()
  const onMarcarResolvido = vi.fn(async () => {})
  const onMensagemEnviada = vi.fn()
  render(
    <AtendimentoChat
      atendimento={ATENDIMENTO}
      open
      onClose={onClose}
      onMarcarResolvido={onMarcarResolvido}
      onMensagemEnviada={onMensagemEnviada}
      {...props}
    />
  )
  return { onClose, onMarcarResolvido, onMensagemEnviada }
}

describe("AtendimentoChat", () => {
  it("com open=false não renderiza nada e não busca mensagens", () => {
    stubApi({})
    render(<AtendimentoChat atendimento={ATENDIMENTO} open={false} onClose={vi.fn()} />)
    expect(screen.queryByPlaceholderText("Digite sua resposta...")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("aberto: mostra nome, telefone e badge Aberto", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: MENSAGENS } },
    })
    abrir()
    expect(await screen.findByText("João da Silva")).toBeTruthy()
    expect(screen.getByText("62981269368")).toBeTruthy()
    expect(screen.getByText("Aberto")).toBeTruthy()
  })

  it("sem nome salvo usa 'CLIENTE - <telefone>' (nomeExibicaoCliente)", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
    })
    abrir({
      // null é o que a API devolve quando nunca houve nome — a interface do
      // componente declara string, mas o código trata null (nomeExibicaoCliente)
      atendimento: { ...ATENDIMENTO, nome_cliente: null } as any,
    })
    expect(await screen.findByText("CLIENTE - 62981269368")).toBeTruthy()
  })

  it("mostra loading e depois as mensagens do servidor", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: MENSAGENS } },
    })
    abrir()
    expect(screen.getByText("Carregando mensagens...")).toBeTruthy()
    expect(await screen.findByText("Bom dia, quero uma proposta de GD")).toBeTruthy()
    expect(screen.getByText("Bom dia! Já te mando")).toBeTruthy()
    expect(screen.queryByText("Carregando mensagens...")).toBeNull()
  })

  it("servidor sem mensagens → 'Nenhuma mensagem ainda'", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
    })
    abrir()
    expect(await screen.findByText("Nenhuma mensagem ainda")).toBeTruthy()
  })

  it("atendimento antigo sem histórico: a última mensagem vira mensagem virtual", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
    })
    abrir({
      atendimento: {
        ...ATENDIMENTO,
        ultima_mensagem: "Tenho uma conta de R$ 340 pra pagar",
        ultima_mensagem_data: "2026-11-19T09:00:00.000Z",
      },
    })
    expect(
      await screen.findByText("Tenho uma conta de R$ 340 pra pagar")
    ).toBeTruthy()
    expect(screen.queryByText("Nenhuma mensagem ainda")).toBeNull()
  })

  it("erro ao buscar mensagens cai no estado vazio (não trava em loading)", async () => {
    fetchMock.mockRejectedValue(new Error("timeout"))
    abrir()
    expect(await screen.findByText("Nenhuma mensagem ainda")).toBeTruthy()
  })

  it("digitar atualiza o input e o envio fica desabilitado com texto vazio", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: MENSAGENS } },
    })
    abrir()
    await screen.findByText("Bom dia, quero uma proposta de GD")
    const input = screen.getByPlaceholderText("Digite sua resposta...")
    const botao = (input.parentElement!.querySelector("button") as HTMLButtonElement)
    expect(botao.disabled).toBe(true)

    fireEvent.change(input, { target: { value: "  " } })
    expect(botao.disabled).toBe(true)

    fireEvent.change(input, { target: { value: "Segue a proposta" } })
    expect(botao.disabled).toBe(false)
    expect((input as HTMLInputElement).value).toBe("Segue a proposta")
  })

  it("enviar faz POST {atendimento_id, conteudo, remetente:vendedor}, limpa o input e avisa", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: MENSAGENS } },
      "POST /api/atendimentos/mensagens": { ok: true, json: { ok: true } },
    })
    const { onMensagemEnviada } = abrir()
    await screen.findByText("Bom dia, quero uma proposta de GD")

    fireEvent.change(screen.getByPlaceholderText("Digite sua resposta..."), {
      target: { value: "  Segue a proposta  " },
    })
    fireEvent.click(document.querySelector("button[type=submit]")!)

    await waitFor(() => expect(chamadas("POST")).toHaveLength(1))
    const [url, init] = chamadas("POST")[0]
    expect(String(url)).toBe("/api/atendimentos/mensagens")
    expect(JSON.parse(String(init!.body))).toEqual({
      atendimento_id: "at-1",
      conteudo: "Segue a proposta",
      remetente: "vendedor",
    })
    expect(onMensagemEnviada).toHaveBeenCalled()
    await waitFor(() =>
      expect((screen.getByPlaceholderText("Digite sua resposta...") as HTMLInputElement).value).toBe("")
    )
  })

  it("enquanto envia, botão e input ficam desabilitados (proteção contra duplo envio)", async () => {
    let resolverPost: ((v: unknown) => void) | null = null
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Promise((resolve) => {
          resolverPost = resolve
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({ mensagens: MENSAGENS }) })
    })
    abrir()
    await screen.findByText("Bom dia, quero uma proposta de GD")
    const input = screen.getByPlaceholderText("Digite sua resposta...")
    fireEvent.change(input, { target: { value: "mensagem unica" } })

    const botao = document.querySelector("button[type=submit]") as HTMLButtonElement
    expect(botao.disabled).toBe(false)
    fireEvent.click(botao)

    // com o POST pendente, a trava está ativa: não há como disparar de novo
    await waitFor(() => expect(resolverPost).toBeTruthy())
    expect(botao.disabled).toBe(true)
    expect((input as HTMLInputElement).disabled).toBe(true)
    expect(chamadas("POST")).toHaveLength(1)

    resolverPost!({ ok: true, json: async () => ({ ok: true }) })
    await waitFor(() =>
      expect((screen.getByPlaceholderText("Digite sua resposta...") as HTMLInputElement).value).toBe("")
    )
  })

  it("Resolver chama onMarcarResolvido com o id, avisa e fecha", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
    })
    const { onMarcarResolvido, onMensagemEnviada, onClose } = abrir()
    await screen.findByText("Nenhuma mensagem ainda")

    fireEvent.click(screen.getByText("Resolver"))
    await waitFor(() => expect(onMarcarResolvido).toHaveBeenCalledWith("at-1"))
    expect(onMensagemEnviada).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it("sem onMarcarResolvido não existe botão Resolver", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
    })
    render(<AtendimentoChat atendimento={ATENDIMENTO} open onClose={vi.fn()} />)
    await screen.findByText("Nenhuma mensagem ainda")
    expect(screen.queryByText("Resolver")).toBeNull()
  })

  it("marcarComoLido dispara PATCH {nao_lido:false} quando há não lidas", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
      "PATCH /api/atendimentos": { ok: true, json: {} },
    })
    abrir({ atendimento: { ...ATENDIMENTO, nao_lido: true } })
    await screen.findByText("Nenhuma mensagem ainda")
    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(JSON.parse(String(chamadas("PATCH")[0][1]!.body))).toEqual({
      id: "at-1",
      nao_lido: false,
    })
  })

  it("transferência: lista filtrada (só vendedores válidos, sem o próprio) e PATCH do novo dono", async () => {
    stubApi({
      "GET /api/atendimentos/mensagens": { ok: true, json: { mensagens: [] } },
      "GET /api/vendedores": {
        ok: true,
        json: {
          vendedores: [
            { id: "v2", nome_completo: "Maria Vendedora", cargo: "vendedor" },
            { id: "v1", nome_completo: "Eu Mesmo", cargo: "admin" },
            { id: "v3", nome_completo: "   ", cargo: "vendedor" },
            { id: "v4", nome_completo: "Suporte Geral", cargo: "suporte" },
            { id: "v5", nome_completo: "Carlos Gerente", cargo: "Gerente_Comercial" },
          ],
        },
      },
      "PATCH /api/atendimentos": { ok: true, json: {} },
    })
    const { onClose, onMensagemEnviada } = abrir()
    await screen.findByText("Nenhuma mensagem ainda")

    fireEvent.click(screen.getByTitle("Transferir atendimento"))
    expect(await screen.findByText("Transferir atendimento para:")).toBeTruthy()

    expect(await screen.findByText("Maria Vendedora")).toBeTruthy()
    expect(screen.getByText("Carlos Gerente")).toBeTruthy()
    expect(screen.queryByText("Eu Mesmo")).toBeNull()
    expect(screen.queryByText("Suporte Geral")).toBeNull()

    fireEvent.click(screen.getByText("Maria Vendedora").closest("button")!)
    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(JSON.parse(String(chamadas("PATCH")[0][1]!.body))).toEqual({
      id: "at-1",
      vendedor_id: "v2",
    })
    expect(onMensagemEnviada).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})
