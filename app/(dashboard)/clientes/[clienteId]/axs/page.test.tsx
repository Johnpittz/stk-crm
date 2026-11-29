// @vitest-environment jsdom
/**
 * /clientes/[clienteId]/axs — aba de integração AXS do cliente.
 *
 * Cobre: estados de loading/404, exibição do cartão AXS (com e sem cartão),
 * a lista de propostas sincronizadas (com o estado vazio), o formulário de
 * sincronização (validação de email/senha, loading do botão, sucesso,
 * erro da API e erro de rede) e a navegação de volta.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const estado = vi.hoisted(() => ({
  push: [] as string[],
  clientes: [] as any[],
  propostas: [] as any[],
  sync: { ok: true, status: 200, json: { message: "2 propostas importadas" } } as any,
  syncLancar: null as Error | null,
  syncPendente: null as Promise<void> | null,
  syncChamadas: 0,
  proposalsChamadas: 0,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ clienteId: "c1" }),
  useRouter: () => ({
    push: (p: string) => estado.push.push(p),
    back: () => {},
    refresh: () => {},
  }),
}));

import AxSPage from "./page";

let fetchMock: ReturnType<typeof vi.fn>;

function instalarFetch() {
  fetchMock = vi.fn(async (url: any) => {
    const alvo = String(url);
    if (alvo.includes("/api/axs/sync")) {
      estado.syncChamadas += 1;
      if (estado.syncLancar) throw estado.syncLancar;
      if (estado.syncPendente) await estado.syncPendente;
      return {
        ok: estado.sync.ok,
        status: estado.sync.status,
        json: async () => estado.sync.json,
      };
    }
    if (alvo.includes("/api/axs/proposals")) {
      estado.proposalsChamadas += 1;
      return { ok: true, status: 200, json: async () => ({ propostas: estado.propostas }) };
    }
    return { ok: true, status: 200, json: async () => ({ clientes: estado.clientes }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function botaoSincronizar() {
  return screen.getByRole("button", { name: /Sincronizar propostas/ }) as HTMLButtonElement;
}

function preencher(email = "ops@stk.com", senha = "segredo") {
  fireEvent.change(screen.getByPlaceholderText("seu@email.com"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: senha } });
}

beforeEach(() => {
  estado.push.length = 0;
  estado.clientes = [{ id: "c1", nome_razao_social: "Rede ABC" }];
  estado.propostas = [];
  estado.sync = { ok: true, status: 200, json: { message: "2 propostas importadas" } };
  estado.syncLancar = null;
  estado.syncPendente = null;
  estado.syncChamadas = 0;
  estado.proposalsChamadas = 0;
  instalarFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("carga da página", () => {
  it("mostra o estado de carregando antes de resolver a promessa", () => {
    render(<AxSPage />);
    expect(screen.getByText("Carregando integração AXS...")).toBeTruthy();
  });

  it("renderiza a integração com o cartão e o título depois da carga", async () => {
    estado.clientes = [
      {
        id: "c1",
        nome_razao_social: "Rede ABC",
        cpf_cnpj: "12.345.678/0001-90",
        axs_card_id: "AXS-9988",
        axs_status: "ativo",
        axs_mensalidade: 1000.5,
      },
    ];
    render(<AxSPage />);

    expect(await screen.findByText("Integração AXS Energia")).toBeTruthy();
    // cabeçalho: nome · CPF
    expect(screen.getByText("Rede ABC · 12.345.678/0001-90")).toBeTruthy();
    expect(screen.getByText("AXS Conectado")).toBeTruthy();
    expect(screen.getByText("AXS-9988")).toBeTruthy();
    expect(screen.getByText("ativo")).toBeTruthy();
    // mensalidade formatada em pt-BR
    expect(screen.getByText((t) => t.includes("1.000,50"))).toBeTruthy();
    // sem "Sem cartão AXS"
    expect(screen.queryByText("Sem cartão AXS")).toBeNull();
  });

  it("cliente sem cadastro AXS mostra o aviso e o estado 'Sem cartão AXS'", async () => {
    render(<AxSPage />);

    expect(await screen.findByText("Sem cartão AXS")).toBeTruthy();
    expect(
      screen.getByText(/Este cliente ainda não possui cadastro AXS/)
    ).toBeTruthy();
    expect(screen.queryByText("AXS Conectado")).toBeNull();
    expect(screen.queryByText(/Mensalidade/)).toBeNull();
  });

  it("sem cliente em nenhuma fonte: 'Cliente não encontrado' + link de voltar", async () => {
    estado.clientes = [];
    render(<AxSPage />);

    expect(await screen.findByText("Cliente não encontrado")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(estado.push).toEqual(["/clientes"]);
  });
});

describe("propostas sincronizadas", () => {
  it("lista as propostas com card, status, valor e data", async () => {
    estado.propostas = [
      {
        id: "pr1",
        cliente_id: "c1",
        axs_card_id: "AXS-100",
        axs_status: "ativo",
        axs_mensalidade: 250.75,
        created_at: "2026-01-05T10:00:00.000Z",
      },
    ];
    render(<AxSPage />);

    expect(await screen.findByText("Card #AXS-100")).toBeTruthy();
    expect(screen.getByText("ativo")).toBeTruthy();
    expect(screen.getByText((t) => t.includes("250,75"))).toBeTruthy();
    expect(screen.getByText(/Sincronizado em 0?5\/0?1\/2026/)).toBeTruthy();
    expect(screen.queryByText("Nenhuma proposta sincronizada")).toBeNull();
  });

  it("sem propostas mostra o estado vazio", async () => {
    render(<AxSPage />);

    expect(await screen.findByText("Nenhuma proposta sincronizada")).toBeTruthy();
    expect(screen.queryByText(/Card #/)).toBeNull();
  });
});

describe("sincronização", () => {
  it("sem email ou sem senha mostra o aviso e NÃO chama a API", async () => {
    render(<AxSPage />);
    await screen.findByText("Integração AXS Energia");

    fireEvent.click(botaoSincronizar());

    expect(
      await screen.findByText("Email e senha são obrigatórios para sincronizar")
    ).toBeTruthy();
    expect(estado.syncChamadas).toBe(0);
    // continua habilitado para o usuário corrigir
    expect(botaoSincronizar().disabled).toBe(false);
  });

  it("botão fica desativado com 'Sincronizando...' durante o envio e recarrega os dados", async () => {
    let liberar: () => void = () => {};
    estado.syncPendente = new Promise<void>((r) => {
      liberar = r;
    });
    render(<AxSPage />);
    await screen.findByText("Integração AXS Energia");

    preencher();
    fireEvent.click(botaoSincronizar());

    const enviando = (await screen.findByRole("button", {
      name: /Sincronizando/,
    })) as HTMLButtonElement;
    expect(enviando.disabled).toBe(true);
    expect(screen.getByPlaceholderText("seu@email.com")).toBeTruthy();

    liberar();

    expect(await screen.findByText("2 propostas importadas")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Sincronizando/)).toBeNull());
    expect(botaoSincronizar().disabled).toBe(false);
    // recarrega cliente + propostas após o sucesso
    await waitFor(() => expect(estado.proposalsChamadas).toBeGreaterThanOrEqual(2));
  });

  it("sucesso limpa um erro anterior", async () => {
    estado.sync = { ok: false, status: 401, json: { error: "Credenciais inválidas" } };
    render(<AxSPage />);
    await screen.findByText("Integração AXS Energia");

    preencher();
    fireEvent.click(botaoSincronizar());
    expect(await screen.findByText("Credenciais inválidas")).toBeTruthy();

    estado.sync = { ok: true, status: 200, json: { message: "ok" } };
    fireEvent.click(botaoSincronizar());

    expect(await screen.findByText("ok")).toBeTruthy();
    expect(screen.queryByText("Credenciais inválidas")).toBeNull();
  });

  it("resposta não-2xx mostra o erro devolvido pela API", async () => {
    estado.sync = { ok: false, status: 401, json: { error: "Credenciais inválidas" } };
    render(<AxSPage />);
    await screen.findByText("Integração AXS Energia");

    preencher();
    fireEvent.click(botaoSincronizar());

    expect(await screen.findByText("Credenciais inválidas")).toBeTruthy();
    expect(botaoSincronizar().disabled).toBe(false);
  });

  it("falha de rede mostra 'Erro de conexão' e o botão volta a funcionar", async () => {
    estado.syncLancar = new Error("net down");
    render(<AxSPage />);
    await screen.findByText("Integração AXS Energia");

    preencher();
    fireEvent.click(botaoSincronizar());

    expect(
      await screen.findByText("Erro de conexão ao sincronizar com AXS")
    ).toBeTruthy();
    expect(botaoSincronizar().disabled).toBe(false);

    // retry com rede de volta
    estado.syncLancar = null;
    fireEvent.click(botaoSincronizar());
    expect(await screen.findByText("2 propostas importadas")).toBeTruthy();
    expect(screen.queryByText("Erro de conexão ao sincronizar com AXS")).toBeNull();
  });
});
