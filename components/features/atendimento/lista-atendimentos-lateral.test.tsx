// @vitest-environment jsdom
/**
 * ListaAtendimentosLateral — lista escura da coluna esquerda do Atendimento.
 * Cobre: loading/vazio, nome pelo nomeExibicaoAtendimento, seleção do card,
 * badge âmbar de "sem resposta" (régua de 24 h), etiquetas (3 + "+N"),
 * prévia "Você: " e o badge de espelho do número conectado no WAHA.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste" } },
      }),
    },
  }),
}))

import { ListaAtendimentosLateral } from "./lista-atendimentos-lateral"

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const agora = Date.now()
const haHoras = (h: number) => new Date(agora - h * 3_600_000).toISOString()

function base(p: Record<string, unknown> = {}) {
  return {
    id: "AT-1",
    telefone_cliente: "62981269368",
    nome_cliente: "João da Silva",
    assunto: "",
    ultima_mensagem: "Preciso de orçamento",
    ultima_mensagem_data: haHoras(1),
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
    <ListaAtendimentosLateral
      atendimentos={atendimentos}
      loading={loading}
      onRefresh={onRefresh}
      onAbrirChat={onAbrirChat}
      {...extra}
    />
  )
  return { ...utils, onRefresh, onAbrirChat }
}

describe("ListaAtendimentosLateral", () => {
  it("loading mostra 'Carregando...' e lista vazia avisa 'Nenhum atendimento'", () => {
    const { unmount } = abrir([], {}, true)
    expect(screen.getByText("Carregando...")).toBeTruthy()
    unmount()

    abrir([])
    expect(screen.getByText("Nenhum atendimento")).toBeTruthy()
  })

  it("renderiza nome, iniciais, telefone e prévia", () => {
    abrir([base()])
    expect(screen.getByText("João da Silva")).toBeTruthy()
    expect(screen.getByText("JO")).toBeTruthy()
    expect(screen.getByText("62981269368")).toBeTruthy()
    expect(screen.getByText(/Preciso de orçamento/)).toBeTruthy()

    // quem falou por último foi a gente → prefixo "Você: " no mesmo parágrafo
    const { unmount } = abrir([
      base({ id: "AT-9", ultima_mensagem_remetente: "vendedor", ultima_mensagem: "Segue a proposta" }),
    ])
    expect(screen.getByText("Você: Segue a proposta")).toBeTruthy()
    unmount()
  })

  it("clique no card abre o chat com o atendimento", () => {
    const { onAbrirChat } = abrir([base()])
    fireEvent.click(screen.getByText("João da Silva").closest(".cursor-pointer")!)
    expect(onAbrirChat).toHaveBeenCalledTimes(1)
    expect((onAbrirChat.mock.calls[0][0] as any).id).toBe("AT-1")
  })

  it("selectedId destaca o card (fundo e avatar da seleção)", () => {
    abrir([base(), base({ id: "AT-2", nome_cliente: "Maria Souza" })], {
      selectedId: "AT-2",
    })
    const card = screen.getByText("Maria Souza").closest(".cursor-pointer") as HTMLElement
    const outro = screen.getByText("João da Silva").closest(".cursor-pointer") as HTMLElement
    expect(card.className).toContain("bg-[#3B64CF]/30")
    expect(outro.className).not.toContain("bg-[#3B64CF]/30")
  })

  it("sem resposta há 30 h mostra o badge âmbar com as horas", () => {
    abrir([base({ ultima_mensagem_data: haHoras(30) })])
    expect(screen.getByText("30h")).toBeTruthy()
    expect(
      screen.getByTitle("Cliente aguardando nossa resposta há 30h")
    ).toBeTruthy()
  })

  it("resposta recente (2 h) e remetente do vendedor não geram badge", () => {
    abrir([
      base({ ultima_mensagem_data: haHoras(2) }),
      base({ id: "AT-2", ultima_mensagem_data: haHoras(48), ultima_mensagem_remetente: "vendedor" }),
    ])
    expect(screen.queryByTitle(/Cliente aguardando nossa resposta/)).toBeNull()
  })

  it("status fechado nunca entra na régua de sem-resposta", () => {
    abrir([base({ status: "fechado", ultima_mensagem_data: haHoras(72) })])
    expect(screen.queryByTitle(/Cliente aguardando nossa resposta/)).toBeNull()
  })

  it("etiquetas: mostra as 3 primeiras e o resto vira '+N'", () => {
    abrir([base()], {
      etiquetas: { "AT-1": ["Contatos", "Em Atendimento", "Fechado", "Venda Perdida", "Orçamento Feito"] },
    })
    expect(screen.getByText("Contatos")).toBeTruthy()
    expect(screen.getByText("Em Atendimento")).toBeTruthy()
    expect(screen.getByText("Fechado")).toBeTruthy()
    expect(screen.queryByText("Venda Perdida")).toBeNull()
    expect(screen.getByText("+2")).toBeTruthy()
  })

  it("badge de espelho só aparece para sessão CONECTADA", () => {
    const instancias = [
      { id: "i1", name: "whatsapp-principal", number: "5562981269368", status: "WORKING" },
    ]
    const { unmount } = abrir([base()], { instancias })
    expect(screen.getByText(/🔗 whatsapp-principal/)).toBeTruthy()
    expect(
      screen.getByTitle(/Número conectado no WAHA \(whatsapp-principal\)/)
    ).toBeTruthy()
    unmount()

    abrir(
      [base()],
      {
        instancias: [{ id: "i1", name: "parada", number: "5562981269368", status: "STOPPED" }],
      }
    )
    expect(screen.queryByText(/🔗/)).toBeNull()
  })

  it("telefone da conversa diferente do cliente vinculado cai em 'CLIENTE - <número>'", () => {
    abrir([
      base({
        nome_cliente: null,
        clientes: {
          id: "c2",
          nome_razao_social: "Nome Errado",
          telefone: "62911112222",
          celular: null,
        },
      }),
    ])
    expect(screen.queryByText("Nome Errado")).toBeNull()
    expect(screen.getByText("CLIENTE - 62981269368")).toBeTruthy()
  })
})
