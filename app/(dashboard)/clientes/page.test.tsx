// @vitest-environment jsdom
/**
 * /clientes — listagem unificada: carregamento, estatísticas, busca,
 * filtro por origem, navegação e exclusão (com fallback quando a view
 * `v_unified_clientes` não existe).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

const estado = vi.hoisted(() => ({
  empurrar: [] as string[],
  alertas: [] as string[],
  fetch: null as any,
  consultas: [] as string[],
  // createClient tem de ser ESTÁVEL: a página monta o callback com o client
  // como dependência (igual ao singleton do createBrowserClient em produção)
  clientes: null as any,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (p: string) => estado.empurrar.push(p), refresh: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/client", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  const cliente = {
    from: (t: string) => {
      estado.consultas.push(t);
      return cenario.builder(t);
    },
  };
  estado.clientes = cliente;
  return { createClient: () => cliente };
});

import { cenario } from "@/lib/testes/supabase-fake";
import ClientesPage from "./page";

function linha(override: Record<string, any> = {}) {
  return {
    id: "c1",
    nome: "Rede ABC",
    origem: "cadastro",
    status: "ativo",
    telefone: "11999999999",
    email: "ana@abc.com",
    cpf_cnpj: "12.345.678/0001-90",
    cidade: "São Paulo",
    estado: "SP",
    whatsapp: null,
    concessionaria: "Enel",
    classe_tarifaria: "B",
    vencimento_fatura: null,
    instalacao: null,
    classificacao: null,
    data_nascimento: null,
    razao_social: null,
    axs_status: null,
    tem_atendimento: false,
    tem_chatbot: false,
    tem_faturas_reciee: false,
    ultima_interacao: null,
    ...override,
  };
}

function instalarFetch(resposta = { ok: true, json: async () => ({}) }) {
  const fn = vi.fn(async () => resposta);
  estado.fetch = fn;
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  cenario.limpar();
  cenario.tabelas.v_unified_clientes = [
    linha(),
    linha({
      id: "c2",
      nome: "Padaria X",
      origem: "reciee",
      status: "inativo",
      telefone: null,
      email: null,
      cpf_cnpj: null,
      cidade: null,
      estado: null,
      concessionaria: null,
    }),
    linha({
      id: "c3",
      nome: "Loja Y",
      origem: "chatbot",
      status: null,
      telefone: null,
      whatsapp: "5511888888888",
      concessionaria: null,
    }),
  ];
  cenario.tabelas.clientes = [];
  cenario.tabelas.atendimentos = [];
  estado.empurrar.length = 0;
  estado.alertas.length = 0;
  estado.consultas.length = 0;
  instalarFetch();
  vi.spyOn(window, "alert").mockImplementation((m: any) => {
    estado.alertas.push(String(m));
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function aguardarLista() {
  await waitFor(() => expect(screen.queryByText(/Carregando clientes/i)).toBeNull());
}

describe("/clientes — listagem", () => {
  it("mostra 'Carregando clientes...' enquanto busca a view", () => {
    render(<ClientesPage />);
    expect(screen.getByText(/Carregando clientes/i)).toBeTruthy();
  });

  it("lista as colunas, as estatísticas do cabeçalho e os badges de origem", async () => {
    render(<ClientesPage />);
    await aguardarLista();

    expect(
      screen.getByText("3 clientes cadastrados · 1 GD · 1 RECIEE")
    ).toBeTruthy();
    expect(screen.getByText("Rede ABC")).toBeTruthy();
    expect(screen.getByText("Padaria X")).toBeTruthy();
    expect(screen.getByText("Loja Y")).toBeTruthy();
    // badge de origem: chatbot vira "GD"
    const linhaAbc = screen.getByText("Rede ABC").closest("tr")!;
    expect(within(linhaAbc as HTMLElement).getByText("Cadastro")).toBeTruthy();
    expect(
      within(screen.getByText("Padaria X").closest("tr") as HTMLElement).getByText("RECIEE")
    ).toBeTruthy();
    expect(
      within(screen.getByText("Loja Y").closest("tr") as HTMLElement).getByText("GD")
    ).toBeTruthy();
    // status: ativo/inativo coloridos, sem status vira "-"
    expect(screen.getByText("ativo")).toBeTruthy();
    expect(screen.getByText("inativo")).toBeTruthy();
    // células vazias caem em "-"
    expect(screen.getAllByText("-").length).toBeGreaterThan(0);
    expect(cenario.tabelas.v_unified_clientes).toHaveLength(3);
  });

  it("sem nenhum cliente: estado vazio explicativo", async () => {
    cenario.tabelas.v_unified_clientes = [];
    render(<ClientesPage />);
    await aguardarLista();
    expect(screen.getByText(/Nenhum cliente encontrado/i)).toBeTruthy();
    expect(
      screen.getByText(/Clientes aparecem aqui quando criam atendimento/i)
    ).toBeTruthy();
  });

  it("quando a view não existe, cai na tabela `clientes` (fallback cadastro)", async () => {
    cenario.estado.tabelaQuebrada = "v_unified_clientes";
    cenario.tabelas.clientes = [
      { id: "x1", nome_razao_social: "Fallback Ltda", created_at: "2026-01-05" },
    ];
    render(<ClientesPage />);
    await aguardarLista();

    expect(screen.getByText("Fallback Ltda")).toBeTruthy();
    const linhaFb = screen.getByText("Fallback Ltda").closest("tr") as HTMLElement;
    expect(within(linhaFb).getByText("Cadastro")).toBeTruthy();
    expect(screen.getByText("1 clientes cadastrados · 0 GD · 0 RECIEE")).toBeTruthy();
  });

  it("busca por nome, telefone, e-mail ou CPF/CNPJ filtra a lista", async () => {
    render(<ClientesPage />);
    await aguardarLista();

    const busca = screen.getByPlaceholderText(/Buscar por nome/i);
    fireEvent.change(busca, { target: { value: "padaria" } });
    expect(screen.getByText("Padaria X")).toBeTruthy();
    expect(screen.queryByText("Rede ABC")).toBeNull();

    fireEvent.change(busca, { target: { value: "11999999999" } });
    expect(screen.getByText("Rede ABC")).toBeTruthy();
    expect(screen.queryByText("Padaria X")).toBeNull();

    fireEvent.change(busca, { target: { value: "ana@abc.com" } });
    expect(screen.getByText("Rede ABC")).toBeTruthy();

    fireEvent.change(busca, { target: { value: "12.345.678/0001-90" } });
    expect(screen.getByText("Rede ABC")).toBeTruthy();

    fireEvent.change(busca, { target: { value: "nao existe" } });
    expect(screen.getByText(/Nenhum cliente encontrado/i)).toBeTruthy();
  });

  it("filtro por origem (RECIEE / Chatbot / Todos)", async () => {
    render(<ClientesPage />);
    await aguardarLista();

    fireEvent.click(screen.getByRole("button", { name: /^RECIEE$/i }));
    expect(screen.getByText("Padaria X")).toBeTruthy();
    expect(screen.queryByText("Rede ABC")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Chatbot$/i }));
    expect(screen.getByText("Loja Y")).toBeTruthy();
    expect(screen.queryByText("Padaria X")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Todos$/i }));
    expect(screen.getByText("Rede ABC")).toBeTruthy();
    expect(screen.getByText("Padaria X")).toBeTruthy();
    expect(screen.getByText("Loja Y")).toBeTruthy();
  });

  it("clicar numa linha navega para a pasta do cliente", async () => {
    render(<ClientesPage />);
    await aguardarLista();
    fireEvent.click(screen.getByText("Rede ABC"));
    expect(estado.empurrar).toEqual(["/clientes/c1"]);
  });

  it("botão Atualizar recarrega a lista", async () => {
    render(<ClientesPage />);
    await aguardarLista();
    expect(estado.consultas).toEqual(["v_unified_clientes"]);

    fireEvent.click(screen.getByRole("button", { name: /Atualizar/i }));
    await waitFor(() => expect(estado.consultas).toHaveLength(2));
    await aguardarLista();
    expect(screen.getByText("Rede ABC")).toBeTruthy();
  });
});

describe("/clientes — exclusão", () => {
  async function abrirModal() {
    render(<ClientesPage />);
    await aguardarLista();
    const linhaAbc = screen.getByText("Rede ABC").closest("tr") as HTMLElement;
    fireEvent.click(within(linhaAbc).getByTitle("Excluir cliente"));
    await waitFor(() => expect(screen.getByText("Excluir Cliente")).toBeTruthy());
  }

  it("o modal de confirmação cita o nome do cliente", async () => {
    await abrirModal();
    expect(
      screen.getByText(/Tem certeza que deseja excluir/i).textContent
    ).toContain("Rede ABC");
    expect(
      screen.getByText(/atendimentos anteriores serão mantidos/i)
    ).toBeTruthy();
  });

  it("Cancelar fecha sem tocar na API", async () => {
    await abrirModal();
    fireEvent.click(screen.getByRole("button", { name: /^Cancelar$/i }));
    expect(screen.queryByText("Excluir Cliente")).toBeNull();
    expect(estado.fetch).not.toHaveBeenCalled();
    expect(screen.getByText("Rede ABC")).toBeTruthy();
  });

  it("confirmar desvincula os atendimentos, chama DELETE e some com a linha", async () => {
    await abrirModal();
    fireEvent.click(screen.getByRole("button", { name: /^Excluir$/i }));

    await waitFor(() => expect(screen.queryByText("Excluir Cliente")).toBeNull());
    expect(estado.fetch).toHaveBeenCalledTimes(1);
    expect(String(estado.fetch.mock.calls[0][0])).toContain("/api/clientes/c1");
    expect(estado.fetch.mock.calls[0][1].method).toBe("DELETE");
    expect(estado.consultas).toContain("atendimentos");
    expect(screen.queryByText("Rede ABC")).toBeNull();
    expect(screen.getByText("Padaria X")).toBeTruthy();
    expect(screen.getByText("2 clientes cadastrados · 1 GD · 1 RECIEE")).toBeTruthy();
  });

  it("a API recusando avisa e a linha continua na lista", async () => {
    instalarFetch({ ok: false, json: async () => ({ error: "Sem permissão" }) });
    await abrirModal();
    fireEvent.click(screen.getByRole("button", { name: /^Excluir$/i }));

    await waitFor(() => expect(estado.alertas.length).toBe(1));
    expect(estado.alertas[0]).toContain("Sem permissão");
    // a linha continua na tabela (os 3 botões de excluir seguem lá)
    expect(screen.getAllByTitle("Excluir cliente")).toHaveLength(3);
  });
});
