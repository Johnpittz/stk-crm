/**
 * GFAT — Gestão de Fatura (13/12/2026): cálculos (diferença, retroativo,
 * totais por grupo, economia projetada da base) e normalização/validação.
 * O GFAT é independente: nenhum acoplamento com outro módulo aqui.
 */
import { describe, it, expect } from "vitest";
import { GRUPOS_GFAT, SEGMENTOS_GFAT } from "./catalogo";
import {
  custoMedioFaturasBase,
  diferencaAjuste,
  economiaProjetada,
  totalCorrecaoJuros,
  totalRecuperar,
  totalRetroativo,
  totaisPorGrupo,
} from "./calculos";
import {
  analiseDeDados,
  dadosDeAnalise,
  ehAnaliseGfat,
  normalizarGfat,
  validarGfat,
} from "./validar";
import type { AjusteGfat } from "./tipos";

const AJUSTES: AjusteGfat[] = [
  // exemplos no formato da tabela da base: tarifa incorreta (Grupo 3)
  { grupo: 3, descricao: "Energia ativa ponta", valor_cobrado: 1200, valor_correto: 950 },
  // demanda contratada (Grupo 2)
  { grupo: 2, descricao: "Demanda contratada", valor_cobrado: 4000, valor_correto: 3600, correcao_juros: 40 },
  // CNAE divergente (Grupo 3), com correção IPCA-E
  { grupo: 3, descricao: "Enquadramento tarifário incorreto (CNAE divergente)", valor_cobrado: 12540, valor_correto: 9880, correcao_juros: 120 },
  // sem grupo: classificação manual
  { grupo: null, descricao: "Item a classificar", valor_cobrado: 300, valor_correto: 100 },
];

describe("catálogo GFAT", () => {
  it("tem os 7 grupos da base, na ordem", () => {
    expect(GRUPOS_GFAT.map((g) => g.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(GRUPOS_GFAT[1].impacto).toBe("5% a 10%"); // demanda
    expect(GRUPOS_GFAT[5].impacto).toBe("—"); // financeiro: sem % próprio
  });

  it("tem os 8 segmentos da base com rótulos pt-BR", () => {
    expect(SEGMENTOS_GFAT.map((s) => s.id)).toEqual([
      "industrial", "comercial", "condominio", "rural",
      "poder_publico", "residencial", "filantropico", "data_center",
    ]);
    expect(SEGMENTOS_GFAT.find((s) => s.id === "data_center")?.economiaTipica).toBe("8% a 12%");
    // a base não informa economia típica do filantrópico — não inventamos
    expect(SEGMENTOS_GFAT.find((s) => s.id === "filantropico")?.economiaTipica).toBeNull();
  });
});

describe("cálculos GFAT", () => {
  it("diferença do ajuste = cobrado − correto (positiva = a recuperar)", () => {
    expect(diferencaAjuste(AJUSTES[0])).toBe(250);
    expect(diferencaAjuste({ grupo: 1, descricao: "x", valor_cobrado: 100, valor_correto: 130 })).toBe(-30);
  });

  it("total retroativo soma as diferenças; recuperar soma a correção/juros", () => {
    expect(totalRetroativo(AJUSTES)).toBe(250 + 400 + 2660 + 200);
    expect(totalCorrecaoJuros(AJUSTES)).toBe(160);
    expect(totalRecuperar(AJUSTES)).toBe(3510 + 160);
  });

  it("totais por grupo: 7 grupos na ordem + não classificados ao final", () => {
    const totais = totaisPorGrupo(AJUSTES);
    expect(totais).toHaveLength(8);
    expect(totais.find((t) => t.grupo === 3)).toMatchObject({ quantidade: 2, diferenca: 2910, correcaoJuros: 120 });
    expect(totais.find((t) => t.grupo === 2)).toMatchObject({ quantidade: 1, diferenca: 400 });
    expect(totais[7]).toMatchObject({ grupo: null, quantidade: 1, diferenca: 200 });
  });

  it("sem ajuste não classificado, totais têm só os 7 grupos", () => {
    expect(totaisPorGrupo([AJUSTES[0]])).toHaveLength(7);
    expect(totaisPorGrupo([])).toHaveLength(7);
  });

  it("economia projetada: mensal = atual − corrigido, anual = mensal × 12 (fórmula da base)", () => {
    const eco = economiaProjetada({ custo_atual_medio: 10000, custo_corrigido: 9000 });
    expect(eco.mensal).toBe(1000);
    expect(eco.anual).toBe(12000);
    expect(eco.percentual).toBe(10);
  });

  it("economia projetada com custo atual 0 não divide por zero", () => {
    expect(economiaProjetada({ custo_atual_medio: 0, custo_corrigido: 0 }).percentual).toBe(0);
  });

  it("custo médio das faturas base ignora valores vazios/zerados", () => {
    expect(custoMedioFaturasBase([1000, 2000, null, 0, ""])).toBe(1500);
    expect(custoMedioFaturasBase([null, 0])).toBeNull();
    expect(custoMedioFaturasBase([])).toBeNull();
  });
});

describe("normalizar/validar GFAT", () => {
  const brutoValido = {
    titulo: "GFAT — Cliente X (2025)",
    segmento: "rural",
    distribuidora: "Equatorial GO",
    uc: "123456",
    competencias: "2026-09, 2026-10",
    custo_atual_medio: "R$ 5.000,00",
    custo_corrigido: "4.500,00",
    ajustes: [
      { grupo: "3", descricao: "ICMS sobre TUSD", valor_cobrado: "850", valor_correto: "780" },
      { grupo: "nc", descricao: "A classificar", valor_cobrado: 100, valor_correto: 0 },
    ],
    protocolo: { numero: "2026/001", status: "Protocolado", aberto_em: "2026-12-01" },
  };

  it("normaliza números brasileiros, competências e grupo 'nc' → null", () => {
    const analise = normalizarGfat(brutoValido);
    expect(analise.custo_atual_medio).toBe(5000);
    expect(analise.custo_corrigido).toBe(4500);
    expect(analise.competencias).toEqual(["2026-09", "2026-10"]);
    expect(analise.ajustes[0].grupo).toBe(3);
    expect(analise.ajustes[1].grupo).toBeNull();
    expect(analise.protocolo.status).toBe("Protocolado");
    expect(validarGfat(brutoValido)).toEqual([]);
  });

  it("exige título e segmento válido", () => {
    const erros = validarGfat({ ...brutoValido, titulo: "", segmento: "foo" });
    expect(erros.some((e) => /Título/.test(e))).toBe(true);
    expect(erros.some((e) => /Segmento inválido/.test(e))).toBe(true);
  });

  it("ajuste exige descrição e grupo válido; valores não podem ser negativos", () => {
    const erros = validarGfat({
      ...brutoValido,
      ajustes: [{ grupo: 9, descricao: "", valor_cobrado: -5, valor_correto: 10 }],
    });
    expect(erros.some((e) => /grupo inválido/i.test(e))).toBe(true);
    expect(erros.some((e) => /descrição é obrigatória/i.test(e))).toBe(true);
    expect(erros.some((e) => /valor cobrado não pode ser negativo/i.test(e))).toBe(true);
  });

  it("custo corrigido maior que o atual é erro (projeção negativa disfarçada)", () => {
    const erros = validarGfat({ ...brutoValido, custo_corrigido: "9.000,00" });
    expect(erros.some((e) => /Custo corrigido não pode ser maior/.test(e))).toBe(true);
  });

  it("status de protocolo fora da lista é erro", () => {
    const erros = validarGfat({ ...brutoValido, protocolo: { status: "Em análise" } });
    expect(erros.some((e) => /Status do protocolo inválido/.test(e))).toBe(true);
  });

  it("serializa com formato 'gfat' e lê de volta (round-trip)", () => {
    const analise = normalizarGfat(brutoValido);
    const dados = dadosDeAnalise(analise);
    expect(dados.formato).toBe("gfat");
    expect(ehAnaliseGfat(dados)).toBe(true);
    expect(ehAnaliseGfat({ competencia: "2026-10", valor: 100 })).toBe(false);
    expect(analiseDeDados(dados)).toEqual(analise);
  });

  it("ignora campos desconhecidos do registro (parser tolerante)", () => {
    const analise = normalizarGfat({
      ...brutoValido,
      campo_futuro: "qualquer",
      ajustes: [
        {
          grupo: "3",
          descricao: "ICMS sobre TUSD",
          valor_cobrado: "850",
          valor_correto: "780",
          campo_desconhecido: 123,
        },
      ],
    });
    expect(analise.ajustes).toHaveLength(1);
    expect(analise.ajustes[0].descricao).toBe("ICMS sobre TUSD");
    expect("campo_desconhecido" in analise.ajustes[0]).toBe(false);
    expect("campo_futuro" in analise).toBe(false);
  });
});
