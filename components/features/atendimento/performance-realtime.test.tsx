// @vitest-environment jsdom
/**
 * Performance Hoje (barra de meta em tempo real) — 2ª leva de testes.
 *
 * Cobre: estado inicial (defaults R$ 2.000 / 0%), atraso de 8s antes da
 * primeira busca, intervalo de 60s, renderização dos dados da API,
 * travamento da barra em 100% (badge verde), ausência de sessão e limpeza
 * dos timers ao desmontar.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, act, cleanup } from "@testing-library/react"

const mockGetSession = vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } }))
const mockSupabase = { auth: { getSession: mockGetSession } }
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

import { PerformanceRealTime } from "./performance-realtime"

let resumo: any = null

const responder = async (url: any) => {
  if (String(url).startsWith("/api/tarefas/resumo")) {
    return { ok: true, json: async () => resumo }
  }
  return { ok: true, json: async () => ({}) }
}
const fetchMock = vi.fn(responder)

beforeEach(() => {
  resumo = null
  fetchMock.mockReset()
  fetchMock.mockImplementation(responder)
  mockGetSession.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/**
 * O wrapper `ui/progress.tsx` NÃO repassa `value` para o Root do radix, então
 * a barra fica sempre "indeterminate" e sem aria-valuenow. O que dá para
 * observar é o estilo do indicador: translateX(-(100 - value)%).
 */
function estiloIndicador() {
  const root = screen.getByRole("progressbar") as HTMLElement
  const indicador = root.querySelector("div") as HTMLElement
  return indicador.getAttribute("style") || ""
}

/** Avança os timers liberando as microtasks (fetch/estado). */
async function avançar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe("PerformanceRealTime — renderização", () => {
  it("começa com a meta padrão, valor zero e badge 0%", () => {
    render(<PerformanceRealTime />)

    expect(screen.getByText("Performance Hoje")).toBeTruthy()
    expect(screen.getByText("Meta: R$ 2.000,00")).toBeTruthy()
    expect(screen.getByText("R$ 0,00")).toBeTruthy()
    expect(screen.getByText("0%")).toBeTruthy()
    expect(estiloIndicador()).toContain("translateX(-100%)")
  })

  it("não busca antes dos 8s; depois busca e repete a cada 60s", async () => {
    render(<PerformanceRealTime />)
    expect(fetchMock).not.toHaveBeenCalled()

    await avançar(8000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `/api/tarefas/resumo?periodo=dia&data=${new Date().toISOString().split("T")[0]}`
    )
    expect(((fetchMock.mock.calls[0] as any[])[1] as any).headers.Authorization).toBe("Bearer tok-teste")

    await avançar(60000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("renderiza meta, valor e percentual vindos da API", async () => {
    resumo = { total_vendas: 2500, meta: 5000, percentual_meta: 50 }
    render(<PerformanceRealTime />)

    await avançar(8000)

    expect(screen.getByText("Meta: R$ 5.000,00")).toBeTruthy()
    expect(screen.getByText("R$ 2.500,00")).toBeTruthy()
    expect(screen.getByText("50%")).toBeTruthy()
    expect(estiloIndicador()).toContain("translateX(-50%)")
  })

  it("percentual acima de 100 trava a barra em 100 e o badge fica verde", async () => {
    resumo = { total_vendas: 3000, meta: 1000, percentual_meta: 300 }
    render(<PerformanceRealTime />)

    await avançar(8000)

    // 300% travaria a barra em translateX(200%) — o Math.min segura em 100%
    expect(estiloIndicador()).toContain("translateX(-0%)")
    const badge = screen.getByText("300%") as HTMLElement
    expect(badge.className).toContain("emerald")
  })
})

describe("PerformanceRealTime — sessão e ciclo de vida", () => {
  it("sem sessão não faz nenhuma chamada", async () => {
    mockGetSession.mockResolvedValueOnce({ data: { session: null } } as any)
    render(<PerformanceRealTime />)

    await avançar(8000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("falha de rede mantém os defaults (sem quebrar a barra)", async () => {
    fetchMock.mockRejectedValueOnce(new Error("rede caiu"))
    render(<PerformanceRealTime />)

    await avançar(8000)
    expect(screen.getByText("Meta: R$ 2.000,00")).toBeTruthy()
    expect(screen.getByText("R$ 0,00")).toBeTruthy()
  })

  it("desmontar limpa os timers (nenhuma chamada fantasma)", async () => {
    const { unmount } = render(<PerformanceRealTime />)
    unmount()

    await avançar(600000)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
