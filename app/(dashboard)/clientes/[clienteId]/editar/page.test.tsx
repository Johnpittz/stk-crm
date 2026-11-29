// @vitest-environment jsdom
/**
 * /clientes/[clienteId]/editar — edição da ficha: carga (tabela com
 * fallback na view), validação, save via PUT /api/clientes/[id],
 * aviso ?salvo=1 e exclusão com confirmação.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";

// jsdom não implementa scrollIntoView (o form usa no erro de save)
Element.prototype.scrollIntoView = () => {};

const estado = vi.hoisted(() => ({
  push: [] as string[],
  voltas: 0,
  consultas: [] as string[],
  salvo: null as string | null,
  respostaClientes: { ok: true, status: 200, json: { cliente: { id: "c1" } } } as any,
  fetch: null as any,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (p: string) => estado.push.push(p),
    back: () => { estado.voltas += 1; },
    refresh: () => {},
  }),
  useParams: () => ({ clienteId: "c1" }),
  useSearchParams: () => ({ get: (k: string) => (k === "salvo" ? estado.salvo : null) }),
}));

vi.mock("@/lib/supabase/client", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  const cliente = {
    from: (t: string) => {
      estado.consultas.push(t);
      return cenario.builder(t);
    },
    auth: {
      getSession: async () => ({ data: { session: { access_token: "tok-123" } } }),
    },
  };
  return { createClient: () => cliente };
});

import { cenario } from "@/lib/testes/supabase-fake";
import EditarClientePage from "./page";

function instalarFetch(respostaClientes: any = { ok: true, status: 200, json: { cliente: { id: "c1" } } }) {
  const fn = vi.fn(async (url: any) => {
    const alvo = String(url);
    if (alvo.includes("/api/vendedores")) {
      return { ok: true, status: 200, json: async () => ({ vendedores: [{ id: "ven-1", nome_completo: "João Silva" }] }) };
    }
    if (alvo.includes("viacep.com.br")) {
      return { ok: true, status: 200, json: async () => ({ logradouro: "Rua das Flores", bairro: "Centro", localidade: "Campinas", uf: "SP" }) };
    }
    return {
      ok: respostaClientes.ok,
      status: respostaClientes.status,
      json: async () => respostaClientes.json,
    };
  });
  estado.fetch = fn;
  vi.stubGlobal("fetch", fn);
  return fn;
}

const FICHA = {
  id: "c1",
  nome_razao_social: "Rede ABC",
  cnpj_cpf: "11.222.333/0001-81",
  email: "contato@abc.com",
  tipo_cliente: "pj",
  cidade: "São Paulo",
  estado: "SP",
  origem_tipo: "",
  origem_subtipo: "",
  vendedor_responsavel_id: "",
};

beforeEach(() => {
  cenario.limpar();
  estado.push.length = 0;
  estado.voltas = 0;
  estado.consultas.length = 0;
  estado.salvo = null;
  cenario.tabelas.clientes = [{ ...FICHA }];
  cenario.tabelas.v_unified_clientes = [];
  instalarFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function aguardarForm() {
  await waitFor(() =>
    expect(screen.queryByText(/Carregando dados do cliente/i)).toBeNull()
  );
}

function preencherNome(nome: string) {
  const campo = screen.getByPlaceholderText("Ex: Rede ABC Ltda") as HTMLInputElement;
  fireEvent.change(campo, { target: { value: nome } });
}

describe("/clientes/[clienteId]/editar — carga", () => {
  it("mostra o carregamento e depois o formulário preenchido", async () => {
    render(<EditarClientePage />);
    expect(screen.getByText(/Carregando dados do cliente/i)).toBeTruthy();
    await aguardarForm();

    expect(screen.getByText("Editar Cliente")).toBeTruthy();
    expect((screen.getByPlaceholderText("Ex: Rede ABC Ltda") as HTMLInputElement).value).toBe("Rede ABC");
    expect((screen.getByPlaceholderText("email@empresa.com") as HTMLInputElement).value).toBe("contato@abc.com");
    expect(estado.consultas[0]).toBe("clientes");
  });

  it("quando a linha não está na tabela, enriquece a partir da view", async () => {
    cenario.tabelas.clientes = [];
    cenario.tabelas.v_unified_clientes = [{ id: "c1", nome: "Só na View", cpf_cnpj: "111.222.333-44" }];
    render(<EditarClientePage />);
    await aguardarForm();

    expect((screen.getByPlaceholderText("Ex: Rede ABC Ltda") as HTMLInputElement).value).toBe("Só na View");
    expect(estado.consultas).toContain("clientes");
    expect(estado.consultas).toContain("v_unified_clientes");
  });

  it("nem tabela nem view: avisa que não encontrou e dá Voltar", async () => {
    cenario.tabelas.clientes = [];
    render(<EditarClientePage />);
    await aguardarForm();

    expect(screen.getByText(/Cliente não encontrado/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Voltar/i }));
    expect(estado.voltas).toBe(1);
    expect(screen.queryByPlaceholderText("Ex: Rede ABC Ltda")).toBeNull();
  });

  it("?salvo=1 (pós-cadastro) mostra o aviso no topo", async () => {
    estado.salvo = "1";
    render(<EditarClientePage />);
    await aguardarForm();
    expect(screen.getByText(/Cliente salvo/i)).toBeTruthy();
  });
});

describe("/clientes/[clienteId]/editar — validação", () => {
  it("nome vazio bloqueia o save", async () => {
    render(<EditarClientePage />);
    await aguardarForm();
    preencherNome("");
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    expect(await screen.findByText("Nome/Razão Social é obrigatório")).toBeTruthy();
    expect(estado.push).toHaveLength(0);
    const put = estado.fetch.mock.calls.filter((c: any[]) => String(c[0]).includes("/api/clientes/c1"));
    expect(put).toHaveLength(0);
  });

  it("CNPJ com dígitos errados é recusado", async () => {
    render(<EditarClientePage />);
    await aguardarForm();
    fireEvent.change(screen.getByPlaceholderText("00.000.000/0000-00"), {
      target: { value: "1234567890123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    expect(await screen.findByText("CPF deve ter 11 ou CNPJ 14 dígitos")).toBeTruthy();
    expect(estado.push).toHaveLength(0);
  });

  it("e-mail mal formado é recusado (submit direto no form)", async () => {
    render(<EditarClientePage />);
    await aguardarForm();
    fireEvent.change(screen.getByPlaceholderText("email@empresa.com"), {
      target: { value: "nao-e-email" },
    });
    fireEvent.submit(document.querySelector("form")!);

    expect(await screen.findByText("Email inválido")).toBeTruthy();
    expect(estado.push).toHaveLength(0);
  });

  it("origem 'vendedor' mexida sem vendedor escolhido bloqueia", async () => {
    render(<EditarClientePage />);
    await aguardarForm();
    fireEvent.click(screen.getByLabelText("Vendedor"));
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    expect(
      await screen.findByText(/Escolha o vendedor que ficará com o cliente/i)
    ).toBeTruthy();
    expect(estado.push).toHaveLength(0);
  });
});

describe("/clientes/[clienteId]/editar — salvar e excluir", () => {
  it("salva via PUT e volta para a pasta do cliente", async () => {
    render(<EditarClientePage />);
    await aguardarForm();
    preencherNome("Rede ABC Renomeada");
    fireEvent.change(screen.getByPlaceholderText("email@empresa.com"), {
      target: { value: "novo@abc.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    await waitFor(() => expect(estado.push).toEqual(["/clientes/c1"]));
    const put = estado.fetch.mock.calls.filter((c: any[]) => String(c[0]).includes("/api/clientes/c1"));
    expect(put).toHaveLength(1);
    expect(put[0][1].method).toBe("PUT");
    const body = JSON.parse(put[0][1].body);
    expect(body.nome_razao_social).toBe("Rede ABC Renomeada");
    expect(body.email).toBe("novo@abc.com");
    expect(body.origem_lead).toBeNull();
  });

  it("PUT 404 mostra o aviso de cliente excluído", async () => {
    instalarFetch({ ok: false, status: 404, json: { error: "nada" } });
    render(<EditarClientePage />);
    await aguardarForm();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    expect(
      await screen.findByText(/Cliente não encontrado — ele pode ter sido excluído/i)
    ).toBeTruthy();
    expect(estado.push).toHaveLength(0);
  });

  it("PUT com erro da API mostra o motivo", async () => {
    instalarFetch({ ok: false, status: 400, json: { error: "CNPJ já cadastrado" } });
    render(<EditarClientePage />);
    await aguardarForm();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    expect(await screen.findByText(/CNPJ já cadastrado/)).toBeTruthy();
    expect(estado.push).toHaveLength(0);
  });

  it("enquanto salva o botão fica 'Salvando...' desativado", async () => {
    let liberar: (value?: unknown) => void = () => {};
    const pendente = new Promise((r) => (liberar = r));
    const lento = vi.fn(async (url: any) => {
      if (String(url).includes("/api/clientes/c1")) {
        await pendente;
        return { ok: true, status: 200, json: async () => ({ cliente: { id: "c1" } }) };
      }
      if (String(url).includes("/api/vendedores")) {
        return { ok: true, status: 200, json: async () => ({ vendedores: [] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", lento);
    estado.fetch = lento;

    render(<EditarClientePage />);
    await aguardarForm();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Alterações/i }));

    await waitFor(() => {
      const botao = screen.getByRole("button", { name: /Salvando/i }) as HTMLButtonElement;
      expect(botao.disabled).toBe(true);
    });
    liberar();
    await waitFor(() => expect(estado.push).toEqual(["/clientes/c1"]));
  });

  it("excluir pede confirmação e some com a linha", async () => {
    render(<EditarClientePage />);
    await aguardarForm();

    fireEvent.click(screen.getAllByRole("button", { name: /^Excluir$/i })[0]);
    await waitFor(() => expect(screen.getByText("Excluir Cliente")).toBeTruthy());
    const dialogo = screen.getByRole("dialog");

    fireEvent.click(within(dialogo).getByRole("button", { name: /^Excluir$/i }));
    await waitFor(() => expect(estado.push).toEqual(["/clientes"]));
    expect(cenario.tabelas.clientes).toHaveLength(0);
  });

  it("exclusão recusada pela tabela mantém a tela com o motivo", async () => {
    render(<EditarClientePage />);
    await aguardarForm();
    // só agora a tabela quebra: a ficha já está na tela
    cenario.estado.tabelaQuebrada = "clientes";

    fireEvent.click(screen.getAllByRole("button", { name: /^Excluir$/i })[0]);
    await waitFor(() => expect(screen.getByText("Excluir Cliente")).toBeTruthy());
    const dialogo = screen.getByRole("dialog");
    fireEvent.click(within(dialogo).getByRole("button", { name: /^Excluir$/i }));

    await waitFor(() => expect(screen.getByText(/does not exist/i)).toBeTruthy());
    expect(estado.push).toHaveLength(0);
    cenario.estado.tabelaQuebrada = null;
  });
});
