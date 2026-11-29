// @vitest-environment jsdom
/**
 * Painel de Incentivos / Campanhas — 2ª leva de testes.
 *
 * Componente puro (mock de campanhas em lib/data/mock): cobre a listagem,
 * progresso em %, valores em R$ vs contagem, badge de ranking (só quando
 * existe), ações por campanha e a dica do rodapé.
 */
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"

import { PainelIncentivos } from "./painel-incentivos"
import { campanhas } from "@/lib/data/mock"

afterEach(() => cleanup())

describe("PainelIncentivos — campanhas", () => {
  it("lista todas as campanhas do mock com título e descrição", () => {
    render(<PainelIncentivos />)

    expect(screen.getByText("Campanhas")).toBeTruthy()
    expect(campanhas.length).toBeGreaterThan(0)
    for (const campanha of campanhas) {
      expect(screen.getByText(campanha.titulo)).toBeTruthy()
      expect(screen.getByText(campanha.descricao)).toBeTruthy()
    }
  })

  it("mostra o progresso em % de cada campanha", () => {
    render(<PainelIncentivos />)

    for (const campanha of campanhas) {
      expect(screen.getByText(`${campanha.progresso}%`)).toBeTruthy()
    }
    // rótulo do bloco de progresso em cada card
    expect(screen.getAllByText("Progresso")).toHaveLength(campanhas.length)
  })

  it("campanha em R$ mostra valor atual e meta formatados", () => {
    render(<PainelIncentivos />)

    const campValores = campanhas.find((c) => c.valorAtual)
    expect(campValores).toBeTruthy()
    expect(screen.getByText(`R$ ${campValores!.valorAtual!.toLocaleString()}`)).toBeTruthy()
    expect(screen.getByText(`Meta: R$ ${campValores!.valorMeta!.toLocaleString()}`)).toBeTruthy()
  })

  it("campanha por contagem mostra 'concluído' e 'Meta: n'", () => {
    render(<PainelIncentivos />)

    const campContagem = campanhas.find((c) => !c.valorAtual && c.atual != null)
    expect(campContagem).toBeTruthy()
    expect(screen.getByText(`${campContagem!.atual} concluído`)).toBeTruthy()
    expect(screen.getByText(`Meta: ${campContagem!.meta}`)).toBeTruthy()
    expect(screen.queryByText(/Meta: R\$/)).toBeTruthy() // a outra segue em R$
  })

  it("só quem tem ranking ganha o badge 'Nº lugar'", () => {
    render(<PainelIncentivos />)

    const comRanking = campanhas.filter((c) => c.ranking)
    const semRanking = campanhas.filter((c) => !c.ranking)

    for (const campanha of comRanking) {
      expect(screen.getByText(`${campanha.ranking}º lugar`)).toBeTruthy()
    }
    expect(screen.getAllByText(/no ranking geral/)).toHaveLength(comRanking.length)

    for (const campanha of semRanking) {
      expect(screen.queryByText(`${campanha.ranking}º lugar`)).toBeNull()
    }
  })

  it("cada campanha tem as ações 'Ver Detalhes' e 'Compartilhar'", () => {
    render(<PainelIncentivos />)

    expect(screen.getAllByText("Ver Detalhes")).toHaveLength(campanhas.length)
    expect(screen.getAllByText("Compartilhar")).toHaveLength(campanhas.length)
  })

  it("fecha com a dica de ranking", () => {
    render(<PainelIncentivos />)
    expect(screen.getByText(/Foque em clientes inativos/)).toBeTruthy()
  })
})
