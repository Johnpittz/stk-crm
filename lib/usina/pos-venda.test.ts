/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 5: etapas pós-venda da
 * usina (Vendido → … → Instalada/Ligada) com data da mudança e
 * histórico, gravados nos dados da linha "usina" sem migration.
 */
import { describe, it, expect } from "vitest";
import {
  ETAPAS_POS_VENDA_USINA,
  indiceEtapaPosVenda,
  aplicarEtapaPosVenda,
} from "./pos-venda";

const AGORA = new Date("2026-12-11T13:00:00.000Z");

describe("ETAPAS_POS_VENDA_USINA", () => {
  it("é o fluxo aprovado no desenho, nesta ordem", () => {
    expect([...ETAPAS_POS_VENDA_USINA]).toEqual([
      "Vendido",
      "Homologação",
      "Aguardando instalação",
      "Instalação agendada",
      "Instalada/Ligada",
    ]);
    expect(indiceEtapaPosVenda("Vendido")).toBe(0);
    expect(indiceEtapaPosVenda("Instalada/Ligada")).toBe(4);
    expect(indiceEtapaPosVenda("")).toBe(-1);
    expect(indiceEtapaPosVenda("etapa inventada")).toBe(-1);
  });
});

describe("aplicarEtapaPosVenda", () => {
  it("primeira definição da etapa carimba a data e abre o histórico", () => {
    const saida = aplicarEtapaPosVenda(
      { potencia_kwp: 8.25, status: "Em projeto" },
      { potencia_kwp: 8.25, status: "Em projeto", etapa_pos_venda: "Vendido" },
      AGORA
    );
    expect(saida.etapa_pos_venda).toBe("Vendido");
    expect(saida.etapa_pos_venda_em).toBe("2026-12-11");
    expect(saida.historico_etapas).toEqual([
      { etapa: "Vendido", em: "2026-12-11T13:00:00.000Z" },
    ]);
  });

  it("mudar de etapa atualiza a data e acrescenta o marco", () => {
    const antes = {
      etapa_pos_venda: "Vendido",
      etapa_pos_venda_em: "2026-12-01",
      historico_etapas: [{ etapa: "Vendido", em: "2026-12-01T10:00:00.000Z" }],
    };
    const saida = aplicarEtapaPosVenda(antes, { etapa_pos_venda: "Homologação" }, AGORA);
    expect(saida.etapa_pos_venda_em).toBe("2026-12-11");
    expect(saida.historico_etapas).toEqual([
      { etapa: "Vendido", em: "2026-12-01T10:00:00.000Z" },
      { etapa: "Homologação", em: "2026-12-11T13:00:00.000Z" },
    ]);
  });

  it("salvar sem mudar a etapa preserva data e histórico (o form não conhece o histórico)", () => {
    const antes = {
      etapa_pos_venda: "Vendido",
      etapa_pos_venda_em: "2026-12-01",
      historico_etapas: [{ etapa: "Vendido", em: "2026-12-01T10:00:00.000Z" }],
    };
    // o formulário manda os dados SEM historico_etapas e SEM etapa_pos_venda_em
    const saida = aplicarEtapaPosVenda(
      antes,
      { etapa_pos_venda: "Vendido", potencia_kwp: 9 },
      AGORA
    );
    expect(saida.etapa_pos_venda_em).toBe("2026-12-01");
    expect(saida.historico_etapas).toEqual(antes.historico_etapas);
  });

  it("limpar a etapa remove o carimbo de data, mas mantém o histórico", () => {
    const antes = {
      etapa_pos_venda: "Vendido",
      etapa_pos_venda_em: "2026-12-01",
      historico_etapas: [{ etapa: "Vendido", em: "2026-12-01T10:00:00.000Z" }],
    };
    const saida = aplicarEtapaPosVenda(antes, { etapa_pos_venda: "" }, AGORA);
    expect(saida.etapa_pos_venda_em).toBeUndefined();
    expect(saida.historico_etapas).toEqual(antes.historico_etapas);
  });

  it("sem etapa nenhuma, não inventa carimbo nem histórico", () => {
    const saida = aplicarEtapaPosVenda(null, { potencia_kwp: 5 }, AGORA);
    expect(saida.etapa_pos_venda_em).toBeUndefined();
    expect(saida.historico_etapas).toBeUndefined();
  });
});
