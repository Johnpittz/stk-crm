/**
 * 06/10 — POST /api/clientes: criação com os campos novos (contato/
 * proprietário) + TRILHA de auditoria `cliente_auditoria` (log de criação,
 * só admin vê a leitura — ver /api/clientes/log).
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/admin", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return { createAdminClient: () => ({ from: (t: string) => cenario.builder(t) }) };
});
vi.mock("@/lib/supabase/server", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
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

import { cenario } from "@/lib/testes/supabase-fake";
import { POST } from "./route";

function req(body: any) {
  return new NextRequest("http://test/api/clientes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => cenario.limpar());

describe("POST /api/clientes — criação + log", () => {
  it("cria com os campos novos e grava a trilha de CRIAÇÃO", async () => {
    cenario.estado.usuario = { id: "u1", email: "joao@stk.com" };

    const res = await POST(
      req({
        nome_razao_social: "Rede ABC",
        nome_contato: "Ana Souza",
        cargo_contato: "Diretora",
        cpf_proprietario: "12345678900",
        data_nascimento_proprietario: "1980-05-20",
        email: "ana@abc.com",
      })
    );

    expect(res.status).toBe(201);
    const { cliente } = await res.json();
    const linha = cenario.tabelas.clientes[0];
    expect(linha.nome_contato).toBe("Ana Souza");
    expect(linha.data_nascimento_proprietario).toBe("1980-05-20");

    const logs = cenario.tabelas.cliente_auditoria ?? [];
    expect(logs).toHaveLength(1);
    expect(logs[0].acao).toBe("criado");
    expect(logs[0].cliente_id).toBe(cliente.id);
    expect(logs[0].cliente_nome).toBe("Rede ABC");
    expect(logs[0].usuario_email).toBe("joao@stk.com");
    expect(logs[0].campos).toContain("nome_contato");
  });

  it("sem sessão o log é gravado assim mesmo (usuario nulo)", async () => {
    cenario.estado.usuario = null;
    const res = await POST(req({ nome_razao_social: "Sem Sessão Ltda" }));
    expect(res.status).toBe(201);
    const logs = cenario.tabelas.cliente_auditoria ?? [];
    expect(logs).toHaveLength(1);
    expect(logs[0].usuario_email).toBeNull();
    expect(logs[0].usuario_id).toBeNull();
  });

  it("sem nome continua 400 e NÃO grava trilha", async () => {
    const res = await POST(req({ email: "x@y.com" }));
    expect(res.status).toBe(400);
    expect(cenario.tabelas.cliente_auditoria ?? []).toHaveLength(0);
  });

  it("grava o VÍNCULO de origem do vendedor (garantia do João)", async () => {
    cenario.estado.usuario = { id: "u1", email: "joao@stk.com" };
    const res = await POST(
      req({
        nome_razao_social: "Cliente Vinculado",
        origem_tipo: "vendedor",
        origem_subtipo: "interno",
        vendedor_responsavel_id: "ven-9",
      })
    );
    expect(res.status).toBe(201);
    const linha = cenario.tabelas.clientes[0];
    expect(linha.origem_tipo).toBe("vendedor");
    expect(linha.origem_subtipo).toBe("interno");
    expect(linha.vendedor_responsavel_id).toBe("ven-9");
  });
});

/**
 * 28/11 — GUARDA DE DUPLICIDADE (medido em produção: dois clientes com o
 * MESMO CNPJ criados 13s aparte). O POST não tinha nenhuma checagem antes
 * do .insert(). Aqui vale a MESMA régua do /api/clientes/check-duplicate:
 * compara só os dígitos do CPF/CNPJ (máscara fora), dos dois lados.
 */
describe("POST /api/clientes — guarda de duplicidade (409)", () => {
  it("segundo POST com o MESMO documento responde 409 e NÃO insere de novo", async () => {
    const primeiro = await POST(
      req({ nome_razao_social: "Padaria Central", cpf_cnpj: "11222333000181" })
    );
    expect(primeiro.status).toBe(201);
    expect(cenario.tabelas.clientes).toHaveLength(1);

    const segundo = await POST(
      req({ nome_razao_social: "Outra Razão Social", cpf_cnpj: "11222333000181" })
    );
    expect(segundo.status).toBe(409);
    // nada foi gravado: a guarda roda ANTES do insert
    expect(cenario.tabelas.clientes).toHaveLength(1);
    // a primeira criação continua 201 (acima) e a trilha não é gravada
    expect(cenario.tabelas.cliente_auditoria ?? []).toHaveLength(1);
  });

  it("a mensagem é legível e aponta o cliente conflitante", async () => {
    await POST(
      req({ nome_razao_social: "Padaria Central", cpf_cnpj: "11222333000181" })
    );
    const res = await POST(
      req({ nome_razao_social: "Duplicada Ltda", cpf_cnpj: "11222333000181" })
    );
    const body = await res.json();
    expect(body.error).toContain("Já existe cliente com este CPF/CNPJ");
    expect(body.error).toContain("Padaria Central");
    expect(body.clienteNome).toBe("Padaria Central");
    expect(body.clienteId).toBe(cenario.tabelas.clientes[0].id);
  });

  it("conflito por MÁSCARA divergente: linha salva com máscara, POST sem pontuação", async () => {
    cenario.tabelas.clientes = [
      { id: "c1", nome_razao_social: "Loja Norte", cnpj_cpf: "11.222.333/0001-81" },
    ];
    const res = await POST(
      req({ nome_razao_social: "Nova Loja Norte", cpf_cnpj: "11222333000181" })
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("Loja Norte");
    expect(cenario.tabelas.clientes).toHaveLength(1);
  });

  it("conflito inverso: linha salva sem máscara, POST com máscara", async () => {
    cenario.tabelas.clientes = [
      { id: "c2", nome_razao_social: "Loja Sul", cnpj_cpf: "11222333000181" },
    ];
    const res = await POST(
      req({ nome_razao_social: "Cópia Loja Sul", cpf_cnpj: "11.222.333/0001-81" })
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Loja Sul");
    expect(cenario.tabelas.clientes).toHaveLength(1);
  });

  it("cliente SEM documento nunca é bloqueado (dois POSTs seguem 201)", async () => {
    const a = await POST(req({ nome_razao_social: "Sem Doc Um" }));
    const b = await POST(req({ nome_razao_social: "Sem Doc Dois" }));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(cenario.tabelas.clientes).toHaveLength(2);
  });

  it("documento diferente não é bloqueado", async () => {
    await POST(
      req({ nome_razao_social: "Empresa A", cpf_cnpj: "11222333000181" })
    );
    const res = await POST(
      req({ nome_razao_social: "Empresa B", cpf_cnpj: "11222333000199" })
    );
    expect(res.status).toBe(201);
    expect(cenario.tabelas.clientes).toHaveLength(2);
  });

  it("documento que só existe em clientes_reciee também conta como duplicidade", async () => {
    // mesma cascata do check-duplicate (clientes → clientes_reciee)
    cenario.tabelas.clientes_reciee = [
      { id: "r1", nome: "Reciee Ltda", cpf_cnpj: "98765432000111" },
    ];
    const res = await POST(
      req({ nome_razao_social: "Importada Ltda", cpf_cnpj: "98.765.432/0001-11" })
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Reciee Ltda");
    expect(cenario.tabelas.clientes).toHaveLength(0);
  });
});
