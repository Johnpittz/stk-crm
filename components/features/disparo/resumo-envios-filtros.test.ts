/**
 * BARRA DE FILTROS DA VISÃO GERAL (13/12/2026, complemento) — o recorte
 * do Painel de Envios: `campanhasDoRecorte` (mesma regra da aba
 * Disparos) + `contarSemWhatsApp` (pares restritos às campanhas do
 * recorte), alimentando o `resumoEnvios` de sempre.
 *
 * TRAVA DE REGRESSÃO: sem filtro ativo, os números são EXATAMENTE os
 * atuais da tela (13/12: 1.690 enviadas · 1.530 falhas de envio ·
 * 1.545 sem WhatsApp · taxa 52% · fila 0 · 191 em pausadas).
 */
import { describe, it, expect } from "vitest";
import { resumoEnvios, campanhasDoRecorte, contarSemWhatsApp, type CampanhaEnvio } from "./resumo-envios";
import {
  FILTROS_DISPAROS_INICIAL,
  type FiltrosDisparos,
} from "@/lib/disparo/filtros-disparos";

const comFiltro = (parcial: Partial<FiltrosDisparos>): FiltrosDisparos => ({
  ...FILTROS_DISPAROS_INICIAL,
  ...parcial,
});

const paresDe = (campaignId: string, qtd: number, prefixo = "556299") =>
  new Set(Array.from({ length: qtd }, (_, i) => `${campaignId}|${prefixo}${1000 + i}`));

describe("trava de regressão — sem filtro, os números atuais", () => {
  // Os números reais da Visão Geral em 13/12/2026: Σsent 1.690,
  // Σfailed 3.075 (= 1.530 de envio + 1.545 sem WhatsApp), 191
  // contatos parados em campanha pausada, fila 0.
  const campanhas: CampanhaEnvio[] = [
    { id: "real-1", name: "GD para condomínios", status: "completed", sent: 1690, failed: 3075, numbers: [], tipo: "massa", instancia: "STK-1", created_at: "2026-12-10T13:00:00.000Z" },
    { id: "real-2", name: "Pausada", status: "paused", sent: 0, failed: 0, numbers: Array(191).fill("x"), tipo: "avulso", instancia: "STK-2", created_at: "2026-12-09T13:00:00.000Z" },
  ];
  const pares = paresDe("real-1", 1545);

  it("campanhasDoRecorte sem filtro devolve a lista intacta (mesma referência)", () => {
    expect(campanhasDoRecorte(campanhas, FILTROS_DISPAROS_INICIAL)).toBe(campanhas);
  });

  it("contarSemWhatsApp sem recorte (null) conta todos os pares", () => {
    expect(contarSemWhatsApp(pares, null)).toBe(1545);
  });

  it("resumo final == 1.690 / 1.530 / 1.545 / 52% / fila 0 / 191 pausadas", () => {
    const visiveis = campanhasDoRecorte(campanhas, FILTROS_DISPAROS_INICIAL);
    const r = resumoEnvios(visiveis, contarSemWhatsApp(pares, null));
    expect(r.enviadas).toBe(1690);
    expect(r.falhasEnvio).toBe(1530);
    expect(r.semWhatsApp).toBe(1545);
    expect(r.taxa).toBe(52);
    expect(r.contatos).toBe(0);
    expect(r.contatosPausadas).toBe(191);
  });
});

describe("campanhasDoRecorte — com filtro, recalcula tudo", () => {
  const campanhas: CampanhaEnvio[] = [
    { id: "m1", name: "Massa GD", status: "completed", sent: 100, failed: 50, numbers: [], tipo: "massa", instancia: "STK-1", created_at: "2026-12-12T13:00:00.000Z" },
    { id: "a1", name: "Avulso teste", status: "completed", sent: 30, failed: 10, numbers: [], tipo: "avulso", instancia: "STK-2", created_at: "2026-12-12T13:00:00.000Z" },
    { id: "r1", name: "Remarketing GD", status: "paused", sent: 7, failed: 3, numbers: ["1", "2"], tipo: "remarketing", instancia: "STK-1", created_at: "2026-11-01T13:00:00.000Z", nomeGrupo: "Campanha GD" },
  ];
  const pares = new Set<string>();
  paresDe("m1", 10).forEach((p) => pares.add(p));
  paresDe("a1", 4).forEach((p) => pares.add(p));
  paresDe("r1", 1).forEach((p) => pares.add(p));
  const AGORA = new Date("2026-12-13T13:00:00.000Z");

  const resumoDoRecorte = (f: FiltrosDisparos) => {
    const visiveis = campanhasDoRecorte(campanhas, f, AGORA);
    const ids = new Set(visiveis.map((c) => c.id!));
    return { visiveis, r: resumoEnvios(visiveis, contarSemWhatsApp(pares, ids)) };
  };

  it("tipo=massa: só a campanha de massa entra nas somas e nos pares", () => {
    const { visiveis, r } = resumoDoRecorte(comFiltro({ tipo: "massa" }));
    expect(visiveis.map((c) => c.id)).toEqual(["m1"]);
    expect(r.enviadas).toBe(100);
    expect(r.semWhatsApp).toBe(10);
    expect(r.falhasEnvio).toBe(40);
    expect(r.taxa).toBe(71); // 100 / (100 + 40)
  });

  it("sessão=STK-1: massa + remarketing; pausadas do recorte contam à parte", () => {
    const { r } = resumoDoRecorte(comFiltro({ sessao: "STK-1" }));
    expect(r.enviadas).toBe(107);
    expect(r.semWhatsApp).toBe(11);
    expect(r.contatosPausadas).toBe(2);
    expect(r.contatos).toBe(0);
  });

  it("status=paused (normalizado): só a pausada", () => {
    const { visiveis } = resumoDoRecorte(comFiltro({ status: "paused" }));
    expect(visiveis.map((c) => c.id)).toEqual(["r1"]);
  });

  it("período=7d: a campanha de novembro sai do recorte", () => {
    const { visiveis } = resumoDoRecorte(comFiltro({ periodo: "7d" }));
    expect(visiveis.map((c) => c.id)).toEqual(["m1", "a1"]);
  });

  it("busca casa pelo nome do disparo E pelo nome do grupo", () => {
    expect(
      resumoDoRecorte(comFiltro({ busca: "avulso" })).visiveis.map((c) => c.id),
    ).toEqual(["a1"]);
    // "campanha gd" não está no nome do disparo r1 — está no grupo dele
    expect(
      resumoDoRecorte(comFiltro({ busca: "campanha gd" })).visiveis.map((c) => c.id),
    ).toEqual(["r1"]);
  });

  it("filtro que não casa nada → resumo zerado (sem NaN)", () => {
    const { visiveis, r } = resumoDoRecorte(comFiltro({ busca: "inexistente" }));
    expect(visiveis).toEqual([]);
    expect(r).toMatchObject({ enviadas: 0, semWhatsApp: 0, falhasEnvio: 0, taxa: 0, totalCampanhas: 0 });
  });
});

describe("contarSemWhatsApp", () => {
  it("conta só os pares das campanhas do conjunto", () => {
    const pares = new Set(["c1|111", "c1|222", "c2|333", "c3|444"]);
    expect(contarSemWhatsApp(pares, new Set(["c1", "c3"]))).toBe(3);
    expect(contarSemWhatsApp(pares, new Set())).toBe(0);
    expect(contarSemWhatsApp(pares, null)).toBe(4);
  });
});
