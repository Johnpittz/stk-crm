// @vitest-environment jsdom
/**
 * ToggleIA — IA on/off do Atendimento.
 * Regras visíveis:
 *  - enquanto busca o estado, mostra o "IA" com loader (sem título de estado);
 *  - GET define o estado inicial (falha = desligada);
 *  - clicar envia PUT {ligado} e só então troca o estado na tela — se o
 *    servidor recusar (500), o estado anterior é MANTIDO (o próprio código
 *    documenta "Mantém estado anterior em caso de erro"; antes o toggle
 *    virava mesmo com o PUT falhando).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  cleanup,
} from "@testing-library/react"

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

import { ToggleIA } from "./toggle-ia"

const GET_OK = (ligado: boolean) =>
  Promise.resolve({ ok: true, json: async () => ({ ligado }) })

describe("ToggleIA", () => {
  it("enquanto carrega mostra o rótulo IA sem título de estado", () => {
    fetchMock.mockImplementation(() => new Promise(() => {})) // nunca resolve
    render(<ToggleIA />)
    expect(screen.getByText("IA")).toBeTruthy()
    expect(screen.queryByTitle(/IA ligada/)).toBeNull()
    expect(screen.queryByTitle(/IA desligada/)).toBeNull()
  })

  it("GET ligado=true → título 'IA ligada — clique para desligar'", async () => {
    fetchMock.mockImplementation(() => GET_OK(true))
    render(<ToggleIA />)
    expect(
      await screen.findByTitle("IA ligada — clique para desligar")
    ).toBeTruthy()
  })

  it("falha no GET → fica desligada (nunca assume ligada)", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error("rede caiu")))
    render(<ToggleIA />)
    expect(
      await screen.findByTitle("IA desligada — clique para ligar")
    ).toBeTruthy()
  })

  it("clicar envia PUT {ligado:false} e atualiza a tela", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) })
      }
      return GET_OK(true)
    })
    render(<ToggleIA />)
    const botao = await screen.findByTitle("IA ligada — clique para desligar")

    fireEvent.click(botao)

    expect(
      await screen.findByTitle("IA desligada — clique para ligar")
    ).toBeTruthy()
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")
    expect(put).toBeTruthy()
    expect(put![0]).toBe("/api/config/ia-toggle")
    expect(JSON.parse(String(put![1]!.body))).toEqual({ ligado: false })
  })

  it("PUT recusado pelo servidor (500) → mantém o estado anterior", async () => {
    let resolverPut: ((v: unknown) => void) | null = null
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return new Promise((resolve) => {
          resolverPut = resolve
        })
      }
      return GET_OK(true)
    })
    render(<ToggleIA />)
    const botao = await screen.findByTitle("IA ligada — clique para desligar")

    fireEvent.click(botao)
    await waitFor(() => expect(resolverPut).toBeTruthy())
    // servidor responde 500 — a gravação NÃO aconteceu
    await act(async () => {
      resolverPut!({ ok: false, status: 500, json: async () => ({ error: "db" }) })
    })

    expect(
      screen.getByTitle("IA ligada — clique para desligar")
    ).toBeTruthy()
    expect(screen.queryByTitle("IA desligada — clique para ligar")).toBeNull()
  })

  it("botão fica desabilitado enquanto salva (não dispara PUT duplicado)", async () => {
    let resolverPut: ((v: unknown) => void) | null = null
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        return new Promise((resolve) => {
          resolverPut = resolve
        })
      }
      return GET_OK(false)
    })
    render(<ToggleIA />)
    const botao = await screen.findByTitle("IA desligada — clique para ligar")

    fireEvent.click(botao)
    await waitFor(() => expect(resolverPut).toBeTruthy())
    expect((botao as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(botao)
    const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT")
    expect(puts).toHaveLength(1)

    await act(async () => {
      resolverPut!({ ok: true, json: async () => ({ success: true }) })
    })
  })
})
