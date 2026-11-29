/**
 * propostas-opcoes — constantes dos formulários da aba Propostas.
 * São a fonte única dos <select>: se uma opção some daqui, some da tela.
 */
import { describe, it, expect } from "vitest"
import {
  CONCESSIONARIAS,
  CLASSES_TARIFARIAS,
  SUBGRUPOS,
  BANDEIRAS,
  ESTADOS,
  DISTRIBUIDORAS,
  SUBGRUPOS_RECIEE,
  MODALIDADES,
  CLASSES_RECIEE,
  TENSOES,
  REGIMES_TRIBUTARIOS,
  GRUPOS,
} from "./propostas-opcoes"

const arrays = {
  CONCESSIONARIAS,
  CLASSES_TARIFARIAS,
  SUBGRUPOS,
  BANDEIRAS,
  ESTADOS,
  DISTRIBUIDORAS,
  SUBGRUPOS_RECIEE,
  MODALIDADES,
  CLASSES_RECIEE,
  TENSOES,
  REGIMES_TRIBUTARIOS,
  GRUPOS,
}

describe("propostas-opcoes", () => {
  it("todas as listas são não vazias e sem duplicatas", () => {
    for (const [nome, lista] of Object.entries(arrays)) {
      expect(lista.length, `${nome} não pode ser vazia`).toBeGreaterThan(0)
      expect(new Set(lista).size, `${nome} tem duplicata`).toBe(lista.length)
    }
  })

  it("ESTADOS cobre os 27 UF do Brasil (26 estados + DF)", () => {
    expect(ESTADOS).toHaveLength(27)
    expect(ESTADOS).toContain("GO")
    expect(ESTADOS).toContain("DF")
    expect(ESTADOS).toContain("SP")
  })

  it("SUBGRUPOS e SUBGRUPOS_RECIEE têm o mesmo conjunto (formulários não divergem)", () => {
    expect([...SUBGRUPOS].sort()).toEqual([...SUBGRUPOS_RECIEE].sort())
  })

  it("DISTRIBUIDORAS casa com o formulário GD (exceto ENERGISA GO, só no RECIEE)", () => {
    // ENERGISA GO existe no RECIEE mas não está na lista de concessionárias
    // do formulário GD — conhecido, não é divergência de conjunto.
    const foraDoGd = DISTRIBUIDORAS.filter((d) => !CONCESSIONARIAS.includes(d))
    expect(foraDoGd).toEqual(["ENERGISA GO"])
    expect(DISTRIBUIDORAS.length - foraDoGd.length).toBeGreaterThanOrEqual(5)
  })

  it("bandeiras cobrem P1 e P2; tarifárias cobrem Poder Público", () => {
    expect(BANDEIRAS).toEqual(["Verde", "Amarela", "Vermelha P1", "Vermelha P2"])
    expect(CLASSES_TARIFARIAS).toContain("Poder Público")
    expect(CLASSES_RECIEE).toContain("Iluminação Pública")
  })

  it("regimes tributários e grupos do RECIEE", () => {
    expect(REGIMES_TRIBUTARIOS).toContain("Simples Nacional")
    expect(GRUPOS).toEqual(["A", "B"])
    expect(MODALIDADES).toContain("Monômia")
    expect(TENSOES).toEqual(["Baixa", "Média", "Alta"])
  })
})
