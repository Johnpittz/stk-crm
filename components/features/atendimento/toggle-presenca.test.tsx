// @vitest-environment jsdom
/**
 * TogglePresenca — presença do vendedor no topo do Atendimento.
 * Estado inicial vem de `vendedorAtual.online` (mock: true) e o Switch
 * alterna entre "Ativo/Online" e "Inativo/Offline".
 */
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"

import { TogglePresenca } from "./toggle-presenca"

afterEach(() => cleanup())

describe("TogglePresenca", () => {
  it("abre online (vendedorAtual.online = true): Ativo + Online", () => {
    render(<TogglePresenca />)
    expect(screen.getByText("Ativo")).toBeTruthy()
    expect(screen.getByText("Online")).toBeTruthy()
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true")
  })

  it("clicar no switch leva para Inativo + Offline", () => {
    render(<TogglePresenca />)
    fireEvent.click(screen.getByRole("switch"))
    expect(screen.getByText("Inativo")).toBeTruthy()
    expect(screen.getByText("Offline")).toBeTruthy()
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false")
  })

  it("clicar de novo volta para Ativo + Online", () => {
    render(<TogglePresenca />)
    const sw = screen.getByRole("switch")
    fireEvent.click(sw)
    fireEvent.click(sw)
    expect(screen.getByText("Ativo")).toBeTruthy()
    expect(screen.getByText("Online")).toBeTruthy()
    expect(sw.getAttribute("aria-checked")).toBe("true")
  })

  it("mantém o rótulo de status coerente com o switch (nunca 'Inativo' com aria-checked=true)", () => {
    render(<TogglePresenca />)
    const sw = screen.getByRole("switch")
    const rotulo = () =>
      sw.getAttribute("aria-checked") === "true"
        ? screen.getByText("Ativo")
        : screen.getByText("Inativo")
    expect(rotulo()).toBeTruthy()
    fireEvent.click(sw)
    expect(rotulo()).toBeTruthy()
  })
})
