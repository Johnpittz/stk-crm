/**
 * FILTRO COMPLETO DOS DISPAROS (13/12/2026) — lógica pura da barra de
 * filtros da aba Disparos: tipo, status, sessão, período e busca
 * combinados (AND) no nível do disparo.
 */
import { describe, it, expect } from "vitest";
import {
  FILTROS_DISPAROS_INICIAL,
  filtrarDisparos,
  filtrosDisparosAtivos,
  sessoesDosDisparos,
  tipoDoDisparo,
  type FiltrosDisparos,
} from "./campanhas-conteudo";

const disparo = (over: Record<string, any> = {}): any => ({
  id: "d1",
  name: "Disparo",
  status: "completed",
  tipo: "avulso",
  instancia: "STK-1",
  created_at: "2026-12-10T13:00:00.000Z",
  sent: 0,
  failed: 0,
  numbers: [],
  ...over,
});

const grupo = (nome: string, disparos: any[]): any => ({
  id: `g-${nome}`,
  nome,
  disparos,
});

const AGORA = new Date("2026-12-13T13:00:00.000Z"); // 10h SP de 13/12
const comFiltro = (parcial: Partial<FiltrosDisparos>): FiltrosDisparos => ({
  ...FILTROS_DISPAROS_INICIAL,
  ...parcial,
});

describe("tipoDoDisparo", () => {
  it("preserva massa e remarketing; o resto vira avulso", () => {
    expect(tipoDoDisparo({ tipo: "massa" })).toBe("massa");
    expect(tipoDoDisparo({ tipo: "remarketing" })).toBe("remarketing");
    expect(tipoDoDisparo({ tipo: "avulso" })).toBe("avulso");
    expect(tipoDoDisparo({ tipo: undefined })).toBe("avulso");
    expect(tipoDoDisparo({ tipo: null })).toBe("avulso");
    expect(tipoDoDisparo({ tipo: "zzz" })).toBe("avulso");
  });
});

describe("filtrosDisparosAtivos / limpar", () => {
  it("o estado inicial é 'sem filtros'; qualquer dimensão ativa liga", () => {
    expect(filtrosDisparosAtivos(FILTROS_DISPAROS_INICIAL)).toBe(false);
    expect(filtrosDisparosAtivos(comFiltro({ tipo: "massa" }))).toBe(true);
    expect(filtrosDisparosAtivos(comFiltro({ status: "failed" }))).toBe(true);
    expect(filtrosDisparosAtivos(comFiltro({ sessao: "STK-2" }))).toBe(true);
    expect(filtrosDisparosAtivos(comFiltro({ periodo: "hoje" }))).toBe(true);
    expect(filtrosDisparosAtivos(comFiltro({ busca: "gd" }))).toBe(true);
    expect(filtrosDisparosAtivos(comFiltro({ busca: "   " }))).toBe(false);
  });
});

describe("filtrarDisparos", () => {
  const base = [
    grupo("Campanha Promoção", [
      disparo({ id: "d1", name: "Black Friday GD", tipo: "massa", status: "completed", instancia: "STK-1" }),
      disparo({ id: "d2", name: "Lembrete", tipo: "avulso", status: "failed", instancia: "STK-2" }),
    ]),
    grupo("Disparos avulsos (sem campanha)", [
      disparo({ id: "d3", name: "Aviso rápido", tipo: "avulso", status: "completed", instancia: "STK-1" }),
    ]),
    grupo("Campanha vazia", []),
  ];

  it("sem filtros: lista intacta (inclusive grupo vazio) e total geral", () => {
    const r = filtrarDisparos(base, FILTROS_DISPAROS_INICIAL, AGORA);
    expect(r.grupos).toBe(base);
    expect(r.totalDisparos).toBe(3);
    expect(r.totalGeral).toBe(3);
  });

  it("por TIPO: só os disparos do tipo; grupo sem nenhum casando some", () => {
    const r = filtrarDisparos(base, comFiltro({ tipo: "massa" }), AGORA);
    expect(r.totalDisparos).toBe(1);
    expect(r.grupos).toHaveLength(1);
    expect(r.grupos[0]!.nome).toBe("Campanha Promoção");
    expect(r.grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["d1"]);
  });

  it("por STATUS: usa o status normalizado do disparo (processing = rodando)", () => {
    const lista = [
      grupo("G", [
        disparo({ id: "a", status: "processing" }),
        disparo({ id: "b", status: "concluido" }),
        disparo({ id: "c", status: "pending" }),
      ]),
    ];
    expect(filtrarDisparos(lista, comFiltro({ status: "running" }), AGORA).grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["a"]);
    expect(filtrarDisparos(lista, comFiltro({ status: "completed" }), AGORA).grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["b"]);
    expect(filtrarDisparos(lista, comFiltro({ status: "rascunho" }), AGORA).grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["c"]);
  });

  it("por SESSÃO: só os disparos daquela instancia", () => {
    const r = filtrarDisparos(base, comFiltro({ sessao: "STK-2" }), AGORA);
    expect(r.totalDisparos).toBe(1);
    expect(r.grupos[0]!.disparos![0]!.id).toBe("d2");
  });

  it("por PERÍODO hoje: dia civil de São Paulo, não o de UTC", () => {
    const lista = [
      grupo("G", [
        disparo({ id: "hoje", created_at: "2026-12-13T12:00:00.000Z" }), // 09h SP de 13/12
        disparo({ id: "ontem", created_at: "2026-12-13T02:30:00.000Z" }), // 23h30 SP de 12/12
      ]),
    ];
    const r = filtrarDisparos(lista, comFiltro({ periodo: "hoje" }), AGORA);
    expect(r.grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["hoje"]);
  });

  it("por PERÍODO 7d/30d: janela corrida para trás", () => {
    const lista = [
      grupo("G", [
        disparo({ id: "recente", created_at: "2026-12-06T14:00:00.000Z" }), // 6d23h antes
        disparo({ id: "antigo", created_at: "2026-12-06T12:00:00.000Z" }), // 7d1h antes
        disparo({ id: "velho", created_at: "2026-11-01T12:00:00.000Z" }),
      ]),
    ];
    const r7 = filtrarDisparos(lista, comFiltro({ periodo: "7d" }), AGORA);
    expect(r7.grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["recente"]);
    const r30 = filtrarDisparos(lista, comFiltro({ periodo: "30d" }), AGORA);
    expect(r30.grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["recente", "antigo"]);
  });

  it("por BUSCA: nome do disparo OU da campanha, sem acento nem caixa", () => {
    const porDisparo = filtrarDisparos(base, comFiltro({ busca: "black friday" }), AGORA);
    expect(porDisparo.grupos[0]!.disparos!.map((d: any) => d.id)).toEqual(["d1"]);
    // "promocao" (sem acento) casa com o NOME DO GRUPO "Campanha Promoção"
    // → todos os disparos do grupo passam no critério da busca
    const porGrupo = filtrarDisparos(base, comFiltro({ busca: "promocao" }), AGORA);
    expect(porGrupo.totalDisparos).toBe(2);
    expect(porGrupo.grupos[0]!.nome).toBe("Campanha Promoção");
  });

  it("combinação AND: um critério falhando exclui o disparo", () => {
    const quase = comFiltro({ tipo: "massa", status: "failed", sessao: "STK-1", busca: "black" });
    expect(filtrarDisparos(base, quase, AGORA).totalDisparos).toBe(0); // d1 é completed, não failed
    const certo = comFiltro({ tipo: "massa", status: "completed", sessao: "STK-1", periodo: "30d", busca: "black" });
    const r = filtrarDisparos(base, certo, AGORA);
    expect(r.totalDisparos).toBe(1);
    expect(r.grupos[0]!.disparos![0]!.id).toBe("d1");
  });

  it("nada casa: grupos vazios e contador 0 (estado vazio da tela)", () => {
    const r = filtrarDisparos(base, comFiltro({ busca: "inexistente" }), AGORA);
    expect(r.grupos).toEqual([]);
    expect(r.totalDisparos).toBe(0);
    expect(r.totalGeral).toBe(3);
  });
});

describe("sessoesDosDisparos", () => {
  it("dedupe, ordem canônica primeiro e desconhecidas por último", () => {
    const lista = [
      grupo("G", [
        disparo({ instancia: "STK-ADM" }),
        disparo({ instancia: "STK-1" }),
        disparo({ instancia: "STK-1" }),
        disparo({ instancia: "SALAO_1" }),
        disparo({ instancia: "" }),
        disparo({ instancia: "STK-3" }),
      ]),
    ];
    expect(sessoesDosDisparos(lista)).toEqual(["STK-1", "STK-3", "STK-ADM", "SALAO_1"]);
  });
});
