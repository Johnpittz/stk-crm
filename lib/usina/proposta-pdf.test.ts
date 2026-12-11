/**
 * 25/11/2026 — Fase1: proposta em PDF (estilo Reonic: cabeçalho, dados do
 * cliente, dimensionamento, componentes, validade60 dias).
 * Teste de fumaça: gera o documento e confere que tem conteúdo real.
 */
import { describe, it, expect } from "vitest";
import {
  gerarPropostaPdf,
  montarLinhasInvestimento,
  montarLinhasFinanciamento,
} from "./proposta-pdf";
import type { EstudoUsina } from "./estudo";

const ESTUDO: EstudoUsina = {
  geradoEm: "2026-11-25T10:00:00.000Z",
  consumoMensalKwh: 1000,
  tarifaRpkwh: 0.95,
  metaPct: 100,
  modulo: { marca: "Honor Solar", modelo: "HB-M16R/132H-550", wp: 550 },
  inversor: { marca: "Solplanet", modelo: "ASW9100-S", kw: 9.1 },
  precoKitR: 40000,
  resultado: {
    kwpNecessario: 8,
    kwpInstalado: 8.25,
    numPaineis: 15,
    geracaoMensalKwh: 1031.25,
    cobrePct: 103.125,
    economiaMensalR: 979.6875,
    economiaAnualR: 11756.25,
    paybackAnos: 3.4024,
    co2EvitadoTons: 2.475,
    areaM2: 31.5,
  },
};

describe("gerarPropostaPdf", () => {
  it("gera um PDF com tamanho real (conteúdo de verdade)", () => {
    const doc = gerarPropostaPdf({
      clienteNome: "Maria Silva",
      clienteCidade: "São Paulo/SP",
      estudo: ESTUDO,
    });
    const buffer = doc.output("arraybuffer");
    expect(buffer.byteLength).toBeGreaterThan(2000);
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });

  it("aceita estudo sem preço do kit (payback null) sem quebrar", () => {
    const semPreco: EstudoUsina = { ...ESTUDO, precoKitR: null };
    const doc = gerarPropostaPdf({ clienteNome: "João", estudo: semPreco });
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it("gera com financiamento e vendedor sem quebrar (bloco 3)", () => {
    const completo: EstudoUsina = {
      ...ESTUDO,
      precoBaseR: 33825,
      precoSugeridoR: 33825,
      precoOrigem: "sugerido",
      extrasR: 2000,
      precoKitR: 35825,
      financiamento: {
        valorFinanciadoR: 35825,
        taxaMesPct: 1.49,
        prazoMeses: 60,
        carenciaMeses: 2,
        parcelaR: 848.37,
      },
      vendedorNome: "Vendedor Teste",
      vendedorContato: "(62) 99999-0000",
    };
    const doc = gerarPropostaPdf({ clienteNome: "Maria Silva", estudo: completo });
    expect(doc.output("arraybuffer").byteLength).toBeGreaterThan(2000);
  });
});

describe("montarLinhasInvestimento — bloco 1/3", () => {
  it("com preço sugerido + extras mostra o breakdown e o total", () => {
    const linhas = montarLinhasInvestimento({
      ...ESTUDO,
      precoBaseR: 33825,
      precoSugeridoR: 33825,
      precoOrigem: "sugerido",
      extrasR: 2000,
      precoKitR: 35825,
    });
    expect(linhas.map((l) => l.rotulo)).toEqual([
      "Valor do pacote (tabela STK)",
      "Extras (instalação/estrutura/homologação)",
      "Valor total",
    ]);
    expect(linhas[2].valor).toContain("35.825");
  });

  it("preço manual é identificado como informado pelo vendedor", () => {
    const linhas = montarLinhasInvestimento({
      ...ESTUDO,
      precoBaseR: 30000,
      precoOrigem: "manual",
      extrasR: 1000,
      precoKitR: 31000,
    });
    expect(linhas[0].rotulo).toMatch(/informado pelo vendedor/);
  });

  it("estudo antigo (só precoKitR) mostra a linha única de sempre", () => {
    const linhas = montarLinhasInvestimento(ESTUDO);
    expect(linhas).toEqual([{ rotulo: "Valor do pacote", valor: linhas[0].valor }]);
    expect(linhas[0].valor).toContain("40.000");
  });

  it("sem preço nenhum devolve vazio (PDF cai no 'a confirmar')", () => {
    expect(montarLinhasInvestimento({ ...ESTUDO, precoKitR: null })).toEqual([]);
  });
});

describe("montarLinhasFinanciamento — bloco 2/3", () => {
  it("sem simulação devolve vazio", () => {
    expect(montarLinhasFinanciamento(ESTUDO)).toEqual([]);
    expect(montarLinhasFinanciamento({ ...ESTUDO, financiamento: null })).toEqual([]);
  });

  it("com simulação mostra parcelas, taxa, carência e total", () => {
    const linhas = montarLinhasFinanciamento({
      ...ESTUDO,
      financiamento: {
        valorFinanciadoR: 40000,
        taxaMesPct: 1.49,
        prazoMeses: 60,
        carenciaMeses: 2,
        parcelaR: 948.1,
      },
    });
    const rotulos = linhas.map((l) => l.rotulo);
    expect(rotulos).toEqual([
      "Valor financiado",
      "Parcelas",
      "Carência",
      "Total no financiamento",
    ]);
    expect(linhas[1].valor).toContain("60×");
    expect(linhas[1].valor).toContain("1,49%/mês");
    expect(linhas[2].valor).toContain("mês 3");
  });

  it("sem carência a linha de carência some", () => {
    const linhas = montarLinhasFinanciamento({
      ...ESTUDO,
      financiamento: {
        valorFinanciadoR: 40000,
        taxaMesPct: 1.49,
        prazoMeses: 60,
        carenciaMeses: 0,
        parcelaR: 948.1,
      },
    });
    expect(linhas.map((l) => l.rotulo)).not.toContain("Carência");
  });
});
