// @vitest-environment jsdom
/**
 * /clientes/[clienteId] — pasta do cliente: carga da ficha (tabela `clientes`
 * com fallback na view unificação), estado de loading/404, navegação pelas
 * abas e as consultas de cada aba (on demand).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const estado = vi.hoisted(() => ({
  push: [] as string[],
  consultas: [] as string[],
  // createClient estável — a página usa o client como dependência de efeito
  cliente: null as any,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ clienteId: "c1" }),
  useRouter: () => ({ push: (p: string) => estado.push.push(p), back: () => {}, refresh: () => {} }),
}));

vi.mock("@/lib/supabase/client", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  const cliente = { from: (t: string) => {
    estado.consultas.push(t);
    return cenario.builder(t);
  } };
  estado.cliente = cliente;
  return { createClient: () => cliente };
});

import { cenario } from "@/lib/testes/supabase-fake";
import ClienteDetalhePage from "./page";

const FICHA = {
  id: "c1",
  nome_razao_social: "Rede ABC",
  cnpj_cpf: "12.345.678/0001-90",
  email: "contato@abc.com",
  telefone: "(11) 3000-0000",
  cidade: "São Paulo",
  estado: "SP",
  bairro: "Centro",
  numero: "123",
  concessionaria: "Enel",
  classe_tarifaria: "B",
  vencimento_fatura: "10/12",
  cep: "01000-000",
};

beforeEach(() => {
  cenario.limpar();
  estado.push.length = 0;
  estado.consultas.length = 0;
  window.history.replaceState({}, "", "/clientes/c1");
  cenario.tabelas.clientes = [{ ...FICHA }];
  cenario.tabelas.v_unified_clientes = [];
  cenario.tabelas.atendimentos = [];
  cenario.tabelas.oportunidades = [];
  cenario.tabelas.axs_propostas = [];
  cenario.tabelas.cliente_pasta_linhas = [];
  cenario.tabelas.faturas_reciee = [];
});

afterEach(() => cleanup());

async function aguardarFicha() {
  await waitFor(() => expect(screen.queryByText(/Carregando cliente/i)).toBeNull());
}

async function irParaAba(rotulo: RegExp) {
  fireEvent.click(screen.getByRole("button", { name: rotulo }));
}

describe("/clientes/[clienteId] — carga da ficha", () => {
  it("mostra 'Carregando cliente...' e depois a ficha completa", async () => {
    render(<ClienteDetalhePage />);
    expect(screen.getByText(/Carregando cliente/i)).toBeTruthy();
    await aguardarFicha();

    expect(screen.getByRole("heading", { name: /Rede ABC/ })).toBeTruthy();
    expect(screen.getByText("12.345.678/0001-90")).toBeTruthy();
    expect(estado.consultas[0]).toBe("clientes");
  });

  it("a aba de Dados traz os campos cadastrais, endereço e energéticos", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();

    expect(screen.getByText("Dados Cadastrais")).toBeTruthy();
    // "Endereço" é o título da seção E o rótulo do campo
    expect(screen.getAllByText("Endereço").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Dados Energéticos")).toBeTruthy();
    expect(screen.getByText("contato@abc.com")).toBeTruthy();
    expect(screen.getByText("Enel")).toBeTruthy();
    expect(screen.getByText("Centro, 123")).toBeTruthy();
    // sem consumo gravado não desenha o gráfico
    expect(screen.queryByText(/Consumo Mensal/i)).toBeNull();
  });

  it("quando não existe nem na tabela nem na view: 'Cliente não encontrado'", async () => {
    cenario.tabelas.clientes = [];
    render(<ClienteDetalhePage />);
    await aguardarFicha();

    expect(screen.getByText("Cliente não encontrado")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Voltar/i }));
    expect(estado.push).toEqual(["/clientes"]);
  });

  it("fallback: quem só existe na view unificada também abre a ficha", async () => {
    cenario.tabelas.clientes = [];
    cenario.tabelas.v_unified_clientes = [
      { id: "c1", nome: "Só na View", cpf_cnpj: "999.888.777-66" },
    ];
    render(<ClienteDetalhePage />);
    await aguardarFicha();

    expect(screen.getByRole("heading", { name: /Só na View/ })).toBeTruthy();
    expect(estado.consultas).toEqual(["clientes", "v_unified_clientes"]);
  });

  it("seta de voltar leva para a listagem; Editar abre a edição", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();

    // a seta é o primeiro botão da tela (só ícone, sem rótulo)
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(estado.push[estado.push.length - 1]).toBe("/clientes");

    fireEvent.click(screen.getByRole("button", { name: /Editar/i }));
    expect(estado.push[estado.push.length - 1]).toBe("/clientes/c1/editar");
  });
});

describe("/clientes/[clienteId] — abas", () => {
  it("renderiza as 12 abas da pasta (Usina Própria oculta em 12/12/2026)", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    for (const rotulo of [
      "Dados", "GD", "RECIEE", "Eletroposto", "Sigma Solar", "BESS",
      "Gestão de Fatura", "Mercado Livre", "Projeto Usina",
      "Visita Técnica", "Atendimentos", "Ações em Aberto",
    ]) {
      expect(screen.getByRole("button", { name: new RegExp(rotulo, "i") })).toBeTruthy();
    }
  });

  it("?aba=gestao_fatura já abre na Gestão de Fatura", async () => {
    window.history.replaceState({}, "", "/clientes/c1?aba=gestao_fatura");
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await waitFor(() => expect(screen.getByText(/Adicionar fatura/i)).toBeTruthy());
    expect(estado.consultas).toContain("cliente_pasta_linhas");
  });

  it("aba Usina Própria oculta: botão some e ?aba=usina cai na aba Dados", async () => {
    window.history.replaceState({}, "", "/clientes/c1?aba=usina");
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    expect(screen.queryByRole("button", { name: /Usina Própria/i })).toBeNull();
    // Sem a entrada em TABS, o deep link não é honrado: abre em Dados.
    expect(screen.getByText(/Dados Cadastrais/i)).toBeTruthy();
  });

  it("aba Atendimentos consulta a tabela e mostra o estado vazio", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await irParaAba(/^Atendimentos$/i);

    await waitFor(() => expect(estado.consultas).toContain("atendimentos"));
    expect(screen.getByText(/nenhum atendimento/i)).toBeTruthy();
  });

  it("aba GD busca oportunidades e propostas AXS", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await irParaAba(/^GD$/i);

    await waitFor(() => expect(estado.consultas).toContain("axs_propostas"));
    expect(estado.consultas).toContain("oportunidades");
  });

  it("aba 'Ações em Aberto' lista as oportunidades agrupadas por etapa", async () => {
    cenario.tabelas.oportunidades = [
      { id: "o1", cliente_id: "c1", titulo: "GD B", etapa: "em andamento", tipo: "gd", created_at: "2026-01-02" },
      { id: "o2", cliente_id: "c1", titulo: "GD A", etapa: "em andamento", tipo: "gd", created_at: "2026-01-01" },
    ];
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await irParaAba(/Ações em Aberto/i);

    await waitFor(() => expect(screen.getByText("GD B")).toBeTruthy());
    expect(screen.getByText("GD A")).toBeTruthy();
    expect(screen.getAllByText(/em andamento/i).length).toBeGreaterThan(0);
  });

  it("tabela `clientes` quebrada: a tela tenta a view e cai no estado 404", async () => {
    cenario.estado.tabelaQuebrada = "clientes";
    render(<ClienteDetalhePage />);
    await aguardarFicha();

    expect(estado.consultas).toContain("v_unified_clientes");
    expect(screen.getByText("Cliente não encontrado")).toBeTruthy();
  });
});
