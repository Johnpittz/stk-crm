/**
 * Leitura própria do GFAT (13/12/2026): prompt e parser da fatura.
 * Parser tolerante a texto em volta do JSON, números com ponto decimal
 * (formato pedido no prompt) e brasileiros, null no que não veio.
 */
import { describe, it, expect } from "vitest";
import {
  FATURA_GFAT_VAZIA,
  faturaGfatVazia,
  montarPromptGfat,
  paraGrupoGfat,
  parseRespostaGfat,
} from "./fatura";

describe("montarPromptGfat", () => {
  it("pede JSON puro com os campos da base GFAT, sem inventar", () => {
    const prompt = montarPromptGfat();
    expect(prompt).toContain("sem inventar");
    for (const campo of [
      "classe_subclasse",
      "demanda_contratada_kw",
      "fator_potencia",
      "valor_iluminacao_publica",
      "itens_servicos",
      "valor_fio_b",
    ]) {
      expect(prompt).toContain(campo);
    }
    // UC só rotulada: nunca o número do medidor (teste real
    // Equatorial 2026-12-13 preencheu a UC com o medidor)
    expect(prompt).toContain("NUNCA o número do medidor");
    expect(prompt).toContain("uc = null");
  });
});

describe("parseRespostaGfat", () => {
  it("lê o JSON completo e normaliza grupo/modalidade/competência", () => {
    const f = parseRespostaGfat(
      JSON.stringify({
        distribuidora: "Equatorial GO",
        uc: "123456",
        titular: "Fazenda Boa Vista",
        competencia: "10/2026",
        classe_subclasse: "B2 — Rural",
        grupo: "B",
        modalidade: "Convencional",
        dias_periodo: 30,
        consumo_total_kwh: 3200,
        valor_reativo_cobrado: 45.9,
        valor_iluminacao_publica: 38.5,
        itens_servicos: [{ descricao: "Serviços diversos", valor: 25 }],
        valor_total: 2900.75,
      })
    );
    expect(f.distribuidora).toBe("Equatorial GO");
    expect(f.competencia).toBe("2026-10");
    expect(f.classe_subclasse).toBe("B2 — Rural");
    expect(f.grupo).toBe("B");
    expect(f.modalidade).toBe("convencional");
    expect(f.valor_reativo_cobrado).toBe(45.9);
    expect(f.itens_servicos).toEqual([{ descricao: "Serviços diversos", valor: 25 }]);
    expect(f.valor_total).toBe(2900.75);
    expect(faturaGfatVazia(f)).toBe(false);
  });

  it("deriva o grupo da classe quando o campo grupo não vem", () => {
    const f = parseRespostaGfat(
      JSON.stringify({ distribuidora: "X", classe_subclasse: "A4 — Industrial", valor_total: 100 })
    );
    expect(f.grupo).toBe("A");
  });

  it("tolera texto em volta do JSON e markdown", () => {
    const f = parseRespostaGfat('Claro! ```json\n{"uc":"999","valor_total":10}\n```');
    expect(f.uc).toBe("999");
    expect(f.valor_total).toBe(10);
  });

  it("campo ausente ou 'null' vira null — nada é inventado", () => {
    const f = parseRespostaGfat('{"distribuidora":"X"}');
    expect(f.uc).toBeNull();
    expect(f.demanda_contratada_kw).toBeNull();
    expect(f.itens_servicos).toEqual([]);
  });

  it("resposta sem JSON devolve a fatura vazia", () => {
    expect(parseRespostaGfat("não consegui ler")).toEqual(FATURA_GFAT_VAZIA);
    expect(faturaGfatVazia(parseRespostaGfat(""))).toBe(true);
  });

  it("itens de serviço sem descrição ou sem valor são descartados", () => {
    const f = parseRespostaGfat(
      JSON.stringify({
        valor_total: 100,
        itens_servicos: [
          { descricao: "", valor: 10 },
          { descricao: "Religação", valor: null },
          { descricao: "Taxa de visita", valor: 30 },
        ],
      })
    );
    expect(f.itens_servicos).toEqual([{ descricao: "Taxa de visita", valor: 30 }]);
  });
});

describe("paraGrupoGfat", () => {
  it("extrai a letra de formatos reais de conta", () => {
    expect(paraGrupoGfat("A4")).toBe("A");
    expect(paraGrupoGfat("Grupo B3")).toBe("B");
    expect(paraGrupoGfat("B2 — Rural")).toBe("B");
    expect(paraGrupoGfat("")).toBeNull();
    expect(paraGrupoGfat(null)).toBeNull();
  });
});
