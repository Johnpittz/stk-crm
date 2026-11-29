/**
 * POST /api/atendimentos/sync-from-evolution — backfill de mensagens
 * (Evolution → atendimento_mensagens) em lote, com dedup por
 * whatsapp_message_id, skip de grupos/vazias e atualização do preview.
 *
 * Bugs reais cobertos (TDD):
 * 1. `file_name` nunca era persistido: `extrairConteudo` lia o
 *    `documentMessage.fileName` só para montar o conteudo (que o
 *    `conteudoFinal` descartava) e o insert não tinha o campo → documento
 *    sincronizado perdia o nome original (UI cai em "Documento" genérico
 *    e o download perde o Content-Disposition).
 * 2. O preview do atendimento era atualizado MESMO quando o insert falhava
 *    → lista mostrava mensagem que não existe no chat + bandeira de não
 *    lido errada.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://teste.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  process.env.EVOLUTION_API_KEY = "evo-key-teste";
  process.env.EVOLUTION_API_URL = "http://evo.test:8080";
});

vi.mock("@supabase/supabase-js", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return { createClient: () => ({ from: (t: string) => cenario.builder(t) }) };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { POST } from "./route";

const ATENDIMENTO_ID = "11111111-2222-3333-4444-555555555555";
const TELEFONE = "5562999990000";
const INSTANCIA = "STK-1";

const fetchMock = vi.fn();

function fetchOk(data: any) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function req(body: any): NextRequest {
  return new NextRequest("http://test/api/atendimentos/sync-from-evolution", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** mensagem de texto Evolution (fromMe = saída do vendedor) */
function msgTexto(id: string, texto: string, extra: any = {}) {
  return {
    key: { id, remoteJid: `${TELEFONE}@s.whatsapp.net`, fromMe: false },
    remoteJid: `${TELEFONE}@s.whatsapp.net`,
    messageTimestamp: "1700000000",
    messageType: "conversation",
    message: { conversation: texto },
    ...extra,
  };
}

function seedAtendimento(extra: any = {}) {
  cenario.tabelas.atendimentos = [
    {
      id: ATENDIMENTO_ID,
      telefone_cliente: TELEFONE,
      instancia: INSTANCIA,
      status: "aberto",
      ...extra,
    },
  ];
}

/** configura fetch: fetchInstances → instâncias; findMessages → mensagens */
function comApi({ instancias = [{ name: INSTANCIA, number: TELEFONE }], mensagens = [] as any[] } = {}) {
  fetchMock.mockImplementation(async (url: any) => {
    const u = String(url);
    if (u.includes("/instance/fetchInstances")) return fetchOk(instancias);
    if (u.includes("/chat/findMessages/")) return fetchOk({ records: mensagens });
    return new Response("{}", { status: 404 });
  });
}

function chamadasFindMessages() {
  return fetchMock.mock.calls.filter(([u]: any[]) => String(u).includes("findMessages"));
}

beforeEach(() => {
  cenario.limpar();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/atendimentos/sync-from-evolution", () => {
  it("sem telefone no body: só lista instâncias e responde zerado", async () => {
    comApi({ mensagens: [msgTexto("wamid.1", "oi")] });

    const res = await POST(req({}));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.inseridas).toBe(0);
    expect(json.ignoradas).toBe(0);
    expect(typeof json.tempo_ms).toBe("number");
    expect(chamadasFindMessages()).toHaveLength(0);
    expect(cenario.tabelas.atendimento_mensagens ?? []).toHaveLength(0);
  });

  it("API sem instâncias: responde success zerado sem tocar no chat", async () => {
    comApi({ instancias: [] });
    seedAtendimento();

    const json = await (await POST(req({ telefone: TELEFONE }))).json();

    expect(json.success).toBe(true);
    expect(json.inseridas).toBe(0);
    expect(json.ignoradas).toBe(0);
    expect(chamadasFindMessages()).toHaveLength(0);
    expect(cenario.tabelas.atendimento_mensagens ?? []).toHaveLength(0);
  });

  it("body quebrado não derruba a rota (json com catch)", async () => {
    comApi({ instancias: [] });

    const res = await POST(req("{isso nao e json"));

    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
  });

  it("fetch das instâncias falhando é tolerado: volta lista vazia, sem 500", async () => {
    fetchMock.mockRejectedValue(new Error("Evolution off"));

    const res = await POST(req({ telefone: TELEFONE }));

    expect(res.status).toBe(200);
    expect((await res.json()).inseridas).toBe(0);
  });

  it("env vars do Supabase ausentes → 500 com a mensagem", async () => {
    comApi();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");

    const res = await POST(req({ telefone: TELEFONE }));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Supabase env vars missing");
  });

  it("happy path: insere só as NOVAS, ignora duplicada/grupo/vazia e atualiza o preview", async () => {
    seedAtendimento();
    cenario.tabelas.atendimento_mensagens = [
      { id: "m0", atendimento_id: ATENDIMENTO_ID, whatsapp_message_id: "wamid.DUP", conteudo: "já existe" },
    ];

    comApi({
      mensagens: [
        msgTexto("wamid.DUP", "já existe"),
        msgTexto("wamid.NOVA", "Olá, tudo bem?"),
        msgTexto("wamid.GRUPO", "alguém", {
          key: { id: "wamid.GRUPO", remoteJid: "123456789@g.us", fromMe: false },
        }),
        msgTexto("wamid.VAZIA", ""),
        msgTexto("wamid.SAIDA", "Resposta do vendedor", {
          key: { id: "wamid.SAIDA", remoteJid: `${TELEFONE}@s.whatsapp.net`, fromMe: true },
        }),
      ],
    });

    const res = await POST(req({ telefone: TELEFONE }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.inseridas).toBe(2);
    expect(json.ignoradas).toBe(3);
    expect(json.erros).toBeUndefined();

    const linhas = cenario.tabelas.atendimento_mensagens;
    expect(linhas).toHaveLength(3); // 1 pré-existente + 2 novas
    expect(linhas.find((m: any) => m.whatsapp_message_id === "wamid.DUP")).toBeTruthy();

    const nova = linhas.find((m: any) => m.whatsapp_message_id === "wamid.NOVA");
    expect(nova).toMatchObject({
      atendimento_id: ATENDIMENTO_ID,
      remetente: "cliente",
      conteudo: "Olá, tudo bem?",
      media_type: null,
    });
    // timestamp original do WhatsApp (1700000000s) preservado
    expect(nova!.created_at).toBe(new Date(1700000000 * 1000).toISOString());

    // preview: última mensagem NOVA (SAIDA → vendedor, sem não-lido)
    const at = cenario.tabelas.atendimentos[0];
    expect(at.ultima_mensagem).toBe("Resposta do vendedor");
    expect(at.ultima_mensagem_remetente).toBe("vendedor");
    expect(at.nao_lido).toBe(false);
  });

  it("mensagem do cliente deixa o atendimento NÃO lido", async () => {
    seedAtendimento();
    comApi({ mensagens: [msgTexto("wamid.1", "preciso de ajuda")] });

    const json = await (await POST(req({ telefone: TELEFONE }))).json();

    expect(json.inseridas).toBe(1);
    expect(cenario.tabelas.atendimentos[0].nao_lido).toBe(true);
    expect(cenario.tabelas.atendimentos[0].ultima_mensagem_remetente).toBe("cliente");
  });

  it("atendimento não encontrado: nada inserido, tudo contado como ignorado", async () => {
    cenario.tabelas.atendimentos = [];
    comApi({ mensagens: [msgTexto("wamid.1", "oi"), msgTexto("wamid.2", "tudo bem?")] });

    const json = await (await POST(req({ telefone: TELEFONE }))).json();

    expect(json.inseridas).toBe(0);
    expect(json.ignoradas).toBe(2);
    expect(cenario.tabelas.atendimento_mensagens ?? []).toHaveLength(0);
  });

  it("documentMessage grava o file_name original (bug: campo nunca persistido)", async () => {
    seedAtendimento();
    comApi({
      mensagens: [
        {
          key: { id: "wamid.DOC", remoteJid: `${TELEFONE}@s.whatsapp.net`, fromMe: false },
          remoteJid: `${TELEFONE}@s.whatsapp.net`,
          messageTimestamp: "1700000000",
          messageType: "documentMessage",
          message: {
            documentMessage: {
              fileName: "fatura-outubro.pdf",
              url: "https://evo.test/media/fatura.pdf",
              mimetype: "application/pdf",
            },
          },
        },
      ],
    });

    const json = await (await POST(req({ telefone: TELEFONE }))).json();

    expect(json.inseridas).toBe(1);
    const doc = cenario.tabelas.atendimento_mensagens[0];
    expect(doc.file_name).toBe("fatura-outubro.pdf");
    expect(doc.media_type).toBe("document");
    expect(doc.media_url).toContain("fatura.pdf");
  });

  it("insert falhando NÃO atualiza o preview (bug: atualizava mesmo assim)", async () => {
    seedAtendimento({ ultima_mensagem: "mensagem anterior", nao_lido: false });
    comApi({ mensagens: [msgTexto("wamid.1", "nova mensagem")] });
    cenario.estado.erroSimulado = {
      tabela: "atendimento_mensagens",
      operacao: "insert",
      error: { message: "insert blocked", code: "XX000" },
    };

    const json = await (await POST(req({ telefone: TELEFONE }))).json();

    expect(json.inseridas).toBe(0);
    expect(json.erros).toContain("insert blocked");
    // preview continua o antigo: nada foi persistido
    expect(cenario.tabelas.atendimentos[0].ultima_mensagem).toBe("mensagem anterior");
    expect(cenario.tabelas.atendimentos[0].ultima_mensagem_data).toBeUndefined();
    expect(cenario.tabelas.atendimentos[0].nao_lido).toBe(false);
  });

  it("timeout de 60s interrompe o sync antes de puxar mensagens", async () => {
    seedAtendimento();
    comApi({ mensagens: [msgTexto("wamid.1", "oi")] });

    const base = Date.now();
    let chamadas = 0;
    vi.spyOn(Date, "now").mockImplementation(() => (chamadas++ === 0 ? base : base + 61000));

    const json = await (await POST(req({ telefone: TELEFONE }))).json();

    expect(json.inseridas).toBe(0);
    expect(json.ignoradas).toBe(0);
    expect(json.tempo_ms).toBeGreaterThanOrEqual(61000);
    expect(chamadasFindMessages()).toHaveLength(0);
    expect(cenario.tabelas.atendimento_mensagens ?? []).toHaveLength(0);
  });
});
