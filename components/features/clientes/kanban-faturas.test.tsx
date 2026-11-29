// @vitest-environment jsdom
/**
 * Kanban de Faturas (2 colunas sobre a mesma linha de cliente_pasta_linhas):
 * carregamento → separação recebida/analisada → formatação → reanalisar →
 * modal com o resumo da IA. Vazio, erro e recarga por `chave`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";

const chamadas = vi.hoisted(() => ({ from: [] as string[], quebrar: false }));

vi.mock("@/lib/supabase/client", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    createClient: () => {
      if (chamadas.quebrar) throw new Error("offline");
      return {
        from: (t: string) => {
          chamadas.from.push(t);
          return cenario.builder(t);
        },
      };
    },
  };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { KanbanFaturas } from "./kanban-faturas";

afterEach(() => {
  cleanup();
  chamadas.from = [];
  chamadas.quebrar = false;
});

function semear() {
  cenario.limpar();
  cenario.tabelas.cliente_pasta_linhas = [
    {
      id: "r1",
      cliente_id: "c1",
      linha: "gestao_fatura",
      created_at: "2026-11-01",
      dados: {
        competencia: "2026-11",
        valor: 1234.56,
        consumo_kwh: 342,
        situacao: "Pendente",
        fluxo: "recebida",
      },
    },
    {
      id: "r2",
      cliente_id: "c1",
      linha: "gestao_fatura",
      created_at: "2026-10-01",
      dados: {
        competencia: "2026-10",
        valor: 990,
        consumo_kwh: null,
        situacao: "Conferida",
        fluxo: "analise-concluida",
        arquivo: "c1/176-conta.pdf",
        resumo_analise: {
          concessionaria: "Copasa",
          uc: "2.709.771.018-81",
          titular: null,
          valor: "850,00",
        },
      },
    },
  ];
}

function coluna(rotulo: string): HTMLElement {
  const p = screen.getByText(new RegExp(rotulo));
  return p.parentElement as HTMLElement;
}

async function comCartoes() {
  await waitFor(() => expect(screen.queryByText(/carregando/i)).toBeNull());
}

describe("KanbanFaturas — carga e colunas", () => {
  it("clienteId nulo: as duas colunas vazias, sem carregando", async () => {
    render(<KanbanFaturas clienteId={null} />);
    await comCartoes();
    expect(screen.getByText(/Nenhuma conta aguardando análise/i)).toBeTruthy();
    expect(screen.getByText(/Nenhuma conta analisada ainda/i)).toBeTruthy();
    expect(chamadas.from).toHaveLength(0);
  });

  it("mostra 'carregando...' nas duas colunas enquanto busca", async () => {
    render(<KanbanFaturas clienteId="c1" />);
    expect(screen.getAllByText(/carregando/i)).toHaveLength(2);
    await comCartoes();
    expect(chamadas.from).toEqual(["cliente_pasta_linhas"]);
    expect(screen.queryByText(/carregando/i)).toBeNull();
  });

  it("separa recebida/analisada e formata competência, valor, consumo e situação", async () => {
    semear();
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();

    const recebida = coluna("Fatura Recebida");
    const analisada = coluna("Fatura Analisada");

    const cardRecebido = within(recebida).getByRole("button");
    expect(cardRecebido.textContent).toContain("Nov/2026");
    expect(cardRecebido.textContent).toContain("R$ 1.234,56");
    expect(cardRecebido.textContent).toContain("· 342 kWh");
    expect(cardRecebido.textContent).toContain("Pendente");
    expect(within(recebida).queryByText(/Nenhuma conta aguardando/i)).toBeNull();

    const cardAnalisado = within(analisada).getByRole("button");
    expect(cardAnalisado.textContent).toContain("Out/2026");
    expect(cardAnalisado.textContent).toContain("R$ 990,00");
    expect(cardAnalisado.textContent).toContain("Conferida");
    expect(cardAnalisado.textContent).not.toContain("kWh");
    expect(within(analisada).queryByText(/Nenhuma conta analisada/i)).toBeNull();
  });

  it("sem linhas: as duas colunas mostram o estado vazio", async () => {
    semear();
    cenario.tabelas.cliente_pasta_linhas = [];
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    expect(screen.getByText(/Nenhuma conta aguardando análise/i)).toBeTruthy();
    expect(screen.getByText(/Nenhuma conta analisada ainda/i)).toBeTruthy();
  });

  it("erro na busca não derruba o kanban: cai no estado vazio", async () => {
    chamadas.quebrar = true;
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    expect(screen.getByText(/Nenhuma conta aguardando análise/i)).toBeTruthy();
    expect(screen.getByText(/Nenhuma conta analisada ainda/i)).toBeTruthy();
  });

  it("mudar a prop chave recarrega as linhas", async () => {
    semear();
    const { rerender } = render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    expect(chamadas.from).toHaveLength(1);
    rerender(<KanbanFaturas clienteId="c1" chave={2} />);
    await waitFor(() => expect(chamadas.from).toHaveLength(2));
  });
});

describe("KanbanFaturas — reanalisar e modal do resumo", () => {
  it("clicar em uma conta RECEBIDA chama onAnalisar com id e arquivo", async () => {
    semear();
    const onAnalisar = vi.fn();
    render(<KanbanFaturas clienteId="c1" onAnalisar={onAnalisar} />);
    await comCartoes();

    const card = within(coluna("Fatura Recebida")).getByRole("button");
    expect(card.textContent).toContain("reanalisar →");
    fireEvent.click(card);
    expect(onAnalisar).toHaveBeenCalledTimes(1);
    // a linha r1 não tem arquivo guardado → precisa de novo upload
    expect(onAnalisar).toHaveBeenCalledWith({ id: "r1", arquivo: null });
  });

  it("sem onAnalisar a conta recebida não oferece reanalisar", async () => {
    semear();
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    expect(
      within(coluna("Fatura Recebida")).queryByText(/reanalisar/i)
    ).toBeNull();
  });

  it("conta recebida COM arquivo guardado leva o caminho no callback", async () => {
    semear();
    const linha = cenario.tabelas.cliente_pasta_linhas as any[];
    linha[0].dados.arquivo = "c1/176-conta.pdf";
    const onAnalisar = vi.fn();
    render(<KanbanFaturas clienteId="c1" onAnalisar={onAnalisar} />);
    await comCartoes();
    fireEvent.click(within(coluna("Fatura Recebida")).getByRole("button"));
    expect(onAnalisar).toHaveBeenCalledWith({ id: "r1", arquivo: "c1/176-conta.pdf" });
  });

  it("clicar na conta ANALISADA abre o resumo da IA (vazio vira '—')", async () => {
    semear();
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    fireEvent.click(within(coluna("Fatura Analisada")).getByRole("button"));

    expect(screen.getByText(/Fatura analisada — Out\/2026/)).toBeTruthy();
    expect(screen.getByText("Copasa")).toBeTruthy();
    expect(screen.getByText("2.709.771.018-81")).toBeTruthy();
    expect(screen.getByText("850,00")).toBeTruthy();
    // titular não foi lido → traço
    expect(screen.getByText("Titular").parentElement!.textContent).toContain("—");
    // o card da coluna continua lá
    expect(within(coluna("Fatura Analisada")).getByRole("button")).toBeTruthy();
  });

  it("'Analisar novamente' fecha o modal e reanalisar com id/arquivo do card", async () => {
    semear();
    const onAnalisar = vi.fn();
    render(<KanbanFaturas clienteId="c1" onAnalisar={onAnalisar} />);
    await comCartoes();
    fireEvent.click(within(coluna("Fatura Analisada")).getByRole("button"));
    fireEvent.click(screen.getByRole("button", { name: /Analisar novamente/i }));

    expect(onAnalisar).toHaveBeenCalledWith({ id: "r2", arquivo: "c1/176-conta.pdf" });
    expect(screen.queryByText(/Fatura analisada —/)).toBeNull();
  });

  it("sem onAnalisar o modal não oferece 'Analisar novamente'", async () => {
    semear();
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    fireEvent.click(within(coluna("Fatura Analisada")).getByRole("button"));
    expect(screen.getByText(/Fatura analisada —/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Analisar novamente/i })
    ).toBeNull();
  });

  it("fecha pelo X (aria-label Fechar)", async () => {
    semear();
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    fireEvent.click(within(coluna("Fatura Analisada")).getByRole("button"));
    fireEvent.click(screen.getByLabelText("Fechar"));
    expect(screen.queryByText(/Fatura analisada —/)).toBeNull();
  });

  it("fecha clicando no fundo do modal", async () => {
    semear();
    render(<KanbanFaturas clienteId="c1" />);
    await comCartoes();
    fireEvent.click(within(coluna("Fatura Analisada")).getByRole("button"));
    const fundo = document.querySelector(".fixed.inset-0") as HTMLElement;
    fireEvent.click(fundo);
    expect(screen.queryByText(/Fatura analisada —/)).toBeNull();
  });
});
