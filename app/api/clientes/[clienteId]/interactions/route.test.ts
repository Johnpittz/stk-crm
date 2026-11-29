/**
 * Rotas de interações do cliente (GET/POST/DELETE) — usadas pela aba de
 * interações do cliente. O Supabase aqui é o cliente de SERVIÇO criado
 * direto por `@supabase/supabase-js` (não passa pelos helpers `@/lib/supabase/*`),
 * então o mock é no módulo oficial, apontando pro cenário fake.
 */
import { vi, describe, it, expect, beforeEach, beforeAll } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/supabase-js", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    createClient: () => ({
      from: (t: string) => cenario.builder(t),
      auth: {
        getUser: async () => ({
          data: { user: cenario.estado.usuario },
          error: cenario.estado.usuario ? null : new Error("no session"),
        }),
      },
      storage: cenario.storage,
    }),
  };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { GET, POST, DELETE } from "./route";

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
});

const params = { params: { clienteId: "c1" } };

function req(method: string, body?: unknown, url = "http://test/api/clientes/c1/interactions") {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  cenario.limpar();
  cenario.tabelas.client_interactions = [
    {
      id: "i1",
      cliente_id: "c1",
      tipo: "ligacao",
      titulo: "Primeiro contato",
      descricao: "Falou com o proprietário",
      created_at: "2026-10-01T10:00:00.000Z",
    },
    {
      id: "i2",
      cliente_id: "c1",
      tipo: "whatsapp",
      titulo: "Mandou a conta",
      descricao: null,
      created_at: "2026-10-05T10:00:00.000Z",
    },
    {
      id: "i3",
      cliente_id: "OUTRO",
      tipo: "ligacao",
      titulo: "De outro cliente",
      descricao: null,
      created_at: "2026-10-06T10:00:00.000Z",
    },
  ];
});

describe("GET /api/clientes/[clienteId]/interactions", () => {
  it("lista só as interações do cliente, da mais nova para a mais antiga", async () => {
    const res = await GET(req("GET"), params);
    expect(res.status).toBe(200);
    const { interacoes } = await res.json();
    expect(interacoes.map((i: any) => i.id)).toEqual(["i2", "i1"]);
    expect(interacoes[0].tipo).toBe("whatsapp");
  });

  it("sem interações devolve lista vazia (não erro)", async () => {
    cenario.tabelas.client_interactions = [];
    const res = await GET(req("GET"), params);
    expect(res.status).toBe(200);
    expect((await res.json()).interacoes).toEqual([]);
  });

  it("500 quando o banco falha", async () => {
    cenario.estado.tabelaQuebrada = "client_interactions";
    const res = await GET(req("GET"), params);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBeTruthy();
    cenario.estado.tabelaQuebrada = null;
  });
});

describe("POST /api/clientes/[clienteId]/interactions", () => {
  it("cria a interação com defaults (status ativo, dados {}) e devolve a linha", async () => {
    const res = await POST(req("POST", { tipo: "reuniao", titulo: "Visita técnica" }), params);
    expect(res.status).toBe(200);
    const { interacao } = await res.json();
    expect(interacao.cliente_id).toBe("c1");
    expect(interacao.tipo).toBe("reuniao");
    expect(interacao.status).toBe("ativo");
    expect(interacao.dados).toEqual({});
    expect(cenario.tabelas.client_interactions).toHaveLength(4);
  });

  it("grava descricao, dados e status enviados", async () => {
    const res = await POST(
      req("POST", {
        tipo: "email",
        titulo: "Proposta enviada",
        descricao: "mandou PDF",
        dados: { valor: 1200 },
        status: "pendente",
      }),
      params
    );
    const { interacao } = await res.json();
    expect(interacao.descricao).toBe("mandou PDF");
    expect(interacao.dados).toEqual({ valor: 1200 });
    expect(interacao.status).toBe("pendente");
  });

  it("400 sem tipo", async () => {
    const res = await POST(req("POST", { titulo: "Só título" }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("tipo e titulo");
    expect(cenario.tabelas.client_interactions).toHaveLength(3);
  });

  it("400 sem titulo", async () => {
    const res = await POST(req("POST", { tipo: "ligacao" }), params);
    expect(res.status).toBe(400);
  });

  it("500 quando o insert falha", async () => {
    cenario.estado.tabelaQuebrada = "client_interactions";
    const res = await POST(req("POST", { tipo: "ligacao", titulo: "X" }), params);
    expect(res.status).toBe(500);
    cenario.estado.tabelaQuebrada = null;
  });
});

describe("DELETE /api/clientes/[clienteId]/interactions", () => {
  it("400 sem o id na query", async () => {
    const url = "http://test/api/clientes/c1/interactions";
    const res = await DELETE(req("DELETE", undefined, url), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("id");
    expect(cenario.tabelas.client_interactions).toHaveLength(3);
  });

  it("apaga a interação e confirma", async () => {
    const url = "http://test/api/clientes/c1/interactions?id=i1";
    const res = await DELETE(req("DELETE", undefined, url), params);
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(cenario.tabelas.client_interactions.map((i: any) => i.id)).toEqual(["i2", "i3"]);
  });

  it("500 quando o delete falha", async () => {
    cenario.estado.tabelaQuebrada = "client_interactions";
    const url = "http://test/api/clientes/c1/interactions?id=i1";
    const res = await DELETE(req("DELETE", undefined, url), params);
    expect(res.status).toBe(500);
    cenario.estado.tabelaQuebrada = null;
  });
});
