/**
 * FASE 1 (08/12) — reorganização da área de Disparos: o badge do cartão
 * passa a refletir os disparos do grupo, a "Disparos Diretos" some da
 * lista (os disparos dela viram avulsos) e a Nova Tentativa lista só os
 * disparos parados com falhas.
 */
import { describe, it, expect } from "vitest";
import {
  statusDoGrupo,
  statusDoCartao,
  organizarCampanhas,
  listarNovaTentativa,
} from "./campanhas-conteudo";

const disparo = (over: any = {}): any => ({
  id: `d-${over.name || "x"}`,
  name: "x",
  message: "",
  numbers: [],
  status: "completed",
  sent: 0,
  failed: 0,
  created_at: "2026-12-01T00:00:00Z",
  ...over,
});

const campanha = (over: any = {}): any => ({
  id: `c-${over.nome || "Campanha"}`,
  nome: "Campanha",
  descricao: "",
  tipo: "promocional",
  status: "rascunho",
  data_inicio: "",
  data_fim: "",
  meta: 0,
  created_at: "2026-12-01T00:00:00Z",
  disparos: [],
  ...over,
});

describe("statusDoGrupo — badge do cartão reflete os disparos", () => {
  it("em andamento vence tudo quando há disparo rodando", () => {
    expect(
      statusDoGrupo([
        disparo({ status: "completed" }),
        disparo({ status: "running" }),
      ]),
    ).toBe("running");
    expect(statusDoGrupo([disparo({ status: "processing" })])).toBe("running");
  });

  it("falhou vence concluído — é o grupo que precisa de nova tentativa", () => {
    expect(
      statusDoGrupo([
        disparo({ status: "completed" }),
        disparo({ status: "failed" }),
      ]),
    ).toBe("failed");
  });

  it("pausado, rascunho, concluído e cancelado", () => {
    expect(statusDoGrupo([disparo({ status: "paused" })])).toBe("paused");
    expect(statusDoGrupo([disparo({ status: "rascunho" })])).toBe("rascunho");
    expect(
      statusDoGrupo([
        disparo({ status: "completed" }),
        disparo({ status: "completed" }),
      ]),
    ).toBe("completed");
    expect(statusDoGrupo([disparo({ status: "cancelled" })])).toBe(
      "cancelled",
    );
  });

  it("sem disparos retorna null — o cartão usa o status da campanha", () => {
    expect(statusDoGrupo([])).toBeNull();
  });

  it("status desconhecido sozinho também retorna null", () => {
    expect(statusDoGrupo([disparo({ status: "esquisito" })])).toBeNull();
  });
});

describe("statusDoCartao — fallback para o status da campanha", () => {
  it("usa o status da campanha quando o grupo está vazio", () => {
    expect(statusDoCartao([], "agendada")).toBe("agendada");
  });

  it("prefere o status derivado dos disparos", () => {
    expect(
      statusDoCartao([disparo({ status: "failed" })], "em_andamento"),
    ).toBe("failed");
  });
});

describe("organizarCampanhas — 'Disparos Diretos' some da lista", () => {
  it("dobra os disparos dela para dentro do grupo avulso", () => {
    const diretos = campanha({
      nome: "Disparos Diretos",
      disparos: [disparo({ name: "d1" })],
    });
    const reais = campanha({
      nome: "GD 30%",
      disparos: [disparo({ name: "g1" })],
    });
    const out = organizarCampanhas([reais, diretos], [disparo({ name: "a1" })]);
    expect(out.map((c) => c.nome)).toEqual([
      "Disparos avulsos (sem campanha)",
      "GD 30%",
    ]);
    expect(out[0].disparos?.map((d: any) => d.name)).toEqual(["a1", "d1"]);
  });

  it("cria o grupo avulso mesmo sem avulsos, se só houver diretos", () => {
    const diretos = campanha({
      nome: "Disparos Diretos",
      disparos: [disparo({ name: "d1" })],
    });
    const out = organizarCampanhas([diretos], []);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("__avulsos");
  });

  it("sem avulsos nem diretos, não cria o grupo avulso", () => {
    const reais = campanha({ nome: "GD 30%", disparos: [] });
    const out = organizarCampanhas([reais], []);
    expect(out).toEqual([reais]);
  });

  it("ordena os avulsos por criação (mais recente primeiro)", () => {
    const diretos = campanha({
      nome: "Disparos Diretos",
      disparos: [
        disparo({ name: "velho", created_at: "2026-11-01T00:00:00Z" }),
      ],
    });
    const out = organizarCampanhas(
      [diretos],
      [disparo({ name: "novo", created_at: "2026-12-05T00:00:00Z" })],
    );
    expect(out[0].disparos?.map((d: any) => d.name)).toEqual([
      "novo",
      "velho",
    ]);
  });
});

describe("listarNovaTentativa — só os parados com falhas", () => {
  it("lista com o nome da campanha junto", () => {
    const c = campanha({
      nome: "GD 30%",
      disparos: [
        disparo({ name: "com falha", status: "completed", failed: 3 }),
        disparo({ name: "ok", status: "completed", failed: 0 }),
        disparo({ name: "rodando", status: "running", failed: 5 }),
        disparo({ name: "rascunho", status: "rascunho", failed: 0 }),
      ],
    });
    const out = listarNovaTentativa([c]);
    expect(out.map((x) => x.disparo.name)).toEqual(["com falha"]);
    expect(out[0].campanhaNome).toBe("GD 30%");
  });

  it("inclui pausado com falhas (corte automático)", () => {
    const c = campanha({
      nome: "A",
      disparos: [disparo({ name: "p", status: "paused", failed: 49 })],
    });
    expect(listarNovaTentativa([c])).toHaveLength(1);
  });

  it("vazio quando nada precisa de nova tentativa", () => {
    expect(listarNovaTentativa([])).toEqual([]);
  });
});
