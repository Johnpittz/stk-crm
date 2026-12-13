/**
 * painel-atendimento — funções puras da coluna de contexto do painel
 * lateral (Atendimento automático, Fase 2): disparos recebidos a
 * partir do próprio fio, etapa atual do funil e linhas do cliente.
 */
import { describe, it, expect } from "vitest";
import {
  agruparDisparosRecebidos,
  etapaFunilAtual,
  rotulosLinhasCliente,
} from "./painel-atendimento";

describe("agruparDisparosRecebidos", () => {
  const campanhas = { "camp-1": "GD – 30%", "camp-2": "GD Restaurantes" };

  it("agrupa os passos por campanha, com nome, contagem e data do passo mais recente", () => {
    const disparos = agruparDisparosRecebidos(
      [
        { origem: "disparo", campaign_id: "camp-1", created_at: "2026-12-10T10:00:00Z" },
        { origem: "webhook", campaign_id: null, created_at: "2026-12-10T10:05:00Z" },
        { origem: "disparo", campaign_id: "camp-1", created_at: "2026-12-10T10:01:00Z" },
        { origem: "disparo", campaign_id: "camp-2", created_at: "2026-12-12T09:00:00Z" },
        { origem: "disparo", campaign_id: "camp-1", created_at: "2026-12-10T10:02:00Z" },
      ],
      campanhas
    );
    expect(disparos).toEqual([
      { campaign_id: "camp-2", nome: "GD Restaurantes", data: "2026-12-12T09:00:00Z", passos: 1 },
      { campaign_id: "camp-1", nome: "GD – 30%", data: "2026-12-10T10:02:00Z", passos: 3 },
    ]);
  });

  it("mensagem de disparo sem campanha (ou sem nome resolvido) vira 'Disparo em massa'", () => {
    const disparos = agruparDisparosRecebidos(
      [
        { origem: "disparo", campaign_id: null, created_at: "2026-12-10T10:00:00Z" },
        { origem: "disparo", campaign_id: "camp-x", created_at: "2026-12-11T10:00:00Z" },
      ],
      campanhas
    );
    expect(disparos.map((d) => d.nome)).toEqual([
      "Disparo em massa",
      "Disparo em massa",
    ]);
    expect(disparos[0].campaign_id).toBe("camp-x");
    expect(disparos[1].campaign_id).toBeNull();
  });

  it("fio sem disparo devolve lista vazia", () => {
    expect(
      agruparDisparosRecebidos(
        [{ origem: "webhook", campaign_id: null, created_at: "2026-12-10T10:00:00Z" }],
        campanhas
      )
    ).toEqual([]);
    expect(agruparDisparosRecebidos([], campanhas)).toEqual([]);
  });
});

describe("etapaFunilAtual", () => {
  it("é a etapa da oportunidade mais recente, sem confiar na ordem da lista", () => {
    expect(
      etapaFunilAtual([
        { etapa: "novo", created_at: "2026-12-01T10:00:00Z" },
        { etapa: "proposta_feita", created_at: "2026-12-10T10:00:00Z" },
        { etapa: "em_contato", created_at: "2026-12-05T10:00:00Z" },
      ])
    ).toBe("proposta_feita");
  });

  it("sem oportunidade (ou sem etapa) devolve null", () => {
    expect(etapaFunilAtual([])).toBeNull();
    expect(etapaFunilAtual([{ etapa: null, created_at: "2026-12-10" }])).toBeNull();
  });
});

describe("rotulosLinhasCliente", () => {
  it("GD entra pelo rastro AXS e as linhas da pasta só com registro", () => {
    expect(
      rotulosLinhasCliente({
        temGd: true,
        registrosPorLinha: {
          usina: [{ id: "l1" }],
          sigma: [{ id: "l2" }],
          bess: [],
          eletroposto: undefined,
        },
      })
    ).toEqual(["GD", "Sigma Solar", "Usina Própria"]);
  });

  it("sem GD e sem registros, nenhum rótulo", () => {
    expect(
      rotulosLinhasCliente({ temGd: false, registrosPorLinha: {} })
    ).toEqual([]);
  });
});
