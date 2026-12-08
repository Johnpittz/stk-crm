// @vitest-environment jsdom
/**
 * Motor de Oportunidades (Atendimento) — 2ª leva de testes.
 *
 * Cobre: carregando/erro, renderização dos cards (label do tipo, motivo,
 * contexto, potencial, badge "Alta" por probabilidade), promoções ativas
 * (% OFF, contagem de clientes), expansão/colapso da lista de clientes da
 * promoção, arquivamento e o recarregamento "Atualizar" (gerar_auto).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

import { MotorOportunidades } from "./motor-oportunidades"

let apiOportunidades: any[] = []
let apiPromocoes: any[] = []
let apiClientes: any[] = []

const fetchMock = vi.fn(async (url: any, init: any = {}) => {
  const u = String(url)
  if (u.startsWith("/api/promocoes/clientes")) {
    return { ok: true, json: async () => ({ clientes: apiClientes }) }
  }
  if (u.startsWith("/api/promocoes")) {
    return { ok: true, json: async () => ({ promocoes: apiPromocoes }) }
  }
  if (u.startsWith("/api/oportunidades")) {
    if (init.method === "PATCH") return { ok: true, json: async () => ({}) }
    return { ok: true, json: async () => ({ oportunidades: apiOportunidades }) }
  }
  return { ok: true, json: async () => ({}) }
})

function opp(parcial: Record<string, any> = {}) {
  return {
    id: "opp-1",
    tipo_origem: "alerta_churn",
    motivo_geracao: "Cliente sem compra há 15 dias",
    clientes: { id: "cli-1", nome_razao_social: "João Silva", telefone: null, celular: "11999998888" },
    contexto: { dias_sem_compra: 15, ultima_compra: "01/01/2026" },
    valor_estimado: 1200,
    probabilidade: 80,
    prioridade: "alta",
    created_at: "2026-01-10T10:00:00.000Z",
    ...parcial,
  }
}

function promo(parcial: Record<string, any> = {}) {
  return {
    id: "pro-1",
    titulo: "Promoção Solar 20%",
    descricao: null,
    tipo_promocao: "desconto_percentual",
    valor: 25,
    data_inicio: "2026-01-01",
    data_fim: "2026-12-31",
    produto: { id: "prod-1", nome: "Inversor 5kW", preco: 3500, categoria: "Inversores" },
    produto_id: "prod-1",
    total_clientes: 12,
    ...parcial,
  }
}

beforeEach(() => {
  apiOportunidades = []
  apiPromocoes = []
  apiClientes = []
  fetchMock.mockClear()
  mockSupabase.auth.getSession.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("MotorOportunidades — renderização", () => {
  it("mostra 'Carregando oportunidades...' enquanto busca", () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}))
    render(<MotorOportunidades />)
    expect(screen.getByText("Carregando oportunidades...")).toBeTruthy()
  })

  it("sem nada na API renderiza vazio sem quebrar nem travar no loading", async () => {
    render(<MotorOportunidades />)
    await waitFor(() => expect(screen.queryByText("Carregando oportunidades...")).toBeNull())
    expect(screen.queryByText("Cliente não identificado")).toBeNull()
  })

  it("busca falhando degrada para lista vazia (sem exceção propagada)", async () => {
    fetchMock.mockRejectedValueOnce(new Error("rede caiu"))
    render(<MotorOportunidades />)
    await waitFor(() => expect(screen.queryByText("Carregando oportunidades...")).toBeNull())
    expect(screen.getByText("Atualizar")).toBeTruthy()
    expect(screen.queryByText("Cliente não identificado")).toBeNull()
  })

  it("card mostra o label do tipo, motivo, contexto e potencial", async () => {
    apiOportunidades = [opp()]
    render(<MotorOportunidades />)

    expect(await screen.findByText("🔥 Cliente sem compra")).toBeTruthy()
    expect(screen.getByText("João Silva")).toBeTruthy()
    expect(screen.getByText("Cliente sem compra há 15 dias")).toBeTruthy()
    expect(screen.getByText("Sem compra há 15 dias | Última: 01/01/2026")).toBeTruthy()
    expect(screen.getByText("Potencial: R$ 1.200,00")).toBeTruthy()
    expect(screen.getByText("Alta")).toBeTruthy()
    expect(screen.getByText("Ligar")).toBeTruthy()
    expect(screen.getByText("Whats")).toBeTruthy()
  })

  it("probabilidade abaixo de 70 não ganha o badge Alta", async () => {
    apiOportunidades = [opp({ probabilidade: 40 })]
    render(<MotorOportunidades />)
    await screen.findByText("🔥 Cliente sem compra")
    expect(screen.queryByText("Alta")).toBeNull()
  })

  it("sem cliente vinculado mostra 'Cliente não identificado'", async () => {
    apiOportunidades = [opp({ clientes: null })]
    render(<MotorOportunidades />)
    expect(await screen.findByText("Cliente não identificado")).toBeTruthy()
  })

  it("badge do cabeçalho soma oportunidades + promoções", async () => {
    apiOportunidades = [opp(), opp({ id: "opp-2" })]
    apiPromocoes = [promo()]
    render(<MotorOportunidades />)

    expect(await screen.findAllByText("🔥 Cliente sem compra")).toHaveLength(2)
    const titulo = screen.getByText(/🎯 Oportunidades/)
    const badge = titulo.querySelector("div") // Badge é <div>
    expect(badge?.textContent).toBe("3")
  })

  it("promoções ativas aparecem com % OFF e contagem de clientes", async () => {
    apiPromocoes = [promo()]
    render(<MotorOportunidades />)

    expect(await screen.findByText("Promoções Ativas (1)")).toBeTruthy()
    expect(screen.getByText("Promoção Solar 20%")).toBeTruthy()
    expect(screen.getByText(/Inversor 5kW/)).toBeTruthy()
    expect(screen.getByText("25% OFF")).toBeTruthy()
    expect(screen.getByText("12 clientes")).toBeTruthy()
  })
})

describe("MotorOportunidades — promoções e ações", () => {
  beforeEach(() => {
    apiPromocoes = [promo()]
  })

  it("clicar no cabeçalho busca e expande os clientes da promoção", async () => {
    apiClientes = [
      {
        cliente_id: "cli-1",
        nome_razao_social: "Maria Souza",
        telefone: null,
        celular: "11911112222",
        total_compras: 3,
        valor_total_gasto: 4500,
        ultima_compra: "02/02/2026",
      },
    ]
    render(<MotorOportunidades />)
    fireEvent.click(await screen.findByText("Promoção Solar 20%"))

    expect(await screen.findByText("Maria Souza")).toBeTruthy()
    expect(screen.getByText("3 compras • R$ 4.500,00")).toBeTruthy()
    const link = screen.getByRole("link", { name: "" })
    expect(link.getAttribute("href")).toBe("https://wa.me/5511911112222")

    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls).toContain("/api/promocoes/clientes?produto_id=prod-1")
  })

  it("promoção sem clientes mostra 'Nenhum cliente encontrado'", async () => {
    apiClientes = []
    render(<MotorOportunidades />)
    fireEvent.click(await screen.findByText("Promoção Solar 20%"))
    expect(await screen.findByText("Nenhum cliente encontrado")).toBeTruthy()
  })

  it("clicar de novo recolhe a lista", async () => {
    apiClientes = [
      {
        cliente_id: "cli-1",
        nome_razao_social: "Maria Souza",
        telefone: null,
        celular: "11911112222",
        total_compras: 3,
        valor_total_gasto: 4500,
        ultima_compra: "02/02/2026",
      },
    ]
    render(<MotorOportunidades />)
    fireEvent.click(await screen.findByText("Promoção Solar 20%"))
    await screen.findByText("Maria Souza")

    fireEvent.click(screen.getByText("Promoção Solar 20%"))
    await waitFor(() => expect(screen.queryByText("Maria Souza")).toBeNull())
    // cacheia: não refaz a busca dos clientes
    const chamadasClientes = fetchMock.mock.calls.filter(([u]) =>
      String(u).startsWith("/api/promocoes/clientes")
    )
    expect(chamadasClientes).toHaveLength(1)
  })

  it("arquivar faz PATCH {status: arquivada} e remove o card", async () => {
    apiOportunidades = [opp()]
    render(<MotorOportunidades />)

    const h4 = await screen.findByText("🔥 Cliente sem compra")
    // h4 → linha do título → coluna → bloco do card
    const card = h4.parentElement!.parentElement!.parentElement!.parentElement as HTMLElement
    const arquivar = card.querySelector("button[class*='ml-auto']") as HTMLElement
    expect(arquivar).toBeTruthy()

    fireEvent.click(arquivar)

    await waitFor(() => expect(chamadasPatch()).toHaveLength(1))
    expect(JSON.parse(chamadasPatch()[0][1].body)).toEqual({
      id: "opp-1",
      status: "arquivada",
    })
    await waitFor(() => expect(screen.queryByText("🔥 Cliente sem compra")).toBeNull())
  })

  it("'Atualizar' refaz a busca com gerar_auto=true e fica desabilitado durante", async () => {
    apiOportunidades = [opp()]
    render(<MotorOportunidades />)
    await screen.findByText("🔥 Cliente sem compra")

    fetchMock.mockImplementationOnce(() => new Promise(() => {}))
    const botao = screen.getByText("Atualizar") as HTMLButtonElement
    fireEvent.click(botao)

    expect(botao.disabled).toBe(true)
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u]) => String(u) === "/api/oportunidades?gerar_auto=true")
      ).toBe(true)
    )
  })
})

function chamadasPatch() {
  return fetchMock.mock.calls.filter(([, init]: any) => init?.method === "PATCH") as Array<
    [string, any]
  >
}
