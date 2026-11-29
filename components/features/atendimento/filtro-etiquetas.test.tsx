// @vitest-environment jsdom
/**
 * FiltroEtiquetas — dropdown de etiquetas do painel lateral.
 * Fonte única: ETIQUETAS_DISPONIVEIS (@/lib/etiquetas). Regras visíveis:
 *  - abre/fecha o dropdown e fecha por overlay;
 *  - clicar na etiqueta já selecionada limpa o filtro (null);
 *  - o X limpa SEM abrir o dropdown (stopPropagation).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { ETIQUETAS_DISPONIVEIS } from "@/lib/etiquetas"

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({}),
}))

import { FiltroEtiquetas } from "./filtro-etiquetas"

afterEach(() => cleanup())

const abrir = (props: Partial<React.ComponentProps<typeof FiltroEtiquetas>> = {}) => {
  const onSelecionar = props.onSelecionar ?? vi.fn()
  const utils = render(
    <FiltroEtiquetas etiquetaSelecionada={null} {...props} onSelecionar={onSelecionar} />
  )
  return { ...utils, onSelecionar }
}

const botaoPrincipal = () => screen.getByRole("button")
const opcoesDoDropdown = () =>
  ETIQUETAS_DISPONIVEIS.map((e) => screen.getByRole("button", { name: e }))

describe("FiltroEtiquetas", () => {
  it("renderiza o botão 'Filtrar por etiqueta' quando nada está selecionado", () => {
    abrir()
    expect(screen.getByText("Filtrar por etiqueta")).toBeTruthy()
    expect(screen.queryByText("Contatos")).toBeNull()
  })

  it("clicar abre o dropdown com TODAS as etiquetas disponíveis", () => {
    abrir()
    fireEvent.click(botaoPrincipal())
    expect(opcoesDoDropdown()).toHaveLength(ETIQUETAS_DISPONIVEIS.length)
    ETIQUETAS_DISPONIVEIS.forEach((e) =>
      expect(screen.getByRole("button", { name: e })).toBeTruthy()
    )
  })

  it("escolher uma etiqueta chama onSelecionar com o valor e fecha o dropdown", () => {
    const { onSelecionar } = abrir()
    fireEvent.click(botaoPrincipal())
    fireEvent.click(screen.getByRole("button", { name: "Orçamento Feito" }))
    expect(onSelecionar).toHaveBeenCalledWith("Orçamento Feito")
    expect(screen.queryByRole("button", { name: "Fechado" })).toBeNull()
  })

  it("clicar na etiqueta JÁ selecionada limpa o filtro (null)", () => {
    const { onSelecionar } = abrir({ etiquetaSelecionada: "Fechado" })
    fireEvent.click(botaoPrincipal())
    // há dois botões "Fechado": o gatilho (mostra a etiqueta) e a opção do
    // dropdown — clicamos na do dropdown (a última)
    const opcoes = screen.getAllByRole("button", { name: "Fechado" })
    fireEvent.click(opcoes[opcoes.length - 1])
    expect(onSelecionar).toHaveBeenCalledWith(null)
  })

  it("com etiqueta selecionada o botão mostra a etiqueta (não o placeholder)", () => {
    abrir({ etiquetaSelecionada: "Fechado" })
    expect(screen.getByText("Fechado")).toBeTruthy()
    expect(screen.queryByText("Filtrar por etiqueta")).toBeNull()
  })

  it("o X limpa a seleção SEM abrir o dropdown (stopPropagation)", () => {
    const { container, onSelecionar } = abrir({ etiquetaSelecionada: "Fechado" })
    const btn = botaoPrincipal()
    const svgs = Array.from(btn.querySelectorAll("svg"))
    const iconeX = svgs[svgs.length - 1]
    fireEvent.click(iconeX)
    expect(onSelecionar).toHaveBeenCalledWith(null)
    // não abriu: nenhuma opção do dropdown visível
    expect(screen.queryByRole("button", { name: "Contatos" })).toBeNull()
    expect(container).toBeTruthy()
  })

  it("clicar no overlay fecha o dropdown", () => {
    abrir()
    fireEvent.click(botaoPrincipal())
    expect(screen.getByRole("button", { name: "Contatos" })).toBeTruthy()
    // overlay é o elemento fixed que cobre a tela (z-40), irmão do dropdown
    const overlay = document.querySelector(".fixed.inset-0.z-40")
    expect(overlay).toBeTruthy()
    fireEvent.click(overlay!)
    expect(screen.queryByRole("button", { name: "Contatos" })).toBeNull()
  })

  it("selecionar uma opção fecha o dropdown (não fica aberto)", () => {
    abrir()
    fireEvent.click(botaoPrincipal())
    fireEvent.click(screen.getByRole("button", { name: "Venda Perdida" }))
    expect(screen.queryByRole("button", { name: "Contatos" })).toBeNull()
  })
})
