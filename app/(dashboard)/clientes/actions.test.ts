/**
 * app/(dashboard)/clientes/actions.ts — server action `criarCliente`
 * (a aba "novo cliente" usa a própria função; esta action é o endpoint
 * server-side exportado do módulo CLIENTES).
 *
 * Cobre: autenticação, validação dos campos obrigatórios, payload
 * (opcionais vazios viram null, vendedor = usuário logado), revalidatePath
 * e o retorno de falha do Supabase.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const revalidacoes = vi.hoisted(() => [] as string[]);

vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => {
    revalidacoes.push(path);
  },
}));

vi.mock("@/lib/supabase/server", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    // `criarCliente` chama createClient() SEM await — precisa ser síncrono
    createClient: () => ({
      auth: {
        getUser: async () => ({
          data: { user: cenario.estado.usuario },
          error: cenario.estado.usuario ? null : new Error("no session"),
        }),
      },
      from: (t: string) => cenario.builder(t),
    }),
  };
});

vi.mock("@/lib/supabase/admin", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return { createAdminClient: () => ({ from: (t: string) => cenario.builder(t) }) };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { criarCliente } from "./actions";

function form(pares: Record<string, string | null>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(pares)) {
    if (v !== null) fd.set(k, v);
  }
  return fd;
}

const COMPLETO: Record<string, string | null> = {
  nome_razao_social: "Rede ABC",
  cpf_cnpj: "12.345.678/0001-90",
  telefone: "(11) 3000-0000",
  email: "contato@abc.com",
  cidade: "São Paulo",
  estado: "SP",
  status: "ativo",
  tipo: "PF",
};

beforeEach(() => {
  cenario.limpar();
  cenario.estado.usuario = { id: "u1", email: "joao@stk.com" };
  cenario.tabelas.clientes = [];
  revalidacoes.length = 0;
});

describe("criarCliente — autenticação", () => {
  it("usuário não logado devolve erro e não toca no banco", async () => {
    cenario.estado.usuario = null;

    const res = await criarCliente(form(COMPLETO));

    expect(res).toEqual({ error: "Usuário não autenticado." });
    expect(cenario.tabelas.clientes).toHaveLength(0);
    expect(revalidacoes).toHaveLength(0);
  });
});

describe("criarCliente — validação", () => {
  it("sem nome, tipo ou status devolve a mensagem de obrigatoriedade", async () => {
    const res = await criarCliente(form({ ...COMPLETO, nome_razao_social: null }));

    expect(res).toEqual({ error: "Nome, tipo e status são obrigatórios." });
    expect(cenario.tabelas.clientes).toHaveLength(0);
    expect(revalidacoes).toHaveLength(0);
  });

  it("sem status também é recusado (mesma mensagem)", async () => {
    const res = await criarCliente(form({ ...COMPLETO, status: null }));

    expect(res).toEqual({ error: "Nome, tipo e status são obrigatórios." });
    expect(cenario.tabelas.clientes).toHaveLength(0);
  });

  it("sem tipo também é recusado", async () => {
    const res = await criarCliente(form({ ...COMPLETO, tipo: null }));

    expect(res).toEqual({ error: "Nome, tipo e status são obrigatórios." });
    expect(cenario.tabelas.clientes).toHaveLength(0);
  });

  it("campos opcionais ausentes são gravados como null (não string vazia)", async () => {
    const res = await criarCliente(
      form({
        nome_razao_social: "Rede ABC",
        status: "ativo",
        tipo: "PJ",
      })
    );

    expect(res).toEqual({ success: true });
    const linha = cenario.tabelas.clientes[0];
    expect(linha.cpf_cnpj).toBeNull();
    expect(linha.telefone).toBeNull();
    expect(linha.email).toBeNull();
    expect(linha.cidade).toBeNull();
    expect(linha.estado).toBeNull();
  });
});

describe("criarCliente — sucesso", () => {
  it("cria o cliente com os campos enviados e o vendedor = usuário logado", async () => {
    const res = await criarCliente(form(COMPLETO));

    expect(res).toEqual({ success: true });
    expect(cenario.tabelas.clientes).toHaveLength(1);

    const linha = cenario.tabelas.clientes[0];
    expect(linha).toMatchObject({
      nome_razao_social: "Rede ABC",
      cpf_cnpj: "12.345.678/0001-90",
      telefone: "(11) 3000-0000",
      email: "contato@abc.com",
      cidade: "São Paulo",
      estado: "SP",
      status: "ativo",
      tipo: "PF",
      vendedor_responsavel_id: "u1",
    });
    expect(linha.id).toBeTruthy();
  });

  it("revalida a rota /clientes para a lista refletir a criação", async () => {
    await criarCliente(form(COMPLETO));

    expect(revalidacoes).toEqual(["/clientes"]);
  });
});

describe("criarCliente — falha do Supabase", () => {
  it("devolve a mensagem do erro e NÃO revalida a rota", async () => {
    cenario.estado.erroSimulado = {
      tabela: "clientes",
      operacao: "insert",
      error: { message: "chave duplicada em clientes_cpf_cnpj_key", code: "23505" },
    };

    const res = await criarCliente(form(COMPLETO));

    expect(res).toEqual({ error: "chave duplicada em clientes_cpf_cnpj_key" });
    expect(revalidacoes).toHaveLength(0);
    expect(cenario.tabelas.clientes).toHaveLength(0);
  });

  it("tabela inexistente (migration não aplicada) também vira { error } e não exceção", async () => {
    cenario.estado.tabelaQuebrada = "clientes";

    const res = await criarCliente(form(COMPLETO));

    expect(res.error).toContain('relation "public.clientes" does not exist');
    expect(revalidacoes).toHaveLength(0);
  });
});
