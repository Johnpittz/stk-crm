// @vitest-environment jsdom
/**
 * AlertaContaDetectada — banner "Possível conta de energia detectada" no chat.
 * Cobre: badge de confiança, expansão dos dados detectados, dispensa,
 * criação da oportunidade (POST /api/oportunidades + PATCH do alerta como
 * aceito) e a auto-dismissa depois de 1,5 s.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste" } },
      }),
    },
  }),
}))

import { AlertaContaDetectada } from "./alerta-conta-detectada"

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function chamadas(metodo: string, caminho: string) {
  return fetchMock.mock.calls.filter(
    ([u, i]) =>
      (i as RequestInit | undefined)?.method === metodo && String(u).split("?")[0] === caminho
  ) as Array<[string, RequestInit]>
}

const DADOS = {
  uc: "1234567",
  consumo_kwh: 450,
  vencimento: "10/02/2027",
  valor_total: 999,
  bandeira: "Vermelha P2",
}

const onDismiss = vi.fn()
const onOportunidadeCriada = vi.fn()
const base = { onDismiss, onOportunidadeCriada, atendimentoId: "AT-1", dados: DADOS }

function abrir(props: Record<string, unknown> = {}) {
  return render(
    <AlertaContaDetectada {...base} confianca={0.85} {...props} />
  )
}

describe("AlertaContaDetectada", () => {
  it("mostra o título e a confiança arredondada em %", () => {
    abrir()
    expect(screen.getByText("Possível conta de energia detectada")).toBeTruthy()
    expect(screen.getByText("85% certeza")).toBeTruthy()
  })

  it("confiança baixa aparece com o percentual certo (60%)", () => {
    abrir({ confianca: 0.6 })
    expect(screen.getByText("60% certeza")).toBeTruthy()
    expect(screen.queryByText("85% certeza")).toBeNull()
  })

  it("dados detectados só aparecem depois de 'Ver dados detectados'", () => {
    abrir()
    expect(screen.queryByText("UC: 1234567")).toBeNull()
    fireEvent.click(screen.getByText("Ver dados detectados"))
    expect(screen.getByText("UC: 1234567")).toBeTruthy()
    expect(screen.getByText("450 kWh")).toBeTruthy()
    expect(screen.getByText("R$ 999")).toBeTruthy()
    expect(screen.getByText("Vence: 10/02/2027")).toBeTruthy()
    expect(screen.getByText("Bandeira Vermelha P2")).toBeTruthy()

    fireEvent.click(screen.getByText("Ocultar dados"))
    expect(screen.queryByText("UC: 1234567")).toBeNull()
  })

  it("sem dados detectados não oferece a expansão", () => {
    abrir({ dados: {} })
    expect(screen.queryByText("Ver dados detectados")).toBeNull()
    expect(screen.queryByText("Ocultar dados")).toBeNull()
  })

  it("'Dispensar' e o X do cabeçalho chamam onDismiss", () => {
    abrir()
    fireEvent.click(screen.getByText("Dispensar"))
    expect(onDismiss).toHaveBeenCalledTimes(1)

    const [x] = Array.from(document.querySelectorAll("button"))
    fireEvent.click(x)
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it("Criar Oportunidade: POST com os dados, marca o alerta como aceito e confirma", async () => {
    abrir()
    fireEvent.click(screen.getByText("Criar Oportunidade"))

    expect(await screen.findByText("Oportunidade criada com sucesso!")).toBeTruthy()

    const posts = chamadas("POST", "/api/oportunidades")
    expect(posts).toHaveLength(1)
    const corpo = JSON.parse(String(posts[0][1].body))
    expect(corpo.titulo).toBe("Conta de energia - Cliente")
    expect(corpo.tipo).toBe("gd")
    expect(corpo.atendimento_id).toBe("AT-1")
    expect(corpo.uc).toBe("1234567")
    expect(corpo.consumo_kwh).toBe(450)
    expect(String(corpo.descricao)).toContain("Valor: R$ 999")

    const patch = chamadas("PATCH", "/api/atendimentos/alertas")
    expect(patch).toHaveLength(1)
    expect(JSON.parse(String(patch[0][1].body))).toEqual({
      atendimento_id: "AT-1",
      mensagem_id: undefined,
      status: "aceito",
    })
  })

  it("depois de 1,5 s avisa a página e dispensa o alerta", async () => {
    abrir()
    fireEvent.click(screen.getByText("Criar Oportunidade"))
    await screen.findByText("Oportunidade criada com sucesso!")

    await waitFor(() => expect(onOportunidadeCriada).toHaveBeenCalled(), { timeout: 4000 })
    await waitFor(() => expect(onDismiss).toHaveBeenCalled(), { timeout: 4000 })
  })

  it("o botão fica travado enquanto cria", async () => {
    let resolver: ((v: unknown) => void) | null = null
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST" && String(url).startsWith("/api/oportunidades")) {
        return new Promise((r) => {
          resolver = r
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({}) })
    })
    abrir()
    const botao = screen.getByText("Criar Oportunidade").closest("button") as HTMLButtonElement
    expect(botao.disabled).toBe(false)
    fireEvent.click(botao)
    await waitFor(() => expect(resolver).toBeTruthy())
    expect(botao.disabled).toBe(true)
    resolver!({ ok: true, json: async () => ({}) })
  })
})
