/**
 * GET/POST/DELETE /api/atendimentos/etiquetas — etiquetas por atendimento
 * (vinculo + vocabulario `todas`). Cobre: autorização (401 nos 3 verbos),
 * validação de body/uuid, happy paths de leitura/vínculo/remoção e as
 * classes de erro do PostgREST (23505 duplicada, 42P01 tabela ausente,
 * 500 genérico).
 *
 * BUG REAL corrigido (TDD): `POST` validava `!etiqueta` ANTES do trim, então
 * `etiqueta: "   "` passava e gravava um rótulo VAZIO no banco (e
 * `etiqueta: 123` derrubava a rota com 500 em `etiqueta.trim()`).
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    createClient: vi.fn(async () => ({
      auth: {
        getUser: async () => ({
          data: { user: cenario.estado.usuario },
          error: cenario.estado.usuario ? null : new Error("no session"),
        }),
      },
    })),
  };
});
vi.mock("@supabase/supabase-js", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return { createClient: () => ({ from: (t: string) => cenario.builder(t) }) };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { GET, POST, DELETE } from "./route";

const UUID = "11111111-2222-3333-4444-555555555555";

function req(url: string, body?: any): NextRequest {
  return new NextRequest(`http://test/api/atendimentos/etiquetas${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function del(url: string): NextRequest {
  return new NextRequest(`http://test/api/atendimentos/etiquetas${url}`, {
    method: "DELETE",
  });
}

beforeEach(() => {
  cenario.limpar();
  cenario.estado.usuario = { id: "u1", email: "joao@stk.com" };
});

describe("GET /api/atendimentos/etiquetas", () => {
  it("401 sem sessão", async () => {
    cenario.estado.usuario = null;
    const res = await GET(req("?todas=true"));
    expect(res.status).toBe(401);
  });

  it("?todas=true devolve o vocabulário SEM rótulos duplicados", async () => {
    cenario.tabelas.atendimento_etiquetas = [
      { atendimento_id: UUID, etiqueta: "pagamento" },
      { atendimento_id: "outro", etiqueta: "pagamento" },
      { atendimento_id: "outro", etiqueta: "urgente" },
    ];

    const res = await GET(req("?todas=true"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.etiquetas).toEqual(["pagamento", "urgente"]);
  });

  it("?todos=true devolve o mapa atendimento → rótulos", async () => {
    cenario.tabelas.atendimento_etiquetas = [
      { atendimento_id: UUID, etiqueta: "pagamento" },
      { atendimento_id: UUID, etiqueta: "urgente" },
      { atendimento_id: "outro", etiqueta: "urgente" },
    ];

    const json = await (await GET(req("?todos=true"))).json();

    expect(json.mapa).toEqual({
      [UUID]: ["pagamento", "urgente"],
      outro: ["urgente"],
    });
  });

  it("com atendimento_id devolve só as etiquetas dele (ordenadas)", async () => {
    cenario.tabelas.atendimento_etiquetas = [
      { atendimento_id: UUID, etiqueta: "zeta", created_at: "2026-01-01T00:00:00.000Z" },
      { atendimento_id: UUID, etiqueta: "alfa", created_at: "2026-01-02T00:00:00.000Z" },
      { atendimento_id: "outro", etiqueta: "ignorada", created_at: "2026-01-03T00:00:00.000Z" },
    ];

    const json = await (await GET(req(`?atendimento_id=${UUID}`))).json();

    expect(json.etiquetas).toEqual([
      expect.objectContaining({ etiqueta: "zeta" }),
      expect.objectContaining({ etiqueta: "alfa" }),
    ]);
  });

  it("400 sem parâmetros (sem `todas`/`todos` nem atendimento_id)", async () => {
    const res = await GET(req(""));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("atendimento_id");
  });

  it("atendimento_id não-uuid não derruba o GET: devolve lista vazia", async () => {
    const res = await GET(req("?atendimento_id=nao-e-uuid"));
    expect(res.status).toBe(200);
    expect((await res.json()).etiquetas).toEqual([]);
  });

  it("tabela inexistente (42P01) vira WARNING 200 — a rota é tolerante", async () => {
    cenario.estado.tabelaQuebrada = "atendimento_etiquetas";

    const res = await GET(req("?todas=true"));

    expect(res.status).toBe(200);
    expect((await res.json()).etiquetas).toEqual([]);
  });

  it("erro de banco genérico vira 500", async () => {
    cenario.estado.erroSimulado = {
      tabela: "atendimento_etiquetas",
      operacao: "select",
      error: { message: "connection lost", code: "XX000" },
    };

    const res = await GET(req("?todas=true"));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("connection lost");
  });

  it("500 quando o serviço de auth explode (catch externo)", async () => {
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockImplementationOnce(() => {
      throw new Error("auth fora do ar");
    });

    const res = await GET(req("?todas=true"));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("auth fora do ar");
  });
});

describe("POST /api/atendimentos/etiquetas", () => {
  it("401 sem sessão", async () => {
    cenario.estado.usuario = null;
    const res = await POST(req("", { atendimento_id: UUID, etiqueta: "pagamento" }));
    expect(res.status).toBe(401);
  });

  it("400 com body inválido (JSON malformado)", async () => {
    const res = await POST(
      new NextRequest("http://test/api/atendimentos/etiquetas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{ nao é json",
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Body inválido");
  });

  it("400 sem campos obrigatórios (atendimento_id e etiqueta)", async () => {
    const res = await POST(req("", {}));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("atendimento_id");
  });

  it("400 com atendimento_id que não é uuid", async () => {
    const res = await POST(req("", { atendimento_id: "abc", etiqueta: "x" }));
    expect(res.status).toBe(400);
  });

  it("400 com etiqueta só de espaço — NÃO grava rótulo vazio (bug corrigido)", async () => {
    const res = await POST(req("", { atendimento_id: UUID, etiqueta: "   " }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("etiqueta");
    expect(cenario.tabelas.atendimento_etiquetas ?? []).toHaveLength(0);
  });

  it("400 com etiqueta numérica — não pode 500 em .trim() (bug corrigido)", async () => {
    const res = await POST(req("", { atendimento_id: UUID, etiqueta: 123 }));

    expect(res.status).toBe(400);
    expect(cenario.tabelas.atendimento_etiquetas ?? []).toHaveLength(0);
  });

  it("happy path: grava vínculo com a etiqueta aparada", async () => {
    const res = await POST(req("", { atendimento_id: UUID, etiqueta: "  pagamento  " }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.etiqueta.etiqueta).toBe("pagamento");
    expect(cenario.tabelas.atendimento_etiquetas).toHaveLength(1);
    expect(cenario.tabelas.atendimento_etiquetas[0]).toMatchObject({
      atendimento_id: UUID,
      etiqueta: "pagamento",
    });
  });

  it("duplicada (23505) responde 200 'Etiqueta já vinculada' sem criar linha", async () => {
    cenario.estado.erroSimulado = {
      tabela: "atendimento_etiquetas",
      operacao: "insert",
      error: { message: "duplicate key value violates unique constraint", code: "23505" },
    };

    const res = await POST(req("", { atendimento_id: UUID, etiqueta: "pagamento" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.message).toBe("Etiqueta já vinculada");
  });

  it("tabela inexistente (42P01) vira 503 com o SQL de setup", async () => {
    cenario.estado.tabelaQuebrada = "atendimento_etiquetas";

    const res = await POST(req("", { atendimento_id: UUID, etiqueta: "pagamento" }));
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.sql).toContain("CREATE TABLE");
    expect(json.error).toContain("etiqueta");
  });

  it("erro genérico de insert vira 500", async () => {
    cenario.estado.erroSimulado = {
      tabela: "atendimento_etiquetas",
      operacao: "insert",
      error: { message: "insert failed", code: "XX000" },
    };

    const res = await POST(req("", { atendimento_id: UUID, etiqueta: "pagamento" }));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("insert failed");
  });
});

describe("DELETE /api/atendimentos/etiquetas", () => {
  it("401 sem sessão", async () => {
    cenario.estado.usuario = null;
    const res = await DELETE(del(`?atendimento_id=${UUID}&etiqueta=pagamento`));
    expect(res.status).toBe(401);
  });

  it("400 sem parâmetros", async () => {
    const res = await DELETE(del(""));
    expect(res.status).toBe(400);
  });

  it("atendimento_id não-uuid: sem validação de formato, só remove 0 linhas", async () => {
    cenario.tabelas.atendimento_etiquetas = [
      { atendimento_id: UUID, etiqueta: "x" },
    ];

    const res = await DELETE(del("?atendimento_id=abc&etiqueta=x"));

    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("Etiqueta removida");
    expect(cenario.tabelas.atendimento_etiquetas).toHaveLength(1);
  });

  it("happy path: remove só o vínculo pedido", async () => {
    cenario.tabelas.atendimento_etiquetas = [
      { atendimento_id: UUID, etiqueta: "pagamento" },
      { atendimento_id: UUID, etiqueta: "urgente" },
      { atendimento_id: "outro", etiqueta: "pagamento" },
    ];

    const res = await DELETE(
      del(`?atendimento_id=${encodeURIComponent(UUID)}&etiqueta=pagamento`)
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.message).toBe("Etiqueta removida");
    expect(cenario.tabelas.atendimento_etiquetas).toHaveLength(2);
    expect(cenario.tabelas.atendimento_etiquetas.map((e: any) => e.etiqueta)).toEqual([
      "urgente",
      "pagamento",
    ]);
  });

  it("remover vínculo inexistente responde 200 sem erro (idempotente)", async () => {
    cenario.tabelas.atendimento_etiquetas = [];

    const res = await DELETE(
      del(`?atendimento_id=${encodeURIComponent(UUID)}&etiqueta=inexistente`)
    );

    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("Etiqueta removida");
    expect(cenario.tabelas.atendimento_etiquetas).toHaveLength(0);
  });

  it("tabela inexistente (42P01) vira mensagem de warning 200", async () => {
    cenario.estado.tabelaQuebrada = "atendimento_etiquetas";

    const res = await DELETE(
      del(`?atendimento_id=${encodeURIComponent(UUID)}&etiqueta=pagamento`)
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.message).toContain("Tabela não existe");
  });

  it("erro genérico de delete vira 500", async () => {
    cenario.estado.erroSimulado = {
      tabela: "atendimento_etiquetas",
      operacao: "delete",
      error: { message: "delete failed", code: "XX000" },
    };

    const res = await DELETE(
      del(`?atendimento_id=${encodeURIComponent(UUID)}&etiqueta=pagamento`)
    );

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("delete failed");
  });
});
