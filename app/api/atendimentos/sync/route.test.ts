/**
 * GET /api/atendimentos/sync?atendimento_id=xxx — backfill de mensagens do
 * BotConversa para o atendimento, com dedup por CONTEÚDO e atualização do
 * preview do atendimento.
 *
 * Bug real coberto (TDD): o preview era atualizado com a ÚLTIMA mensagem da
 * lista do BotConversa mesmo quando ela não tinha texto (mídia) e nem era
 * inserida — `ultima_mensagem` ficava undefined e o timestamp pulava,
 * embaralhando a lista de atendimentos. Agora o preview usa a última
 * mensagem COM texto.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const { buscarMensagensMock } = vi.hoisted(() => ({
  buscarMensagensMock: vi.fn(),
}));

vi.mock("@supabase/supabase-js", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return { createClient: () => ({ from: (t: string) => cenario.builder(t) }) };
});
vi.mock("@/lib/evolution-api", () => ({
  buscarMensagensSubscriber: (...args: any[]) => buscarMensagensMock(...(args as [])),
}));

import { cenario } from "@/lib/testes/supabase-fake";
import { GET } from "./route";

const ATENDIMENTO_ID = "11111111-2222-3333-4444-555555555555";
const TELEFONE = "5562999990000";

function req(query = `?atendimento_id=${ATENDIMENTO_ID}`): NextRequest {
  return new NextRequest(`http://test/api/atendimentos/sync${query}`);
}

function bc(text: string, direction: "incoming" | "outgoing" = "incoming") {
  return { id: `bc-${text}-${direction}`, text, direction, created_at: "2026-01-01T10:00:00.000Z" };
}

function seedAtendimento() {
  cenario.tabelas.atendimentos = [
    {
      id: ATENDIMENTO_ID,
      telefone_cliente: TELEFONE,
      ultima_mensagem: "preview antigo",
      ultima_mensagem_data: "2026-01-01T00:00:00.000Z",
      ultima_mensagem_remetente: "cliente",
    },
  ];
}

beforeEach(() => {
  cenario.limpar();
  buscarMensagensMock.mockReset();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://teste.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/atendimentos/sync", () => {
  it("400 sem atendimento_id", async () => {
    const res = await GET(req(""));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("atendimento_id obrigatório");
    expect(buscarMensagensMock).not.toHaveBeenCalled();
  });

  it("404 quando o atendimento não existe (não busca na BotConversa)", async () => {
    cenario.tabelas.atendimentos = [];

    const res = await GET(req());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Atendimento não encontrado");
    expect(buscarMensagensMock).not.toHaveBeenCalled();
  });

  it("env vars do Supabase ausentes → 500", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const res = await GET(req());

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Supabase env vars missing");
  });

  it("erro inesperado da BotConversa vira 500", async () => {
    seedAtendimento();
    buscarMensagensMock.mockRejectedValue(new Error("BotConversa off"));

    const res = await GET(req());

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("BotConversa off");
  });

  it("BC vazia: syncadas 0 + debug com o telefone buscado", async () => {
    seedAtendimento();
    buscarMensagensMock.mockResolvedValue([]);

    const res = await GET(req());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.syncadas).toBe(0);
    expect(json.mensagem).toContain("Nenhuma mensagem");
    expect(json.debug.telefone).toBe(TELEFONE);
    expect(buscarMensagensMock).toHaveBeenCalledWith(TELEFONE);
    expect(cenario.tabelas.atendimento_mensagens ?? []).toHaveLength(0);
    // preview intocado
    expect(cenario.tabelas.atendimentos[0].ultima_mensagem).toBe("preview antigo");
  });

  it("happy path: insere só as que faltam, mapeia remetente e apara o texto", async () => {
    seedAtendimento();
    cenario.tabelas.atendimento_mensagens = [
      { id: "m1", atendimento_id: ATENDIMENTO_ID, conteudo: "Já existe" },
    ];
    buscarMensagensMock.mockResolvedValue([
      bc("  Já existe  "), // duplicada (case + trim) → pula
      bc("cliente mandou", "incoming"),
      bc("vendedor respondeu", "outgoing"),
      bc("   "), // sem texto → pula
    ]);

    const res = await GET(req());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.syncadas).toBe(2);

    const linhas = cenario.tabelas.atendimento_mensagens;
    expect(linhas).toHaveLength(3); // 1 pré-existente + 2 novas
    const cliente = linhas.find((m: any) => m.conteudo === "cliente mandou");
    expect(cliente).toMatchObject({ remetente: "cliente", enviada_por: null });
    const vendedor = linhas.find((m: any) => m.conteudo === "vendedor respondeu");
    expect(vendedor).toMatchObject({ remetente: "vendedor", enviada_por: null });
  });

  it("duas iguais no MESMO lote não viram 2 linhas", async () => {
    seedAtendimento();
    buscarMensagensMock.mockResolvedValue([bc("oi"), bc("oi"), bc("Oi")]);

    const json = await (await GET(req())).json();

    expect(json.syncadas).toBe(1);
    expect(cenario.tabelas.atendimento_mensagens).toHaveLength(1);
  });

  it("insert falhando não conta como syncada", async () => {
    seedAtendimento();
    buscarMensagensMock.mockResolvedValue([bc("mensagem nova")]);
    cenario.estado.erroSimulado = {
      tabela: "atendimento_mensagens",
      operacao: "insert",
      error: { message: "insert failed", code: "XX000" },
    };

    const json = await (await GET(req())).json();

    expect(json.syncadas).toBe(0);
    expect(cenario.tabelas.atendimento_mensagens ?? []).toHaveLength(0);
    // sem sync, o preview não mexe
    expect(cenario.tabelas.atendimentos[0].ultima_mensagem).toBe("preview antigo");
  });

  it("atualiza o preview do atendimento com a última mensagem COM texto (bug: mídia sem texto apagava o preview)", async () => {
    seedAtendimento();
    buscarMensagensMock.mockResolvedValue([
      bc("resposta do vendedor", "outgoing"),
      bc("última do cliente", "incoming"),
      bc(""), // mídia sem texto: NÃO deve virar o preview
    ]);

    const json = await (await GET(req())).json();

    expect(json.syncadas).toBe(2);
    const at = cenario.tabelas.atendimentos[0];
    expect(at.ultima_mensagem).toBe("última do cliente");
    expect(at.ultima_mensagem_remetente).toBe("cliente");
    expect(at.ultima_mensagem_data).not.toBe("2026-01-01T00:00:00.000Z");
  });

  it("tudo já existe: nada syncado e preview não é atualizado", async () => {
    seedAtendimento();
    cenario.tabelas.atendimento_mensagens = [
      { id: "m1", atendimento_id: ATENDIMENTO_ID, conteudo: "já estava lá" },
    ];
    buscarMensagensMock.mockResolvedValue([bc("já estava lá")]);

    const json = await (await GET(req())).json();

    expect(json.syncadas).toBe(0);
    const at = cenario.tabelas.atendimentos[0];
    expect(at.ultima_mensagem).toBe("preview antigo");
    expect(at.ultima_mensagem_data).toBe("2026-01-01T00:00:00.000Z");
    expect(cenario.tabelas.atendimento_mensagens).toHaveLength(1);
  });
});
