/**
 * ROTA /api/disparo/sucesso-horario (13/12/2026) — a fiação: exige
 * login, lê as três fontes paginadas via service role, resolve cada
 * mensagem para a chave canônica do telefone do atendimento e devolve
 * os agregados da lib pura. A matemática mora em
 * lib/disparo/sucesso-horario.test.ts; aqui é o encanamento.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

let LOGS: any[] = [];
let ATENDIMENTOS: any[] = [];
let MENSAGENS: any[] = [];
let USUARIO: any = { id: "user-1" };

function makeBuilder(tabela: string) {
  const filtros: Array<{ col: string; val: any }> = [];
  const builder: any = {
    select: () => builder,
    eq: (col: string, val: any) => {
      filtros.push({ col, val });
      return builder;
    },
    order: () => builder,
    range: (inicio: number, fim: number) => {
      let data =
        tabela === "disparo_logs"
          ? LOGS
          : tabela === "atendimentos"
            ? ATENDIMENTOS
            : MENSAGENS;
      for (const f of filtros) data = data.filter((r: any) => r[f.col] === f.val);
      return Promise.resolve({ data: data.slice(inicio, fim + 1), error: null });
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: USUARIO },
        error: USUARIO ? null : new Error("sem sessão"),
      }),
    },
  }),
}));

vi.mock("@/lib/supabase/admin-server", () => ({
  createAdminClient: () => ({ from: (t: string) => makeBuilder(t) }),
}));

import { GET } from "./route";

beforeEach(() => {
  LOGS = [];
  ATENDIMENTOS = [];
  MENSAGENS = [];
  USUARIO = { id: "user-1" };
});

describe("GET /api/disparo/sucesso-horario", () => {
  it("sem login → 401", async () => {
    USUARIO = null;
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("agrega envios e atribui a resposta ao telefone (juntando os fios)", async () => {
    // Um contato enviado às 10h SP (13Z) e um sem-WhatsApp (fora da conta)
    LOGS = [
      { campaign_id: "c1", contact_phone: "5562982735286", status: "ok", step_type: "text", detail: null, ack_status: "read", created_at: "2026-12-12T13:00:00.000Z" },
      { campaign_id: "c1", contact_phone: "5562911112222", status: "err", step_type: "check", detail: "Sem WhatsApp", ack_status: null, created_at: "2026-12-12T13:00:30.000Z" },
    ];
    // A pessoa tem DOIS fios (formatos 9 e 8 dígitos) — a resposta cai
    // no fio antigo e mesmo assim é atribuída ao disparo do fio novo.
    ATENDIMENTOS = [
      { id: "at-1", telefone_cliente: "5562982735286" },
      { id: "at-2", telefone_cliente: "556282735286" },
    ];
    MENSAGENS = [
      { atendimento_id: "at-1", remetente: "vendedor", origem: "disparo", created_at: "2026-12-12T13:00:00.000Z" },
      { atendimento_id: "at-2", remetente: "cliente", origem: "webhook", created_at: "2026-12-12T16:00:00.000Z" },
    ];
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.totalEnviados).toBe(1);
    expect(json.totalRespostas).toBe(1);
    expect(json.linhas).toHaveLength(1);
    expect(json.linhas[0]).toMatchObject({ hora: 10, enviados: 1, lidos: 1, respostas: 1 });
    expect(json.melhorHora).toBe(10);
  });

  it("base vazia → 200 com linhas vazias (o bloco mostra o estado vazio)", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.linhas).toEqual([]);
    expect(json.melhorHora).toBeNull();
  });
});
