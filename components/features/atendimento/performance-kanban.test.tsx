// @vitest-environment jsdom
/**
 * Performance do Kanban (3 métricas) — 2ª leva de testes.
 *
 * Cobre: zeros quando ainda não há dados, chamada autenticada ao resumo,
 * troca de período (Dia/Mês/Ano) refazendo a busca, formatação em BRL,
 * refreshTrigger e comportamento em falha / sem sessão.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

const mockGetSession = vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } }))
const mockSupabase = { auth: { getSession: mockGetSession } }
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

import { PerformanceKanban } from "./performance-kanban"

let resumo: any = null
let resumoOk = true

const responder = async (url: any, init: any = {}) => {
  if (String(url).startsWith("/api/tarefas/resumo")) {
    return { ok: resumoOk, json: async () => resumo }
  }
  return { ok: true, json: async () => ({}) }
}
const fetchMock = vi.fn(responder)

function urlsResumo() {
  return fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/tarefas/resumo"))
}

beforeEach(() => {
  resumo = null
  resumoOk = true
  fetchMock.mockReset()
  fetchMock.mockImplementation(responder)
  mockGetSession.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("PerformanceKanban — estados", () => {
  it("sem dados mostra zeros nos três cards", async () => {
    render(<PerformanceKanban />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    expect(screen.getByText("Total Vendido")).toBeTruthy()
    // Total Vendido e Ticket Médio começam zerados
    expect(screen.getAllByText("R$ 0,00")).toHaveLength(2)
    expect(screen.getByText("Ticket Médio")).toBeTruthy()
    expect(screen.getByText("Total de Vendas")).toBeTruthy()
    expect(screen.getByText("0")).toBeTruthy()
  })

  it("a chamada é autenticada e usa período=dia com a data de hoje", async () => {
    render(<PerformanceKanban />)
    await waitFor(() => expect(urlsResumo()).toHaveLength(1))

    const hoje = new Date().toISOString().split("T")[0]
    expect(urlsResumo()[0]).toBe(`/api/tarefas/resumo?periodo=dia&data=${hoje}`)

    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers.Authorization).toBe("Bearer tok-teste")
  })

  it("mostra os valores vindos da API formatados em BRL", async () => {
    resumo = { periodo: "dia", total_vendas: 1500, quantidade_vendas: 12, ticket_medio: 125 }
    render(<PerformanceKanban />)

    expect(await screen.findByText("R$ 1.500,00")).toBeTruthy()
    expect(screen.getByText("R$ 125,00")).toBeTruthy()
    expect(screen.getByText("12")).toBeTruthy()
  })

  it("quando a API recusa mantém os zeros (sem quebrar a tela)", async () => {
    resumoOk = false
    resumo = { total_vendas: 9999 }
    render(<PerformanceKanban />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByText("R$ 0,00")).toHaveLength(2))
    expect(screen.queryByText("R$ 9.999,00")).toBeNull()
  })

  it("sem sessão não faz nenhuma chamada", async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: null } } as any)
    render(<PerformanceKanban />)

    await waitFor(() => expect(mockGetSession).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("PerformanceKanban — período e refresh", () => {
  it("trocar para Mês e Ano refaz a busca com o período certo", async () => {
    render(<PerformanceKanban />)
    await waitFor(() => expect(urlsResumo()).toHaveLength(1))

    fireEvent.click(screen.getByText("Mês"))
    await waitFor(() => expect(urlsResumo()).toHaveLength(2))
    expect(urlsResumo()[1]).toContain("periodo=mes")

    fireEvent.click(screen.getByText("Ano"))
    await waitFor(() => expect(urlsResumo()).toHaveLength(3))
    expect(urlsResumo()[2]).toContain("periodo=ano")

    // permanece no período escolhido na busca seguinte
    fireEvent.click(screen.getByText("Dia"))
    await waitFor(() => expect(urlsResumo()).toHaveLength(4))
    expect(urlsResumo()[3]).toContain("periodo=dia")
  })

  it("mudar refreshTrigger refaz a busca (sem trocar de período)", async () => {
    const { rerender } = render(<PerformanceKanban />)
    await waitFor(() => expect(urlsResumo()).toHaveLength(1))

    rerender(<PerformanceKanban refreshTrigger={1} />)
    await waitFor(() => expect(urlsResumo()).toHaveLength(2))
    expect(urlsResumo()[1]).toContain("periodo=dia")

    rerender(<PerformanceKanban refreshTrigger={2} />)
    await waitFor(() => expect(urlsResumo()).toHaveLength(3))
    expect(urlsResumo()[2]).toContain("periodo=dia")
  })

  it("falha de rede não derruba o componente", async () => {
    fetchMock.mockRejectedValueOnce(new Error("rede caiu"))
    render(<PerformanceKanban />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByText("Total Vendido")).toBeTruthy()
    expect(screen.getAllByText("R$ 0,00")).toHaveLength(2)
  })
})
