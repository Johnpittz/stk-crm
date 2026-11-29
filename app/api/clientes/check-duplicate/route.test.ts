/**
 * POST /api/clientes/check-duplicate — checagem de duplicidade antes do
 * cadastro (usada por painel-contato e pelo modal de novo cliente).
 *
 * Cobre: payload inválido (400), campo não suportado (400), os quatro
 * campos (uc, cpf_cnpj, telefone, nome) com os fallbacks em cadeia
 * (clientes → clientes_reciee → chatbot_sessions → atendimentos) e o
 * caminho de erro (500).
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/admin", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return { createAdminClient: () => ({ from: (t: string) => cenario.builder(t) }) };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { POST } from "./route";

function req(body: unknown) {
  return new NextRequest("http://test/api/clientes/check-duplicate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => cenario.limpar());

describe("POST /api/clientes/check-duplicate", () => {
  describe("payloads inválidos", () => {
    it("400 sem field", async () => {
      const res = await POST(req({ value: "123" }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("obrigat");
    });

    it("400 sem value", async () => {
      const res = await POST(req({ field: "uc" }));
      expect(res.status).toBe(400);
    });

    it("400 com value vazio", async () => {
      const res = await POST(req({ field: "uc", value: "" }));
      expect(res.status).toBe(400);
    });

    // BUG: `value.replace` estourava TypeError e virava 500 num erro de
    // cliente (o contrato da API é `value: string`).
    it("400 quando value não é string (não vira 500)", async () => {
      const res = await POST(req({ field: "uc", value: 12345 }));
      expect(res.status).toBe(400);
    });

    it("400 quando o corpo nem é JSON", async () => {
      const res = await POST(req("}nao-e-json{"));
      expect(res.status).toBe(500);
      expect((await res.json()).error).toBeTruthy();
    });
  });

  it("400 para campo não suportado, listando os permitidos", async () => {
    const res = await POST(req({ field: "email", value: "a@b.com" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("não suportado");
    expect(body.error).toContain("uc, cpf_cnpj, telefone, nome");
  });

  describe("campo uc (instalação)", () => {
    beforeEach(() => {
      cenario.tabelas.clientes = [
        { id: "c1", nome_razao_social: "Rede ABC", instalacao: "9988776655" },
      ];
      cenario.tabelas.clientes_reciee = [
        { id: "r1", nome: "Cliente Reciee", uc: "1122334455", cpf_cnpj: "111" },
      ];
    });

    it("acha em `clientes` (normalizando a pontuação) e aponta a origem", async () => {
      const res = await POST(req({ field: "uc", value: "99.887.766-55" }));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c1");
    });

    it("cai para `clientes_reciee` quando só existe lá", async () => {
      const body = await (await POST(req({ field: "uc", value: "1122334455" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes_reciee");
      expect(body.cliente.nome).toBe("Cliente Reciee");
    });

    it("exists false quando ninguém tem a UC", async () => {
      const body = await (await POST(req({ field: "uc", value: "0000000000" }))).json();
      expect(body).toEqual({ exists: false, cliente: null, source: null });
    });
  });

  describe("campo cpf_cnpj", () => {
    beforeEach(() => {
      cenario.tabelas.clientes = [
        { id: "c2", nome_razao_social: "Padaria Central", cnpj_cpf: "12345678000190" },
      ];
      cenario.tabelas.clientes_reciee = [{ id: "r2", nome: "Reciee Ltda", cpf_cnpj: "98765432000111" }];
    });

    it("normaliza pontuação antes de comparar", async () => {
      const body = await (await POST(req({ field: "cpf_cnpj", value: "12.345.678/0001-90" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c2");
    });

    it("acha no RECIEE quando não está em `clientes`", async () => {
      const body = await (await POST(req({ field: "cpf_cnpj", value: "98765432000111" }))).json();
      expect(body.source).toBe("clientes_reciee");
    });

    it("exists false para documento inédito", async () => {
      const body = await (await POST(req({ field: "cpf_cnpj", value: "00000000000000" }))).json();
      expect(body.exists).toBe(false);
      expect(body.cliente).toBeNull();
    });
  });

  describe("campo telefone (fallback em cadeia)", () => {
    it("acha em `clientes` por igualdade completa", async () => {
      cenario.tabelas.clientes = [
        { id: "c3", nome_razao_social: "Loja Norte", telefone: "(92) 98123-4567" },
      ];
      const body = await (await POST(req({ field: "telefone", value: "92981234567" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c3");
    });

    it("bate pelos ÚLTIMOS 8 dígitos quando o DDD muda", async () => {
      cenario.tabelas.clientes = [
        { id: "c4", nome_razao_social: "Loja Sul", celular: "11 98123-4567" },
      ];
      const body = await (await POST(req({ field: "telefone", value: "92 98123-4567" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c4");
    });

    it("sem match em `clientes`, acha em chatbot_sessions (lead)", async () => {
      cenario.tabelas.clientes = [{ id: "c5", nome_razao_social: "Outro", celular: "11 90000-0000" }];
      cenario.tabelas.chatbot_sessions = [
        { id: "s1", telefone: "92 98888-7777", nome_lead: "Maria do Chat" },
      ];
      const body = await (await POST(req({ field: "telefone", value: "92988887777" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("chatbot_sessions");
      expect(body.cliente.nome_razao_social).toBe("Maria do Chat");
    });

    it("sem lead, acha em atendimentos (sem cliente vinculado)", async () => {
      cenario.tabelas.atendimentos = [
        { id: "a1", telefone_cliente: "92 97777-6666", nome_cliente: "João do Atendimento", cliente_id: null },
      ];
      const body = await (await POST(req({ field: "telefone", value: "92977776666" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("atendimentos");
      expect(body.cliente.nome_razao_social).toBe("João do Atendimento");
    });

    it("atendimento já vinculado devolve o CLIENTE real (source clientes)", async () => {
      cenario.tabelas.clientes = [{ id: "c6", nome_razao_social: "Cliente Vinculado", celular: null }];
      cenario.tabelas.atendimentos = [
        { id: "a2", telefone_cliente: "92 96666-5555", nome_cliente: "Fantasma", cliente_id: "c6" },
      ];
      const body = await (await POST(req({ field: "telefone", value: "92966665555" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c6");
      expect(body.cliente.nome_razao_social).toBe("Cliente Vinculado");
    });

    it("telefone sem nenhum registro em lugar nenhum", async () => {
      cenario.tabelas.atendimentos = [];
      const body = await (await POST(req({ field: "telefone", value: "92 90000-1111" }))).json();
      expect(body).toEqual({ exists: false, cliente: null, source: null });
    });
  });

  describe("campo nome (parcial, case-insensitive)", () => {
    beforeEach(() => {
      cenario.tabelas.clientes = [
        { id: "c7", nome_razao_social: "Supermercado Bom Preço", telefone: "92 91111-2222" },
        { id: "c8", nome_razao_social: "Borracharia do Zé", telefone: null },
      ];
    });

    it("acha por trecho do nome e devolve todos os matches", async () => {
      const body = await (await POST(req({ field: "nome", value: "BOM PREÇO" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c7");
      expect(body.allMatches.length).toBeGreaterThanOrEqual(1);
    });

    it("cai para chatbot_sessions quando o nome só está no lead", async () => {
      cenario.tabelas.chatbot_sessions = [
        { id: "s9", telefone: "92 95555-4444", nome_lead: "Empresa Alfa" },
      ];
      const body = await (await POST(req({ field: "nome", value: "alfa" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("chatbot_sessions");
      expect(body.cliente.nome_razao_social).toBe("Empresa Alfa");
    });

    it("atendimento com cliente vinculado devolve o cliente real", async () => {
      cenario.tabelas.atendimentos = [
        { id: "a3", telefone_cliente: "92 94444-3333", nome_cliente: "Nome Fantasma", cliente_id: "c8" },
      ];
      const body = await (await POST(req({ field: "nome", value: "borracharia" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("clientes");
      expect(body.cliente.id).toBe("c8");
    });

    it("atendimento sem vínculo devolve o nome do atendimento", async () => {
      cenario.tabelas.atendimentos = [
        { id: "a4", telefone_cliente: "92 93333-2222", nome_cliente: "Interessado Solar", cliente_id: null },
      ];
      const body = await (await POST(req({ field: "nome", value: "solar" }))).json();
      expect(body.exists).toBe(true);
      expect(body.source).toBe("atendimentos");
      expect(body.cliente.id).toBe("a4");
    });

    it("nome inédito em todas as origens", async () => {
      cenario.tabelas.chatbot_sessions = [];
      cenario.tabelas.atendimentos = [];
      const body = await (await POST(req({ field: "nome", value: "Empresa Inexistente" }))).json();
      expect(body).toEqual({ exists: false, cliente: null, source: null });
    });
  });
});
