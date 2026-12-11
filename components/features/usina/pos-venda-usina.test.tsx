// @vitest-environment jsdom
/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 5: trilho de etapas
 * pós-venda (exibição). Sem etapa definida, não renderiza nada; com
 * etapa, marca concluídas/atual/pendentes e mostra a data da mudança.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { PosVendaUsina } from "./pos-venda-usina";

afterEach(() => cleanup());

describe("PosVendaUsina", () => {
  it("sem etapa definida não renderiza o trilho", () => {
    const { container } = render(<PosVendaUsina etapaAtual={null} />);
    expect(container.firstChild).toBeNull();
    const { container: c2 } = render(<PosVendaUsina etapaAtual="etapa inventada" />);
    expect(c2.firstChild).toBeNull();
  });

  it("mostra as 5 etapas com estados e a data da mudança", () => {
    render(<PosVendaUsina etapaAtual="Aguardando instalação" etapaDesde="2026-12-11" />);
    for (const etapa of [
      "Vendido",
      "Homologação",
      "Aguardando instalação",
      "Instalação agendada",
      "Instalada/Ligada",
    ]) {
      // a etapa atual também aparece no cabeçalho ("Etapa atual: …")
      expect(screen.getAllByText(etapa).length).toBeGreaterThan(0);
    }
    const estado = (etapa: string) =>
      document.querySelector(`[data-etapa="${etapa}"]`)?.getAttribute("data-estado");
    expect(estado("Vendido")).toBe("feita");
    expect(estado("Homologação")).toBe("feita");
    expect(estado("Aguardando instalação")).toBe("atual");
    expect(estado("Instalação agendada")).toBe("pendente");
    expect(estado("Instalada/Ligada")).toBe("pendente");
    expect(screen.getByText(/desde 11\/12\/2026/)).toBeTruthy();
  });

  it("na última etapa, todas as anteriores estão concluídas", () => {
    render(<PosVendaUsina etapaAtual="Instalada/Ligada" etapaDesde={null} />);
    expect(
      document.querySelector(`[data-etapa="Instalada/Ligada"]`)?.getAttribute("data-estado")
    ).toBe("atual");
    expect(
      document.querySelector(`[data-etapa="Vendido"]`)?.getAttribute("data-estado")
    ).toBe("feita");
  });
});
