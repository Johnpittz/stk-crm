// @vitest-environment jsdom
/**
 * /clientes/novo — cadastro: seções, validação (nome/CPF/CNPJ/e-mail/CEP),
 * auto-preenchimento ViaCEP, origem do cliente, diálogo de vendedor novo,
 * sessão expirada e o POST para /api/clientes.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const estado = vi.hoisted(() => ({
  token: "tok-123" as string | null,
  push: [] as string[],
  voltas: 0,
  fetch: null as ReturnType<typeof vi.fn> | null,
  respostaClientes: { ok: true, status: 201, json: { cliente: { id: "c9", nome_razao_social: "Rede ABC" } } } as { ok: boolean; status: number; json: any },
  vendedores: [{ id: "ven-1", nome_completo: "João Silva" }],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (p: string) => estado.push.push(p),
    back: () => {
      estado.voltas += 1;
    },
  }),
}));

vi.mock("@/lib/supabase/client", async () => {
  const cliente = {
    auth: {
      getSession: async () => ({
        data: { session: estado.token ? { access_token: estado.token } : null },
      }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ data: null, error: null }) }),
    }),
  };
  return { createClient: () => cliente };
});

import NovoClientePage from "./page";

function instalarFetch() {
  const fn = vi.fn(async (url: any, init: any = {}) => {
    const alvo = String(url);
    if (alvo.includes("viacep.com.br")) {
      return {
        ok: true,
        json: async () => ({
          logradouro: "Rua das Flores",
          bairro: "Centro",
          localidade: "Campinas",
          uf: "SP",
        }),
      };
    }
    if (alvo.includes("/api/vendedores") && init.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ user: { id: "ven-9", nome_completo: "Nova Vendedora" } }),
      };
    }
    if (alvo.includes("/api/vendedores")) {
      return { ok: true, status: 200, json: async () => ({ vendedores: estado.vendedores }) };
    }
    return { ok: estado.respostaClientes.ok, status: estado.respostaClientes.status, json: async () => estado.respostaClientes.json };
  });
  estado.fetch = fn;
  vi.stubGlobal("fetch", fn);
  return fn;
}

function chamadas(url: string) {
  return estado.fetch!.mock.calls.filter((c: any[]) => String(c[0]).includes(url));
}

function preencherNome(nome = "Rede ABC Ltda") {
  fireEvent.change(screen.getByPlaceholderText("Ex: Rede ABC Ltda"), {
    target: { value: nome },
  });
}

function submeter() {
  fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));
}

beforeEach(() => {
  estado.token = "tok-123";
  estado.push.length = 0;
  estado.voltas = 0;
  estado.respostaClientes = {
    ok: true,
    status: 201,
    json: { cliente: { id: "c9", nome_razao_social: "Rede ABC" } },
  };
  instalarFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/clientes/novo — renderização", () => {
  it("abre com o título, as seções do formulário e a lista de vendedores", async () => {
    render(<NovoClientePage />);
    expect(screen.getByText("Cadastrar Novo Cliente")).toBeTruthy();
    expect(screen.getByText("Origem")).toBeTruthy();
    expect(screen.getByText("Dados Cadastrais")).toBeTruthy();
    await waitFor(() => expect(chamadas("/api/vendedores").length).toBeGreaterThan(0));
    // escolher origem "vendedor" libera o select (subtipo já nasce interno)
    fireEvent.click(screen.getByLabelText("Vendedor"));
    expect(screen.getAllByText(/Escolha o vendedor/i).length).toBeGreaterThan(0);
  });

  it("botão Voltar devolve para a listagem", () => {
    render(<NovoClientePage />);
    fireEvent.click(screen.getByRole("button", { name: /Voltar/i }));
    expect(estado.voltas).toBe(1);
  });
});

describe("/clientes/novo — validação", () => {
  it("nome obrigatório bloqueia o envio", async () => {
    render(<NovoClientePage />);
    submeter();
    expect(await screen.findByText("Nome/Razão Social é obrigatório")).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
  });

  it("CNPJ com tamanho errado é recusado", async () => {
    render(<NovoClientePage />);
    preencherNome();
    fireEvent.change(screen.getByPlaceholderText("00.000.000/0000-00"), {
      target: { value: "1234567890123" },
    });
    submeter();
    expect(
      await screen.findByText("CPF deve ter 11 ou CNPJ 14 dígitos")
    ).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
  });

  it("e-mail mal formado é recusado", async () => {
    render(<NovoClientePage />);
    preencherNome();
    fireEvent.change(screen.getByPlaceholderText("email@empresa.com"), {
      target: { value: "nao-e-email" },
    });
    // input type=email é validado pelo próprio jsdom no clique do submit;
    // disparamos o submit do form direto para exercitar a validação da página
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByText("Email inválido")).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
  });

  it("CEP com menos de 8 dígitos é recusado", async () => {
    render(<NovoClientePage />);
    preencherNome();
    fireEvent.change(screen.getByPlaceholderText("00000-000"), {
      target: { value: "13010" },
    });
    submeter();
    expect(await screen.findByText("CEP deve ter 8 dígitos")).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
  });

  it("corrigir o campo limpa a mensagem de erro daquele campo", async () => {
    render(<NovoClientePage />);
    submeter();
    await screen.findByText("Nome/Razão Social é obrigatório");
    preencherNome();
    expect(screen.queryByText("Nome/Razão Social é obrigatório")).toBeNull();
  });
});

describe("/clientes/novo — ViaCEP", () => {
  it("CEP de 8 dígitos preenche rua, bairro, cidade e UF", async () => {
    render(<NovoClientePage />);
    const cep = screen.getByPlaceholderText("00000-000");
    fireEvent.change(cep, { target: { value: "13010-111" } });
    // a busca acontece no blur do campo (ou no botão de lupa)
    fireEvent.blur(cep);
    await waitFor(() =>
      expect(screen.getByDisplayValue("Rua das Flores")).toBeTruthy()
    );
    expect(screen.getByDisplayValue("Centro")).toBeTruthy();
    expect(screen.getByDisplayValue("Campinas")).toBeTruthy();
    expect(chamadas("viacep.com.br")).toHaveLength(1);
    expect(chamadas("viacep.com.br")[0][0]).toContain("13010111");
  });

  it("CEP incompleto nem chama a API", async () => {
    render(<NovoClientePage />);
    const cep = screen.getByPlaceholderText("00000-000");
    fireEvent.change(cep, { target: { value: "1301" } });
    fireEvent.blur(cep);
    await new Promise((r) => setTimeout(r, 10));
    expect(chamadas("viacep.com.br")).toHaveLength(0);
  });
});

describe("/clientes/novo — salvar", () => {
  it("salva o cliente e leva para a tela de edição", async () => {
    render(<NovoClientePage />);
    preencherNome("Padaria Central");
    fireEvent.change(screen.getByPlaceholderText("email@empresa.com"), {
      target: { value: "contato@padaria.com" },
    });
    submeter();

    await waitFor(() => expect(estado.push).toEqual(["/clientes/c9/editar?salvo=1"]));
    const chamada = chamadas("/api/clientes")[0];
    expect(chamada[1].method).toBe("POST");
    const body = JSON.parse(chamada[1].body);
    expect(body.nome_razao_social).toBe("Padaria Central");
    expect(body.email).toBe("contato@padaria.com");
    expect(body.status).toBe("prospect");
    expect(body.origem).toBe("cadastro");
    expect(body.origem_tipo).toBeNull();
    expect(body.vendedor_responsavel_id).toBeNull();
    expect(chamada[1].headers.Authorization).toBe(
      String.fromCharCode(66) + "earer tok-123"
    );
  });

  it("origem 'vendedor' sem vendedor escolhido bloqueia", async () => {
    render(<NovoClientePage />);
    preencherNome();
    fireEvent.click(screen.getByLabelText("Vendedor"));
    submeter();
    expect(
      await screen.findByText("Escolha o vendedor que ficará com o cliente.")
    ).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
    expect(estado.push).toHaveLength(0);
  });

  it("origem 'parceiro' sem nome do parceiro bloqueia", async () => {
    render(<NovoClientePage />);
    preencherNome();
    fireEvent.click(screen.getByLabelText("Parceiro"));
    fireEvent.click(screen.getByLabelText("Comercial"));
    submeter();
    expect(await screen.findByText("Digite o nome do parceiro.")).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
  });

  it("a API recusando mostra o motivo e não navega", async () => {
    estado.respostaClientes = {
      ok: false,
      status: 409,
      json: { error: "Já existe cliente com este CNPJ" },
    };
    render(<NovoClientePage />);
    preencherNome();
    submeter();
    expect(await screen.findByText("Já existe cliente com este CNPJ")).toBeTruthy();
    expect(estado.push).toHaveLength(0);
  });

  // 28/11 — contrato real do 409 de DUPLICIDADE do POST /api/clientes
  // ("Já existe cliente com este CPF/CNPJ: <nome>" + id/nome do conflito):
  // a tela tem que mostrar a mensagem do servidor na íntegra e NÃO fingir
  // sucesso (bug de produção: dois clientes com o mesmo CNPJ).
  it("409 de duplicidade mostra a mensagem do servidor com o nome do conflito e não navega", async () => {
    estado.respostaClientes = {
      ok: false,
      status: 409,
      json: {
        error: "Já existe cliente com este CPF/CNPJ: Padaria Central",
        clienteId: "c1",
        clienteNome: "Padaria Central",
      },
    };
    render(<NovoClientePage />);
    preencherNome("Padaria Duplicada");
    submeter();

    expect(
      await screen.findByText(
        "Já existe cliente com este CPF/CNPJ: Padaria Central"
      )
    ).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(1);
    expect(estado.push).toHaveLength(0);
  });

  it("sem sessão avisa para logar de novo e nem chama a API", async () => {
    estado.token = null;
    render(<NovoClientePage />);
    preencherNome();
    submeter();
    expect(
      await screen.findByText("Sessão expirada. Faça login novamente.")
    ).toBeTruthy();
    expect(chamadas("/api/clientes")).toHaveLength(0);
  });

  it("enquanto salva o botão vira 'Salvando...' e desativa os demais", async () => {
    let liberar: (value?: unknown) => void = () => {};
    const pendente = new Promise((r) => (liberar = r));
    const lento = vi.fn(async (url: any) => {
      if (String(url).includes("/api/clientes")) {
        await pendente;
        return { ok: true, status: 201, json: async () => estado.respostaClientes.json };
      }
      return { ok: true, status: 200, json: async () => ({ vendedores: [] }) };
    });
    vi.stubGlobal("fetch", lento);
    estado.fetch = lento;

    render(<NovoClientePage />);
    preencherNome();
    submeter();
    await waitFor(() => {
      const botao = screen.getByRole("button", { name: /Salvando/i }) as HTMLButtonElement;
      expect(botao.disabled).toBe(true);
    });
    expect(
      (screen.getByRole("button", { name: /^Cancelar$/i }) as HTMLButtonElement).disabled
    ).toBe(true);
    liberar();
    await waitFor(() => expect(estado.push).toHaveLength(1));
  });
});
