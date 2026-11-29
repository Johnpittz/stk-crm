// @vitest-environment jsdom
/**
 * ModalNovoCliente — abre/fecha, valida a ORIGEM (vendedor/parceiro),
 * trata sessão expirada e o erro da API, e monta o payload salvo.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

// jsdom não tem o que o Radix Select/dialogo usam
class Observador {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(window as any).Observador = Observador;
(globalThis as any).ResizeObserver = Observador;
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};
Element.prototype.scrollIntoView = () => {};

const estado = vi.hoisted(() => ({
  token: "tok-123" as string | null,
  refresh: [] as string[],
  respostaClientes: { status: 201, json: { cliente: { id: "c9" } } } as { status: number; json: any },
  vendedores: { status: 200, json: { vendedores: [{ id: "ven-1", nome_completo: "João Silva" }] } },
  fetch: null as ReturnType<typeof vi.fn> | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => estado.refresh.push("refresh") }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: estado.token ? { access_token: estado.token } : null },
      }),
    },
  }),
}));

import { ModalNovoCliente } from "./modal-novo-cliente";

function instalarFetch() {
  const fn = vi.fn(async (url: any, init: any = {}) => {
    const alvo = String(url);
    if (alvo.includes("/api/vendedores")) {
      return { ok: estado.vendedores.status < 400, status: estado.vendedores.status, json: async () => estado.vendedores.json };
    }
    return {
      ok: estado.respostaClientes.status < 400,
      status: estado.respostaClientes.status,
      json: async () => estado.respostaClientes.json,
    };
  });
  estado.fetch = fn;
  vi.stubGlobal("fetch", fn);
  return fn;
}

function chamadas(fn: any, url: string) {
  return fn.mock.calls.filter((c: any[]) => String(c[0]).includes(url));
}

function abrir() {
  render(<ModalNovoCliente />);
  fireEvent.click(screen.getByRole("button", { name: /Novo Cliente/i }));
}

async function aguardarVendedores() {
  await waitFor(() => expect(chamadas(estado.fetch, "/api/vendedores").length).toBeGreaterThan(0));
}

function preencherNome(nome = "Rede ABC Ltda") {
  fireEvent.change(screen.getByLabelText(/Nome \/ Razão Social/i), { target: { value: nome } });
}

beforeEach(() => {
  estado.token = "tok-123";
  estado.refresh = [];
  estado.respostaClientes = { status: 201, json: { cliente: { id: "c9" } } };
  estado.vendedores = { status: 200, json: { vendedores: [{ id: "ven-1", nome_completo: "João Silva" }] } };
  instalarFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ModalNovoCliente — abrir/fechar e origem", () => {
  it("abre pelo botão, mostra título/descrição e busca a lista de vendedores", async () => {
    abrir();
    expect(screen.getByText("Cadastrar Novo Cliente")).toBeTruthy();
    expect(screen.getByText(/Preencha os dados do cliente/i)).toBeTruthy();
    await aguardarVendedores();
    expect(chamadas(estado.fetch, "/api/vendedores")).toHaveLength(1);
  });

  it("Cancela fecha o modal sem salvar", () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Cancelar/i }));
    expect(screen.queryByText("Cadastrar Novo Cliente")).toBeNull();
    expect(chamadas(estado.fetch, "/api/clientes")).toHaveLength(0);
  });

  it("origem vendedor sem escolher o vendedor bloqueia o envio", async () => {
    abrir();
    await aguardarVendedores();
    preencherNome();
    // clicar em "Vendedor" já nasce com subtipo Interno (mesma regra das telas)
    fireEvent.click(screen.getByLabelText("Vendedor"));
    expect(screen.getByLabelText("Interno")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() =>
      expect(screen.getByText(/Escolha o vendedor que ficará com o cliente/i)).toBeTruthy()
    );
    expect(chamadas(estado.fetch, "/api/clientes")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Salvar Cliente/i })).toBeTruthy();
  });

  it("origem parceiro com subtipo mas sem nome bloqueia o envio", async () => {
    abrir();
    await aguardarVendedores();
    preencherNome();
    fireEvent.click(screen.getByLabelText("Parceiro"));
    fireEvent.click(screen.getByLabelText("Comercial"));
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() =>
      expect(screen.getByText("Digite o nome do parceiro.")).toBeTruthy()
    );
    expect(chamadas(estado.fetch, "/api/clientes")).toHaveLength(0);
  });
});

describe("ModalNovoCliente — sessão e erros da API", () => {
  it("sem sessão: avisa para logar de novo e NÃO chama a API", async () => {
    estado.token = null;
    abrir();
    preencherNome();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() =>
      expect(screen.getByText(/Sessão expirada\. Faça login novamente\./)).toBeTruthy()
    );
    expect(chamadas(estado.fetch, "/api/clientes")).toHaveLength(0);
    expect(screen.getByText("Cadastrar Novo Cliente")).toBeTruthy();
  });

  it("API recusa (409): mostra o erro dela e mantém o modal aberto", async () => {
    estado.respostaClientes = {
      status: 409,
      json: { error: "Já existe cliente com este CNPJ" },
    };
    abrir();
    preencherNome();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() =>
      expect(screen.getByText("Já existe cliente com este CNPJ")).toBeTruthy()
    );
    expect(screen.getByText("Cadastrar Novo Cliente")).toBeTruthy();
    expect(estado.refresh).toHaveLength(0);
  });

  it("erro sem mensagem: cai no texto padrão e volta o botão para Salvar", async () => {
    estado.respostaClientes = { status: 500, json: {} };
    abrir();
    preencherNome();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() =>
      expect(screen.getByText("Erro ao salvar cliente.")).toBeTruthy()
    );
    expect(screen.getByRole("button", { name: /Salvar Cliente/i })).toBeTruthy();
    expect(screen.queryByText(/Salvando/i)).toBeNull();
  });
});

describe("ModalNovoCliente — select de vendedores, loading e save", () => {
  it("o select de vendedor abre com a lista vinda da API", async () => {
    abrir();
    await aguardarVendedores();
    fireEvent.click(screen.getByLabelText("Vendedor"));

    const gatilho = screen
      .getAllByRole("combobox")
      .find((el) => (el.textContent || "").includes("Escolha o vendedor"))!;
    expect(gatilho).toBeTruthy();
    fireEvent.keyDown(gatilho, { key: "ArrowDown" });
    const encontrados = await screen.findAllByText("João Silva");
    expect(encontrados.length).toBeGreaterThan(0);

    // clicar na opção marca o vendedor no gatilho
    const opcao = encontrados.find((el) => el.closest('[role="option"]'))!;
    expect(opcao).toBeTruthy();
    fireEvent.click(opcao);
    expect(gatilho.textContent).toContain("João Silva");
  });

  it("salva com origem parceiro: payload completo, fecha e dá refresh", async () => {
    abrir();
    await aguardarVendedores();
    preencherNome("Padaria Central");
    fireEvent.change(screen.getByLabelText(/CNPJ \/ CPF/i), {
      target: { value: "12.345.678/0001-90" },
    });
    fireEvent.change(screen.getByLabelText(/^E-mail/i), {
      target: { value: "contato@padaria.com" },
    });
    fireEvent.click(screen.getByLabelText("Parceiro"));
    fireEvent.click(screen.getByLabelText("Comercial"));
    fireEvent.change(screen.getByPlaceholderText("Nome do parceiro"), {
      target: { value: "Parceiro X" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() => expect(screen.queryByText("Cadastrar Novo Cliente")).toBeNull());
    expect(estado.refresh).toEqual(["refresh"]);

    const [, init] = chamadas(estado.fetch, "/api/clientes")[0];
    const body = JSON.parse(init.body);
    expect(body.nome_razao_social).toBe("Padaria Central");
    expect(body.cpf_cnpj).toBe("12.345.678/0001-90");
    expect(body.tipo).toBe("pj");
    expect(body.status).toBe("ativo");
    expect(body.email).toBe("contato@padaria.com");
    expect(body.origem_tipo).toBe("parceiro");
    expect(body.origem_subtipo).toBe("comercial");
    expect(body.origem_indicacao_nome).toBe("Parceiro X");
    expect(body.origem_lead).toBe("parceiro");
    expect(body.vendedor_responsavel_id).toBeNull();
    expect(init.headers.Authorization).toBe(String.fromCharCode(66) + "earer tok-123");
  });

  it("enquanto salva o botão fica 'Salvando...' e desativado (inclusive Cancelar)", async () => {
    let liberar: () => void = () => {};
    const pendente = new Promise<void>((r) => (liberar = r));
    const lento = vi.fn(async (url: any) => {
      if (String(url).includes("/api/vendedores")) {
        return { ok: true, status: 200, json: async () => ({ vendedores: [] }) };
      }
      await pendente;
      return { ok: true, status: 201, json: async () => ({ cliente: { id: "c9" } }) };
    });
    estado.fetch = lento;
    vi.stubGlobal("fetch", lento);

    abrir();
    preencherNome();
    fireEvent.click(screen.getByRole("button", { name: /Salvar Cliente/i }));

    await waitFor(() => {
      const botao = screen.getByRole("button", { name: /Salvando/i }) as HTMLButtonElement;
      expect(botao.disabled).toBe(true);
    });
    expect((screen.getByRole("button", { name: /Cancelar/i }) as HTMLButtonElement).disabled).toBe(true);

    liberar();
    await waitFor(() => expect(screen.queryByText("Cadastrar Novo Cliente")).toBeNull());
  });
});
