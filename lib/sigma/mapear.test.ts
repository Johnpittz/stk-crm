/**
 * Projeto Sigma × Solzi — testes das regras puras (26/12/2026).
 */
import { describe, expect, it } from "vitest";
import {
  diferencialCliente,
  formatarDocumento,
  formatarTelefoneBR,
  janelaLeituras,
  linhasLeiturasDaApi,
  linhaUsinaDaApi,
  nomesCombinam,
  ordenarPorAtencao,
  prioridadeSituacao,
  statusDeSituacao,
  totalDoMes,
  ultimosDias,
} from "./mapear";
import type { UsinaSolzi } from "./tipos";

describe("statusDeSituacao", () => {
  it("mapeia as situações da Solzi para os status do CRM", () => {
    expect(statusDeSituacao("gerando")).toBe("Monitorando");
    expect(statusDeSituacao("baixo")).toBe("Com falha");
    expect(statusDeSituacao("parada")).toBe("Parado");
    expect(statusDeSituacao("sem_leitura")).toBe("Desconhecido");
    expect(statusDeSituacao("sem_portal")).toBe("Desconhecido");
    expect(statusDeSituacao("sem_avaliacao")).toBe("Desconhecido");
    expect(statusDeSituacao("inconclusiva")).toBe("Desconhecido");
  });

  it("situação desconhecida ou vazia cai em Desconhecido", () => {
    expect(statusDeSituacao("outra_coisa")).toBe("Desconhecido");
    expect(statusDeSituacao(null)).toBe("Desconhecido");
    expect(statusDeSituacao(undefined)).toBe("Desconhecido");
  });
});

describe("linhaUsinaDaApi", () => {
  it("converte a usina da API sem tocar em vínculo/observações", () => {
    const u: UsinaSolzi = {
      id: "abc",
      nome: "Usina X",
      cidade: "Goiânia",
      estado: "GO",
      potencia_kwp: 171.22,
      cliente_id: "cli-solzi",
      inicio_operacao: "2022-09-16",
      situacao: "baixo",
      ultima_leitura: { data: "2026-12-26", energia_kwh: 58.1 },
    };
    const linha = linhaUsinaDaApi(u, "2026-12-26T15:00:00.000Z");
    expect(linha).toEqual({
      solzi_usina_id: "abc",
      solzi_cliente_id: "cli-solzi",
      nome: "Usina X",
      cidade: "Goiânia",
      estado: "GO",
      potencia_kwp: 171.22,
      inicio_operacao: "2022-09-16",
      situacao: "baixo",
      ultima_leitura_data: "2026-12-26",
      ultima_leitura_kwh: 58.1,
      sincronizado_em: "2026-12-26T15:00:00.000Z",
    });
    expect(linha).not.toHaveProperty("cliente_id");
    expect(linha).not.toHaveProperty("observacoes");
  });

  it("aceita ultima_leitura nula", () => {
    const u: UsinaSolzi = {
      id: "abc",
      nome: "Usina X",
      cidade: null,
      estado: null,
      potencia_kwp: null,
      cliente_id: null,
      inicio_operacao: null,
      situacao: null,
      ultima_leitura: null,
    };
    const linha = linhaUsinaDaApi(u, "2026-12-26T15:00:00.000Z");
    expect(linha.ultima_leitura_data).toBeNull();
    expect(linha.ultima_leitura_kwh).toBeNull();
  });
});

describe("totalDoMes e ultimosDias", () => {
  const leituras = [
    { data: "2026-11-30", energia_kwh: 100 },
    { data: "2026-12-01", energia_kwh: 10.5 },
    { data: "2026-12-02", energia_kwh: 20.25 },
    { data: "2026-12-26", energia_kwh: 5 },
  ];

  it("soma só o mês pedido", () => {
    expect(totalDoMes(leituras, "2026-12")).toBe(35.75);
    expect(totalDoMes(leituras, "2026-11")).toBe(100);
    expect(totalDoMes(leituras, "2026-10")).toBe(0);
  });

  it("ordena do mais recente e limita a quantidade", () => {
    const r = ultimosDias(leituras, 2);
    expect(r.map((l) => l.data)).toEqual(["2026-12-26", "2026-12-02"]);
  });
});

describe("janelaLeituras", () => {
  it("cobre hoje e os dias anteriores pedidos", () => {
    const hoje = new Date("2026-12-26T15:00:00.000Z");
    expect(janelaLeituras(hoje, 30)).toEqual({ de: "2026-11-27", ate: "2026-12-26" });
    expect(janelaLeituras(hoje, 1)).toEqual({ de: "2026-12-26", ate: "2026-12-26" });
  });
});

describe("nomesCombinam", () => {
  it("combina quando o nome do cliente aparece no nome da usina", () => {
    expect(nomesCombinam("Galbier - Sede", "Galbier Energia Solar")).toBe(true);
    expect(nomesCombinam("PIRINEUS- MARCELO", "Marcelo Pirineus")).toBe(true);
    expect(nomesCombinam("Usina de DIOCESE DE ANAPOLIS", "Diocese de Anápolis")).toBe(true);
  });

  it("não combina nomes sem relação", () => {
    expect(nomesCombinam("Real Mercearia", "Galbier Energia")).toBe(false);
    expect(nomesCombinam("", "Galbier")).toBe(false);
  });
});

describe("ordenarPorAtencao", () => {
  it("parada vem antes de baixo, que vem antes de gerando", () => {
    const usinas = [
      { nome: "B", situacao: "gerando" },
      { nome: "A", situacao: "parada" },
      { nome: "C", situacao: "baixo" },
      { nome: "D", situacao: "sem_leitura" },
    ];
    expect(ordenarPorAtencao(usinas).map((u) => u.nome)).toEqual(["A", "C", "D", "B"]);
    expect(prioridadeSituacao(null)).toBe(3);
    expect(prioridadeSituacao("desconhecida")).toBe(3);
  });
});

describe("diferencialCliente (homônimos na busca de vínculo)", () => {
  it("formata CPF e CNPJ", () => {
    expect(formatarDocumento("12345678901")).toBe("123.456.789-01");
    expect(formatarDocumento("12345678000195")).toBe("12.345.678/0001-95");
    expect(formatarDocumento(null)).toBeNull();
  });

  it("formata telefone com e sem o 55", () => {
    expect(formatarTelefoneBR("556281598253")).toBe("(62) 8159-8253");
    expect(formatarTelefoneBR("62981598253")).toBe("(62) 98159-8253");
    expect(formatarTelefoneBR(null)).toBeNull();
  });

  it("cadastro vazio se anuncia como vazio, com a data", () => {
    expect(
      diferencialCliente({ created_at: "2026-10-18T18:51:36Z" })
    ).toBe("sem CPF nem telefone no cadastro · desde 18/10/2026");
  });

  it("cadastro com telefone se diferencia pelo número e pela data", () => {
    expect(
      diferencialCliente({
        telefone: "5562981598253",
        created_at: "2026-10-19T20:43:31Z",
      })
    ).toBe("(62) 98159-8253 · desde 19/10/2026");
  });

  it("documento e cidade entram na linha quando existem", () => {
    expect(
      diferencialCliente({
        cnpj_cpf: "12345678901",
        cidade: "Goiânia",
        estado: "GO",
        created_at: "2026-01-05T00:00:00Z",
      })
    ).toBe("123.456.789-01 · Goiânia/GO · desde 05/01/2026");
  });
});

describe("linhasLeiturasDaApi", () => {
  it("descarta dias inválidos e mantém os válidos", () => {
    const linhas = linhasLeiturasDaApi("u1", [
      { data: "2026-12-25", energia_kwh: 530.6 },
      { data: "", energia_kwh: 10 },
    ]);
    expect(linhas).toEqual([
      { solzi_usina_id: "u1", data: "2026-12-25", energia_kwh: 530.6 },
    ]);
  });
});
