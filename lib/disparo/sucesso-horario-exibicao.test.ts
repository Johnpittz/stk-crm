/**
 * SUCESSO POR HORÁRIO — controles de EXIBIÇÃO do bloco (complemento
 * 13/12/2026, Parte 2): ordenar as horas (4 critérios) e o corte
 * mínimo que esconde as horas fracas. São funções de exibição: a
 * estrela de "Melhor horário" (melhorHora da agregação) NÃO entra
 * nelas e não muda com elas — travado aqui e no teste do componente.
 */
import { describe, it, expect } from "vitest";
import {
  ordenarLinhasHorario,
  aplicarCorteHorario,
  CORTE_HORARIO_INICIAL,
  type LinhaHorario,
} from "./sucesso-horario";

const linha = (over: Partial<LinhaHorario>): LinhaHorario => ({
  hora: 10,
  enviados: 0,
  falhasEnvio: 0,
  tentativas: 0,
  taxaSucesso: 0,
  lidos: 0,
  respostas: 0,
  taxaResposta: 0,
  ...over,
});

const LINHAS: LinhaHorario[] = [
  linha({ hora: 9, enviados: 52, falhasEnvio: 10, tentativas: 62, taxaSucesso: 84, respostas: 2 }),
  linha({ hora: 10, enviados: 157, falhasEnvio: 64, tentativas: 221, taxaSucesso: 71, respostas: 9 }),
  linha({ hora: 13, enviados: 300, falhasEnvio: 461, tentativas: 761, taxaSucesso: 39, respostas: 4 }),
  linha({ hora: 19, enviados: 90, falhasEnvio: 551, tentativas: 641, taxaSucesso: 14, respostas: 12 }),
];

describe("ordenarLinhasHorario — os 4 critérios", () => {
  it("hora (padrão): cronológica", () => {
    expect(ordenarLinhasHorario([...LINHAS].reverse(), "hora").map((l) => l.hora)).toEqual([9, 10, 13, 19]);
  });

  it("sucesso: maior taxa primeiro, desempate pela hora", () => {
    expect(ordenarLinhasHorario(LINHAS, "sucesso").map((l) => l.hora)).toEqual([9, 10, 13, 19]);
    const empate = [
      linha({ hora: 15, taxaSucesso: 50 }),
      linha({ hora: 8, taxaSucesso: 50 }),
    ];
    expect(ordenarLinhasHorario(empate, "sucesso").map((l) => l.hora)).toEqual([8, 15]);
  });

  it("enviados: maior volume primeiro", () => {
    expect(ordenarLinhasHorario(LINHAS, "enviados").map((l) => l.hora)).toEqual([13, 10, 19, 9]);
  });

  it("respostas: mais respostas primeiro", () => {
    expect(ordenarLinhasHorario(LINHAS, "respostas").map((l) => l.hora)).toEqual([19, 10, 13, 9]);
  });

  it("não muta a lista de entrada", () => {
    const copia = [...LINHAS];
    ordenarLinhasHorario(copia, "enviados");
    expect(copia.map((l) => l.hora)).toEqual([9, 10, 13, 19]);
  });
});

describe("aplicarCorteHorario — esconde as horas fracas", () => {
  it("corte inicial (0/0) não esconde nada", () => {
    const { visiveis, escondidas } = aplicarCorteHorario(LINHAS, CORTE_HORARIO_INICIAL);
    expect(visiveis).toHaveLength(4);
    expect(escondidas).toBe(0);
  });

  it("sucesso mínimo ≥50%: ficam 9h e 10h", () => {
    const { visiveis, escondidas } = aplicarCorteHorario(LINHAS, { sucessoMin: 50, enviosMin: 0 });
    expect(visiveis.map((l) => l.hora)).toEqual([9, 10]);
    expect(escondidas).toBe(2);
  });

  it("envios mínimos ≥100: ficam 10h e 13h", () => {
    const { visiveis } = aplicarCorteHorario(LINHAS, { sucessoMin: 0, enviosMin: 100 });
    expect(visiveis.map((l) => l.hora)).toEqual([10, 13]);
  });

  it("os dois cortes combinam (AND): ≥50% E ≥100 enviados → só 10h", () => {
    const { visiveis, escondidas } = aplicarCorteHorario(LINHAS, { sucessoMin: 50, enviosMin: 100 });
    expect(visiveis.map((l) => l.hora)).toEqual([10]);
    expect(escondidas).toBe(3);
  });
});
