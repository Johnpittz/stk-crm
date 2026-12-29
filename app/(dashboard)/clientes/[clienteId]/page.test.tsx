// @vitest-environment jsdom
/**
 * /clientes/[clienteId] — pasta do cliente: carga da ficha (tabela `clientes`
 * com fallback na view unificação), estado de loading/404, navegação pelas
 * abas e as consultas de cada aba (on demand).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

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
  },
  // a conversa do painel (Fase 2) pede a sessão para chamar a rota de
  // mensagens — sem isto o ConversaAtendimento cai no estado de erro
  auth: {
    getSession: async () => ({
      data: { session: { access_token: "tok-teste" } },
    }),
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

    // "Dados Cadastrais" é a seção E, desde 29/12/2026, também o rótulo da aba
    expect(screen.getAllByText("Dados Cadastrais").length).toBeGreaterThanOrEqual(1);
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
  it("renderiza as 10 abas da pasta na ordem de 29/12/2026 (RECIEE, Mercado Livre e Sigma fora da ficha)", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    for (const rotulo of [
      /^Dados Cadastrais$/i, /^Dados$/i, /^GD$/i, /^Gestão de Fatura$/i,
      /^Eletroposto$/i, /^BESS$/i, /^Projeto Usina$/i, /^Visita Técnica$/i,
      /^Atendimentos$/i, /^Ações em Aberto$/i,
    ]) {
      expect(screen.getByRole("button", { name: rotulo })).toBeTruthy();
    }
    // 28/12: Sigma virou painel no menu; 29/12: RECIEE e Mercado Livre
    // ocultos por decisão do João (código comentado, dados intactos).
    for (const oculto of [/RECIEE/i, /Mercado Livre/i, /Sigma Solar/i, /Usina Própria/i]) {
      expect(screen.queryByRole("button", { name: oculto })).toBeNull();
    }
  });

  it("?aba=gestao_fatura já abre na Gestão de Fatura", async () => {
    window.history.replaceState({}, "", "/clientes/c1?aba=gestao_fatura");
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    // 13/12/2026 — a aba virou o painel GFAT: o marco visível é "Nova análise"
    await waitFor(() => expect(screen.getByText(/Nova análise/i)).toBeTruthy());
    expect(estado.consultas).toContain("cliente_pasta_linhas");
  });

  it("aba Usina Própria oculta: botão some e ?aba=usina cai na aba Dados", async () => {
    window.history.replaceState({}, "", "/clientes/c1?aba=usina");
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    expect(screen.queryByRole("button", { name: /Usina Própria/i })).toBeNull();
    // Sem a entrada em TABS, o deep link não é honrado: abre em Dados Cadastrais.
    expect(screen.getAllByText(/Dados Cadastrais/i).length).toBeGreaterThanOrEqual(1);
  });

  it("aba Atendimentos consulta a tabela e mostra o estado vazio", async () => {
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await irParaAba(/^Atendimentos$/i);

    await waitFor(() => expect(estado.consultas).toContain("atendimentos"));
    expect(screen.getByText(/nenhum atendimento/i)).toBeTruthy();
  });

  it("aba Atendimentos também acha o fio pelo TELEFONE, sem vínculo de cadastro (Fase 1)", async () => {
    // FICHA tem telefone (11) 3000-0000 → 551130000000. O atendimento
    // abaixo nasceu pelo telefone (disparo/webhook), gravado sem o DDI
    // e SEM cliente_id — a aba antiga (só cliente_id) não o via.
    cenario.tabelas.atendimentos = [
      {
        id: "at-tel", cliente_id: null, telefone_cliente: "1130000000",
        nome_cliente: "Maria", canal: "whatsapp", status: "aberto",
        instancia: "STK-1", created_at: "2026-12-10",
        ultima_mensagem: "Olá Maria, temos 30% de desconto",
        ultima_mensagem_data: "2026-12-12T10:00:00Z",
      },
      {
        // telefone de OUTRA pessoa: não pode vazar para esta ficha
        id: "at-outro", cliente_id: null, telefone_cliente: "5562988887777",
        nome_cliente: "Estranho", canal: "whatsapp", status: "aberto",
        instancia: "STK-2", created_at: "2026-12-10",
        ultima_mensagem: "conversa alheia",
        ultima_mensagem_data: "2026-12-12T11:00:00Z",
      },
    ];
    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await irParaAba(/^Atendimentos$/i);

    await waitFor(() =>
      expect(screen.getByText(/Olá Maria, temos 30% de desconto/i)).toBeTruthy()
    );
    expect(screen.getByText("STK-1")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Conversa/i })).toBeTruthy();
    expect(screen.queryByText(/conversa alheia/i)).toBeNull();
  });

  it("botão Conversa abre o PAINEL LATERAL com conversa + contexto, e fechar não desmonta a ficha (Fase 2)", async () => {
    cenario.tabelas.atendimentos = [
      {
        id: "at-tel", cliente_id: null, telefone_cliente: "1130000000",
        nome_cliente: "Maria", canal: "whatsapp", status: "aberto",
        instancia: "STK-1", created_at: "2026-12-10",
        ultima_mensagem: "Olá Maria, temos 30% de desconto",
        ultima_mensagem_data: "2026-12-12T10:00:00Z",
      },
    ];
    cenario.tabelas.oportunidades = [
      { id: "o1", cliente_id: "c1", titulo: "GD Maria", etapa: "proposta_feita", tipo: "gd", valor_proposta: 34440, created_at: "2026-12-10" },
      { id: "o2", cliente_id: "c1", titulo: "GD antiga", etapa: "novo", tipo: "gd", valor_proposta: null, created_at: "2026-12-01" },
    ];
    cenario.tabelas.axs_propostas = [
      { id: "ax1", cliente_id: "c1", axs_card_id: "123", axs_status: "criada", axs_mensalidade: 767.88, created_at: "2026-12-10" },
    ];
    cenario.tabelas.cliente_pasta_linhas = [
      { id: "l1", cliente_id: "c1", linha: "usina", dados: { potencia_kwp: 8.4 }, created_at: "2026-12-01" },
    ];
    cenario.tabelas.bulk_campaigns = [{ id: "camp-1", name: "GD – 30%" }];
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).startsWith("/api/atendimentos/mensagens")) {
        return {
          ok: true,
          json: async () => ({
            mensagens: [
              {
                id: "m1", remetente: "vendedor",
                conteudo: "Olá Maria, temos 30% de desconto esta semana",
                created_at: "2026-12-12T10:00:00.000Z",
                media_url: null, media_type: null, ack_status: "read",
                origem: "disparo", campaign_id: "camp-1",
              },
              {
                id: "m2", remetente: "cliente", conteudo: "Quero saber mais",
                created_at: "2026-12-12T10:30:00.000Z",
                media_url: null, media_type: null, ack_status: null,
                origem: "webhook", campaign_id: null,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    render(<ClienteDetalhePage />);
    await aguardarFicha();
    await irParaAba(/^Atendimentos$/i);
    await waitFor(() =>
      expect(screen.getByText(/Olá Maria, temos 30% de desconto/i)).toBeTruthy()
    );

    fireEvent.click(screen.getByRole("button", { name: /Conversa/i }));

    // o painel DIVIDE a tela com a ficha: conversa no centro…
    const painel = await screen.findByTestId("painel-atendimento");
    // …sem fundo escuro por cima: nada cobre a ficha
    expect(screen.queryByTestId("painel-fundo")).toBeNull();
    expect(
      await within(painel).findByText(/temos 30% de desconto esta semana/i)
    ).toBeTruthy();
    expect(within(painel).getByText(/Quero saber mais/i)).toBeTruthy();
    // …e o contexto à direita: linhas, etapa do funil, propostas, disparos
    expect(within(painel).getByText("GD")).toBeTruthy();
    expect(within(painel).getByText("Usina Própria")).toBeTruthy();
    expect(within(painel).getAllByText("proposta_feita").length).toBeGreaterThan(0);
    expect(within(painel).getByText("GD Maria")).toBeTruthy();
    expect(within(painel).getAllByText(/GD – 30%/).length).toBeGreaterThan(0);
    // a ficha NÃO desmontou: o título segue na tela, AO LADO do painel
    expect(screen.getByRole("heading", { name: /Rede ABC/ })).toBeTruthy();

    // fechar devolve o usuário à ficha, no mesmo lugar (aba e lista)
    fireEvent.click(within(painel).getByRole("button", { name: /Fechar painel/i }));
    await waitFor(() =>
      expect(screen.queryByTestId("painel-atendimento")).toBeNull()
    );
    expect(screen.getByRole("heading", { name: /Rede ABC/ })).toBeTruthy();
    expect(screen.getByText(/Olá Maria, temos 30% de desconto/i)).toBeTruthy();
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
