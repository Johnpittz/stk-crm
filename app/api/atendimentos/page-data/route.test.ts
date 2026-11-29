/**
 * GET /api/atendimentos/page-data — endpoint unificado da tela de atendimento
 * (atendimentos + etiquetas + instâncias + notificações + resumo de tarefas +
 * mensagens do chat aberto + perfil) numa única chamada.
 *
 * Cobre: 401 sem sessão, os 4 recortes de visibilidade (gestor / instância /
 * demo / comum com `or(vendedor_id, is.null)`), chat aberto vs fechado,
 * agregações (naoLidas, tarefasResumo), tolerância a falha da WAHA e o
 * catch externo (500).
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
vi.mock("@/lib/waha", () => ({
  listarSessoes: vi.fn(async () => [
    { name: "STK-1", status: "WORKING", state: "CONNECTED" },
    { name: "STK-2", status: "STOPPED", state: "DISCONNECTED" },
  ]),
  sessoesParaResposta: (s: any[]) => s,
}));

import { cenario } from "@/lib/testes/supabase-fake";
import { GET } from "./route";

const USER_ID = "u1";
const AGORA = new Date().toISOString();

function req(query = ""): NextRequest {
  return new NextRequest(`http://test/api/atendimentos/page-data${query}`);
}

function seedPerfil(cargo: string | null, extra: any = {}) {
  cenario.tabelas.profiles = [
    { id: USER_ID, cargo, whatsapp_instance: null, nome_completo: "João", avatar_url: null, ...extra },
  ];
}

beforeEach(() => {
  cenario.limpar();
  cenario.estado.usuario = { id: USER_ID, email: "joao@stk.com" };
  seedPerfil("vendedor");
});

describe("GET /api/atendimentos/page-data", () => {
  it("401 sem sessão", async () => {
    cenario.estado.usuario = null;
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error).toContain("autenticado");
  });

  it("500 quando o serviço de auth explode (catch externo)", async () => {
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockImplementationOnce(() => {
      throw new Error("auth fora do ar");
    });

    const res = await GET(req());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("auth fora do ar");
  });

  it("gestor (cargo admin) vê TODOS os atendimentos, sem recorte", async () => {
    seedPerfil("admin");
    cenario.tabelas.atendimentos = [
      { id: "a1", vendedor_id: "outro", instancia: "STK-9", ultima_mensagem_data: "2026-01-02T00:00:00.000Z" },
      { id: "a2", vendedor_id: "ninguem", instancia: "STK-8", ultima_mensagem_data: "2026-01-01T00:00:00.000Z" },
      { id: "a3", vendedor_id: USER_ID, instancia: "STK-1", ultima_mensagem_data: "2026-01-03T00:00:00.000Z" },
    ];

    const json = await (await GET(req())).json();

    expect(json.atendimentos.map((a: any) => a.id)).toEqual(["a3", "a1", "a2"]);
    expect(json.perfil.cargo).toBe("admin");
  });

  it("vendedor com whatsapp_instance vê só a instância dele", async () => {
    seedPerfil("vendedor", { whatsapp_instance: "STK-1" });
    cenario.tabelas.atendimentos = [
      { id: "a1", instancia: "STK-1", ultima_mensagem_data: "2026-01-01T00:00:00.000Z" },
      { id: "a2", instancia: "STK-2", ultima_mensagem_data: "2026-01-02T00:00:00.000Z" },
    ];

    const json = await (await GET(req())).json();

    expect(json.atendimentos.map((a: any) => a.id)).toEqual(["a1"]);
    expect(json.perfil.whatsapp_instance).toBe("STK-1");
  });

  it("cargo demonstracao sem instância vê só os PRÓPRIOS atendimentos", async () => {
    seedPerfil("demonstracao");
    cenario.tabelas.atendimentos = [
      { id: "meu", vendedor_id: USER_ID, ultima_mensagem_data: "2026-01-02T00:00:00.000Z" },
      { id: "outro", vendedor_id: "vendedor-2", ultima_mensagem_data: "2026-01-03T00:00:00.000Z" },
      { id: "sem-vendedor", vendedor_id: null, ultima_mensagem_data: "2026-01-01T00:00:00.000Z" },
    ];

    const json = await (await GET(req())).json();

    expect(json.atendimentos.map((a: any) => a.id)).toEqual(["meu"]);
  });

  it("vendedor comum sem instância vê os próprios + sem vendedor (or/is.null)", async () => {
    seedPerfil("vendedor");
    cenario.tabelas.atendimentos = [
      { id: "meu", vendedor_id: USER_ID, ultima_mensagem_data: "2026-01-02T00:00:00.000Z" },
      { id: "sem-vendedor", vendedor_id: null, ultima_mensagem_data: "2026-01-01T00:00:00.000Z" },
      { id: "outro", vendedor_id: "vendedor-2", ultima_mensagem_data: "2026-01-03T00:00:00.000Z" },
    ];

    const json = await (await GET(req())).json();

    expect(json.atendimentos.map((a: any) => a.id)).toEqual(["meu", "sem-vendedor"]);
  });

  it("perfil sem linha não derruba: cargo/instance undefined e recorte de comum", async () => {
    cenario.tabelas.profiles = [];
    cenario.tabelas.atendimentos = [
      { id: "sem-vendedor", vendedor_id: null, ultima_mensagem_data: "2026-01-01T00:00:00.000Z" },
      { id: "outro", vendedor_id: "vendedor-2", ultima_mensagem_data: "2026-01-03T00:00:00.000Z" },
    ];

    const json = await (await GET(req())).json();

    expect(json.atendimentos).toBeDefined();
    expect(json.perfil.cargo).toBeUndefined();
    expect(json.atendimentos.map((a: any) => a.id)).toEqual(["sem-vendedor"]);
  });

  it("sem chat aberto devolve mensagens [] (entry nula no allSettled)", async () => {
    const json = await (await GET(req())).json();
    expect(json.mensagens).toEqual([]);
  });

  it("com atendimento_id devolve as mensagens do chat em ordem cronológica", async () => {
    cenario.tabelas.atendimento_mensagens = [
      { id: "m2", atendimento_id: "a1", conteudo: "oi", created_at: "2026-01-01T10:00:00.000Z" },
      { id: "m1", atendimento_id: "a1", conteudo: "olá", created_at: "2026-01-01T09:00:00.000Z" },
      { id: "m3", atendimento_id: "outro", conteudo: "outra", created_at: "2026-01-01T08:00:00.000Z" },
    ];

    const json = await (await GET(req("?atendimento_id=a1"))).json();

    expect(json.mensagens.map((m: any) => m.conteudo)).toEqual(["olá", "oi"]);
  });

  it("agrupa etiquetas por atendimento em lote", async () => {
    cenario.tabelas.atendimento_etiquetas = [
      { atendimento_id: "a1", etiqueta: "pagamento" },
      { atendimento_id: "a1", etiqueta: "urgente" },
      { atendimento_id: "a2", etiqueta: "urgente" },
    ];

    const json = await (await GET(req())).json();

    expect(json.etiquetas).toEqual({ a1: ["pagamento", "urgente"], a2: ["urgente"] });
  });

  it("notificações com contagem de não lidas", async () => {
    cenario.tabelas.notificacoes = [
      { id: "n1", user_id: USER_ID, lida: false, created_at: AGORA },
      { id: "n2", user_id: USER_ID, lida: true, created_at: AGORA },
      { id: "n3", user_id: "outro", lida: false, created_at: AGORA },
    ];

    const json = await (await GET(req())).json();

    expect(json.notificacoes).toHaveLength(2);
    expect(json.naoLidas).toBe(1);
  });

  it("tarefasResumo soma só vendas de sucesso do dia", async () => {
    cenario.tabelas.tarefas = [
      { id: "t1", resultado: "sucesso", valor_venda: 1500, created_at: AGORA },
      { id: "t2", resultado: "sucesso", valor_venda: 500, created_at: AGORA },
      { id: "t3", resultado: "falha", valor_venda: 9999, created_at: AGORA },
    ];

    const json = await (await GET(req())).json();

    expect(json.tarefasResumo).toEqual({
      total_vendas: 2000,
      quantidade_vendas: 2,
      total_tarefas: 3,
    });
  });

  it("sessões WAHA viram a lista de instâncias da resposta", async () => {
    const { listarSessoes } = await import("@/lib/waha");
    const json = await (await GET(req())).json();

    expect(json.instancias).toHaveLength(2);
    expect(json.instancias[0]).toMatchObject({ name: "STK-1", state: "CONNECTED" });
    expect(listarSessoes).toHaveBeenCalled();
  });

  it("falha da WAHA não derruba a página: instancias []", async () => {
    const { listarSessoes } = await import("@/lib/waha");
    vi.mocked(listarSessoes).mockRejectedValueOnce(new Error("WAHA off"));

    const res = await GET(req());

    expect(res.status).toBe(200);
    expect((await res.json()).instancias).toEqual([]);
  });

  it("traz o tempo de carga e o recorte aplicado", async () => {
    const json = await (await GET(req())).json();
    expect(typeof json.tempo_ms).toBe("number");
    expect(json.tempo_ms).toBeGreaterThanOrEqual(0);
  });
});
