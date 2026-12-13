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
let CAMPANHAS: any[] = [];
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
            : tabela === "bulk_campaigns"
              ? CAMPANHAS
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
  CAMPANHAS = [];
  USUARIO = { id: "user-1" };
});

const reqCom = (qs: string) =>
  new Request(`http://localhost/api/disparo/sucesso-horario?${qs}`);
// A rota recebe o Request (é dele que sai a query do recorte).
const reqVazio = () => new Request("http://localhost/api/disparo/sucesso-horario");

describe("GET /api/disparo/sucesso-horario", () => {
  it("sem login → 401", async () => {
    USUARIO = null;
    const res = await GET(reqVazio());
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
    const res = await GET(reqVazio());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.totalEnviados).toBe(1);
    expect(json.totalRespostas).toBe(1);
    expect(json.linhas).toHaveLength(1);
    expect(json.linhas[0]).toMatchObject({ hora: 10, enviados: 1, lidos: 1, respostas: 1 });
    expect(json.melhorHora).toBe(10);
  });

  it("base vazia → 200 com linhas vazias (o bloco mostra o estado vazio)", async () => {
    const res = await GET(reqVazio());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.linhas).toEqual([]);
    expect(json.melhorHora).toBeNull();
  });

  describe("recorte da barra da Visão Geral (tipo/sessão/período)", () => {
    const H10 = "2026-12-12T13:00:00.000Z"; // 10h SP
    const H15 = "2026-12-12T18:00:00.000Z"; // 15h SP
    const montarBase = () => {
      CAMPANHAS = [
        { id: "c-massa", tipo: "massa", instancia: "STK-1", created_at: H10, name: "Massa" },
        { id: "c-avulso", tipo: "avulso", instancia: "STK-2", created_at: H15, name: "Avulso" },
      ];
      LOGS = [
        { campaign_id: "c-massa", contact_phone: "5562911111111", status: "ok", step_type: "text", detail: null, ack_status: null, created_at: H10 },
        { campaign_id: "c-avulso", contact_phone: "5562922222222", status: "ok", step_type: "text", detail: null, ack_status: null, created_at: H15 },
      ];
      ATENDIMENTOS = [
        { id: "at-1", telefone_cliente: "5562911111111" },
        { id: "at-2", telefone_cliente: "5562922222222" },
      ];
      MENSAGENS = [
        { atendimento_id: "at-1", remetente: "vendedor", origem: "disparo", created_at: H10, campaign_id: "c-massa" },
        { atendimento_id: "at-1", remetente: "cliente", origem: "webhook", created_at: "2026-12-12T14:00:00.000Z", campaign_id: null },
        { atendimento_id: "at-2", remetente: "vendedor", origem: "disparo", created_at: H15, campaign_id: "c-avulso" },
        { atendimento_id: "at-2", remetente: "cliente", origem: "webhook", created_at: "2026-12-12T19:00:00.000Z", campaign_id: null },
      ];
    };

    it("sem parâmetros: as duas campanhas contam (comportamento de sempre)", async () => {
      montarBase();
      const json = await (await GET(reqVazio())).json();
      expect(json.totalEnviados).toBe(2);
      expect(json.totalRespostas).toBe(2);
      expect(json.linhas.map((l: any) => l.hora)).toEqual([10, 15]);
    });

    it("?tipo=massa restringe logs E âncoras de resposta à campanha de massa", async () => {
      montarBase();
      const json = await (await GET(reqCom("tipo=massa"))).json();
      expect(json.totalEnviados).toBe(1);
      expect(json.linhas).toHaveLength(1);
      expect(json.linhas[0]).toMatchObject({ hora: 10, enviados: 1, respostas: 1 });
      expect(json.totalRespostas).toBe(1);
    });

    it("?sessao=STK-2 restringe ao avulso da STK-2", async () => {
      montarBase();
      const json = await (await GET(reqCom("sessao=STK-2"))).json();
      expect(json.totalEnviados).toBe(1);
      expect(json.linhas[0]).toMatchObject({ hora: 15, enviados: 1, respostas: 1 });
    });

    it("?periodo=7d usa o created_at da CAMPANHA (não o do log)", async () => {
      montarBase();
      // A campanha de massa foi criada há 40 dias; o log é de hoje —
      // mesmo assim ela sai do recorte de 7 dias.
      CAMPANHAS[0].created_at = new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString();
      CAMPANHAS[1].created_at = new Date().toISOString();
      const json = await (await GET(reqCom("periodo=7d"))).json();
      expect(json.totalEnviados).toBe(1);
      expect(json.linhas[0].hora).toBe(15);
    });

    it("tipo fora do vocabulário é ignorado (não restringe nada)", async () => {
      montarBase();
      const json = await (await GET(reqCom("tipo=zzz"))).json();
      expect(json.totalEnviados).toBe(2);
    });

    it("recorte sem nenhuma campanha casando → linhas vazias", async () => {
      montarBase();
      const json = await (await GET(reqCom("sessao=STK-3"))).json();
      expect(json.linhas).toEqual([]);
      expect(json.totalEnviados).toBe(0);
      expect(json.totalRespostas).toBe(0);
    });
  });
});
