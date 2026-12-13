/**
 * FILTROS DOS DISPAROS — módulo compartilhado (13/12/2026): a lógica
 * nasceu na aba Disparos (coberta a fundo em
 * components/features/campanhas/campanhas-filtros.test.ts, que importa
 * via reexport de campanhas-conteudo). Aqui: o que é NOVO do módulo —
 * o uso com linhas PLANAS de bulk_campaigns (Visão Geral e rota) e a
 * lista de sessões flat.
 */
import { describe, it, expect } from "vitest";
import {
  disparoCorrespondeFiltros,
  sessoesDosDisparosFlat,
  FILTROS_DISPAROS_INICIAL,
  type FiltrosDisparos,
} from "./filtros-disparos";

const comFiltro = (parcial: Partial<FiltrosDisparos>): FiltrosDisparos => ({
  ...FILTROS_DISPAROS_INICIAL,
  ...parcial,
});
const AGORA = new Date("2026-12-13T13:00:00.000Z");

describe("disparoCorrespondeFiltros com a linha plana de bulk_campaigns", () => {
  const linha = {
    name: "GD para condomínios (reenvio)",
    tipo: "massa",
    status: "processing",
    instancia: "STK-1",
    created_at: "2026-12-12T13:00:00.000Z",
  };

  it("sem filtro ativo, tudo casa", () => {
    expect(disparoCorrespondeFiltros(linha, "", FILTROS_DISPAROS_INICIAL, AGORA)).toBe(true);
  });

  it("status cru 'processing' casa com o filtro 'running' (vocabulário normalizado)", () => {
    expect(disparoCorrespondeFiltros(linha, "", comFiltro({ status: "running" }), AGORA)).toBe(true);
    expect(disparoCorrespondeFiltros(linha, "", comFiltro({ status: "completed" }), AGORA)).toBe(false);
  });

  it("tipo/sessão/período/busca em AND", () => {
    expect(disparoCorrespondeFiltros(linha, "", comFiltro({ tipo: "massa", sessao: "STK-1", periodo: "7d", busca: "condominios" }), AGORA)).toBe(true);
    expect(disparoCorrespondeFiltros(linha, "", comFiltro({ tipo: "massa", sessao: "STK-2" }), AGORA)).toBe(false);
    expect(disparoCorrespondeFiltros(linha, "", comFiltro({ tipo: "avulso" }), AGORA)).toBe(false);
  });

  it("linha antiga sem tipo conta como avulso (DEFAULT do banco)", () => {
    const antiga = { ...linha, tipo: null };
    expect(disparoCorrespondeFiltros(antiga, "", comFiltro({ tipo: "avulso" }), AGORA)).toBe(true);
  });
});

describe("sessoesDosDisparosFlat", () => {
  it("sessões presentes, conhecidas primeiro e resto em ordem alfabética", () => {
    expect(
      sessoesDosDisparosFlat([
        { instancia: "STK-2" },
        { instancia: "EXTRA" },
        { instancia: "STK-1" },
        { instancia: "STK-2" },
        { instancia: "" },
        { instancia: null },
        {},
      ]),
    ).toEqual(["STK-1", "STK-2", "EXTRA"]);
  });

  it("lista vazia → nenhuma opção", () => {
    expect(sessoesDosDisparosFlat([])).toEqual([]);
  });
});
