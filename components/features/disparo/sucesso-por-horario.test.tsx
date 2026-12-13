// @vitest-environment jsdom
/**
 * SUCESSO POR HORÁRIO (13/12/2026) — o bloco da Visão Geral: renderiza
 * as linhas da rota com o melhor horário destacado; se a consulta
 * falhar, o bloco SOME (a Visão Geral não quebra por causa dele).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { SucessoPorHorario } from "./sucesso-por-horario";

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
