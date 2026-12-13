// @vitest-environment jsdom
/**
 * SUCESSO POR HORÁRIO (13/12/2026) — o bloco da Visão Geral: renderiza
 * as linhas da rota com o melhor horário destacado; se a consulta
 * falhar, o bloco SOME (a Visão Geral não quebra por causa dele).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { SucessoPorHorario, querySucessoHorario } from "./sucesso-por-horario";
import { FILTROS_DISPAROS_INICIAL, type FiltrosDisparos } from "@/lib/disparo/filtros-disparos";

// jsdom não tem scrollIntoView (radix Select precisa) nem pointer capture
// — mesmo stub de modal-nova-venda.test.tsx, agora que os controles da
// Parte 2 são Select (Radix).
if (typeof Element !== "undefined") {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
  }
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {};
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => {};
  }
}

const comFiltro = (parcial: Partial<FiltrosDisparos>): FiltrosDisparos => ({
  ...FILTROS_DISPAROS_INICIAL,
  ...parcial,
});

const RESULTADO = {
  linhas: [
    { hora: 10, enviados: 120, falhasEnvio: 8, tentativas: 128, taxaSucesso: 94, lidos: 61, respostas: 9, taxaResposta: 7.5 },
    { hora: 15, enviados: 40, falhasEnvio: 10, tentativas: 50, taxaSucesso: 80, lidos: 10, respostas: 1, taxaResposta: 2.5 },
  ],
  melhorHora: 10,
  totalEnviados: 160,
  totalRespostas: 10,
  baseDesde: "2026-09-03T12:00:00.000Z",
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SucessoPorHorario", () => {
  it("renderiza as horas com os 4 números e destaca o melhor horário", async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => RESULTADO });
    render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("Sucesso por horário")).toBeTruthy());
    expect(screen.getByText("10h")).toBeTruthy();
    expect(screen.getByText("15h")).toBeTruthy();
    expect(screen.getByText(/94% sucesso/)).toBeTruthy();
    expect(screen.getByText(/9 respostas/)).toBeTruthy();
    expect(screen.getByText("★ Melhor horário")).toBeTruthy();
    expect(screen.getByText(/160 contatos enviados/)).toBeTruthy();
  });

  it("consulta falhou → o bloco some (não quebra a Visão Geral)", async () => {
    (fetch as any).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    const { container } = render(<SucessoPorHorario />);
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  it("sem envios na base → mostra o estado vazio amigável", async () => {
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ linhas: [], melhorHora: null, totalEnviados: 0, totalRespostas: 0, baseDesde: null }),
    });
    render(<SucessoPorHorario />);
    await waitFor(() =>
      expect(screen.getByText(/Ainda não há envios registrados/)).toBeTruthy(),
    );
  });
});

describe("SucessoPorHorario — Parte 1: obedece à barra da Visão Geral", () => {
  it("querySucessoHorario: sem filtros ou com o inicial, a URL é a de sempre", () => {
    expect(querySucessoHorario(undefined)).toBe("");
    expect(querySucessoHorario(FILTROS_DISPAROS_INICIAL)).toBe("");
  });

  it("querySucessoHorario: só tipo/sessão/período — status e busca NÃO vão", () => {
    const q = querySucessoHorario(
      comFiltro({ tipo: "massa", sessao: "STK-1", periodo: "7d", status: "failed", busca: "gd" }),
    );
    expect(q).toContain("tipo=massa");
    expect(q).toContain("sessao=STK-1");
    expect(q).toContain("periodo=7d");
    expect(q).not.toContain("status");
    expect(q).not.toContain("busca");
    expect(q).not.toContain("gd");
  });

  it("com filtros, a busca vai para a rota com o recorte", async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => RESULTADO });
    render(<SucessoPorHorario filtros={comFiltro({ tipo: "massa" })} />);
    await waitFor(() => expect(screen.getByText("10h")).toBeTruthy());
    expect((fetch as any).mock.calls[0][0]).toBe("/api/disparo/sucesso-horario?tipo=massa");
  });

  it("ao trocar o filtro, mantém os números e mostra 'Atualizando…' discreto", async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => RESULTADO });
    const { rerender } = render(<SucessoPorHorario filtros={FILTROS_DISPAROS_INICIAL} />);
    await waitFor(() => expect(screen.getByText("10h")).toBeTruthy());
    // A segunda busca fica pendente: o bloco NÃO some nem pisca.
    (fetch as any).mockImplementation(() => new Promise(() => {}));
    rerender(<SucessoPorHorario filtros={comFiltro({ tipo: "massa" })} />);
    await waitFor(() => expect(screen.getByText(/Atualizando…/)).toBeTruthy());
    expect(screen.getByText("10h")).toBeTruthy();
    expect(screen.getByText("★ Melhor horário")).toBeTruthy();
  });
});

// Os controles da Parte 2 são Select (Radix), como nas barras de
// filtro da tela (correção visual das 12:14 — nada de <select>
// nativo): a interação segue o padrão da casa (o mesmo de
// modal-nova-venda.test.tsx): abre o combobox e clica na opção.
function escolherOpcao(gatilho: HTMLElement, nome: string) {
  fireEvent.pointerDown(gatilho, { button: 0 });
  fireEvent.pointerUp(gatilho, { button: 0 });
  fireEvent.click(gatilho);
  fireEvent.click(screen.getByRole("option", { name: nome }));
}
const combobox = (nome: RegExp) => screen.getByRole("combobox", { name: nome });

describe("SucessoPorHorario — Parte 2: ordenar e cortar (só exibição)", () => {
  const DUAS_HORAS = {
    linhas: [
      { hora: 9, enviados: 300, falhasEnvio: 461, tentativas: 761, taxaSucesso: 39, lidos: 50, respostas: 4, taxaResposta: 1.3 },
      { hora: 10, enviados: 157, falhasEnvio: 64, tentativas: 221, taxaSucesso: 71, lidos: 80, respostas: 9, taxaResposta: 5.7 },
    ],
    melhorHora: 10,
    totalEnviados: 457,
    totalRespostas: 13,
    baseDesde: "2026-09-03T12:00:00.000Z",
  };
  const horasNaTela = (container: HTMLElement) =>
    Array.from(container.querySelectorAll("[data-hora]")).map((el) =>
      el.getAttribute("data-hora"),
    );

  it("controles são o Select padrão da tela (combobox), não <select> nativo", async () => {
    // Correção visual das 12:14: os <select> nativos esmaecidos foram
    // trocados pelo Select (Radix) das barras de filtro — este teste
    // trava o padrão novo para o defeito não voltar.
    (fetch as any).mockResolvedValue({ ok: true, json: async () => DUAS_HORAS });
    const { container } = render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("09h")).toBeTruthy());
    expect(container.querySelectorAll("select")).toHaveLength(0);
    expect(screen.getByRole("combobox", { name: /Ordenar por/ })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Sucesso mínimo/ })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Envios mínimos/ })).toBeTruthy();
  });

  it("padrão é a hora do dia; 'Maior sucesso' reordena as linhas", async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => DUAS_HORAS });
    const { container } = render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("09h")).toBeTruthy());
    expect(horasNaTela(container)).toEqual(["9", "10"]);
    escolherOpcao(combobox(/Ordenar por/), "Maior sucesso");
    expect(horasNaTela(container)).toEqual(["10", "9"]);
    escolherOpcao(combobox(/Ordenar por/), "Mais enviados");
    expect(horasNaTela(container)).toEqual(["9", "10"]);
    escolherOpcao(combobox(/Ordenar por/), "Mais respostas");
    expect(horasNaTela(container)).toEqual(["10", "9"]);
  });

  it("corte de sucesso ≥50% esconde a hora fraca e NÃO move a estrela", async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => DUAS_HORAS });
    const { container } = render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("09h")).toBeTruthy());
    escolherOpcao(combobox(/Sucesso mínimo/), "≥ 50%");
    expect(horasNaTela(container)).toEqual(["10"]);
    expect(screen.getByText(/1 hora escondida pelo corte/)).toBeTruthy();
    // a estrela continua na 10h (a hora do critério da lib)
    expect(screen.getByText("★ Melhor horário")).toBeTruthy();
  });

  it("corte que esconde a hora da estrela NÃO passa a estrela para outra", async () => {
    const estrelaFraca = {
      ...DUAS_HORAS,
      linhas: [
        { hora: 9, enviados: 20, falhasEnvio: 20, tentativas: 40, taxaSucesso: 50, lidos: 5, respostas: 8, taxaResposta: 40 },
        { hora: 10, enviados: 200, falhasEnvio: 22, tentativas: 222, taxaSucesso: 90, lidos: 90, respostas: 2, taxaResposta: 1 },
      ],
      melhorHora: 9,
    };
    (fetch as any).mockResolvedValue({ ok: true, json: async () => estrelaFraca });
    const { container } = render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("★ Melhor horário")).toBeTruthy());
    escolherOpcao(combobox(/Envios mínimos/), "≥ 50");
    expect(horasNaTela(container)).toEqual(["10"]);
    // a 9h (a estrela) foi escondida pelo corte; a 10h NÃO ganha estrela
    expect(screen.queryByText("★ Melhor horário")).toBeNull();
  });

  it("corte impossível → estado vazio amigável do bloco", async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => DUAS_HORAS });
    render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("09h")).toBeTruthy());
    escolherOpcao(combobox(/Sucesso mínimo/), "≥ 70%");
    escolherOpcao(combobox(/Envios mínimos/), "≥ 50");
    // 10h tem 71% e 157 envios (passa); afrouxar: sucesso 70 mantém 10h.
    // Para esvaziar tudo, sucesso ≥70 + envios ≥50 ainda deixa a 10h —
    // então o vazio vem de sucesso 70 com a base de 1 hora só:
    cleanup();
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({
        linhas: [DUAS_HORAS.linhas[0]],
        melhorHora: 9,
        totalEnviados: 300,
        totalRespostas: 4,
        baseDesde: null,
      }),
    });
    render(<SucessoPorHorario />);
    await waitFor(() => expect(screen.getByText("09h")).toBeTruthy());
    escolherOpcao(combobox(/Sucesso mínimo/), "≥ 70%");
    expect(screen.getByText(/Nenhuma hora passa no corte/)).toBeTruthy();
  });
});
