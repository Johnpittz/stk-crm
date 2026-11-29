/**
 * GET/POST/PATCH /api/atendimentos — a rota principal do módulo ATENDIMENTO.
 *
 * GET  : 401, perfil via service_role, visibilidade por cargo (gestor vê
 *        tudo, vendedor vê a própria instância / os próprios, demonstração vê
 *        só o que é seu), filtro por `status` e erro do Supabase.
 * POST : rate limit,400 sem telefone, busca do cliente pelo telefone (com
 *        tolerância a formatação e a dígito de país), reabertura do
 *        atendimento aberto × criação nova, atribuição por roteamento e o
 *        override do usuário demonstração.
 * PATCH: 401/400, permissão dono×instância×gestor, assumir, transbordo e
 *        os erros do Supabase.
 *
 * Supabase fakeado em memória — sem rede.
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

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

vi.mock("@supabase/supabase-js", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    createClient: () => ({ from: (t: string) => cenario.builder(t) }),
  };
});

vi.mock("@/lib/roteamento", () => ({
  buscarVendedorPadrao: vi.fn(async () => "ven-padrao"),
}));

import { cenario } from "@/lib/testes/supabase-fake";
import { buscarVendedorPadrao } from "@/lib/roteamento";
import { GET, POST, PATCH } from "./route";

/** O rate limit é por IP e vive no escopo do módulo — IP novo por teste. */
let ipSeq = 0;
const novoIp = () => `ip-${++ipSeq}`;

function reqGet(query = "", ip = novoIp()) {
  return new NextRequest(`http://localhost/api/atendimentos${query}`, {
    method: "GET",
    headers: { "x-forwarded-for": ip },
  });
}

function reqJson(method: "POST" | "PATCH", body: any, ip = novoIp()) {
  return new NextRequest("http://localhost/api/atendimentos", {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

const USUARIO = { id: "u1", email: "joao@stk.com" };

function seedPerfil(perfil: Record<string, any> | null) {
  cenario.tabelas.profiles = perfil ? [perfil] : [];
}

function seedAtendimentos(linhas: Record<string, any>[]) {
  cenario.tabelas.atendimentos = linhas.map((l, i) => ({
    id: `a${i + 1}`,
    status: "aberto",
    instancia: null,
    vendedor_id: null,
    ultima_mensagem_data: `2026-01-${String(31 - i).padStart(2, "0")}`,
    ...l,
  }));
}

beforeEach(() => {
  cenario.limpar();
  cenario.estado.usuario = USUARIO;
  cenario.tabelas.profiles = [];
  cenario.tabelas.atendimentos = [];
  cenario.tabelas.atendimento_mensagens = [];
  cenario.tabelas.clientes = [];
  vi.mocked(buscarVendedorPadrao).mockResolvedValue("ven-padrao");
});

// ─── GET ────────────────────────────────────────────────────────────────

describe("GET /api/atendimentos — autenticação e visibilidade", () => {
  it("sem usuário logado devolve 401", async () => {
    cenario.estado.usuario = null;

    const res = await GET(reqGet());
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Não autenticado");
    expect(cenario.tabelas.atendimentos).toHaveLength(0);
  });

  it("vendedor com instância vê TODOS os atendimentos daquela instância", async () => {
    seedPerfil({ id: "u1", cargo: "vendedor", whatsapp_instance: "STK-1" });
    seedAtendimentos([
      { id: "a1", instancia: "STK-1", vendedor_id: "outr" },
      { id: "a2", instancia: "STK-2", vendedor_id: "outr" },
      { id: "a3", instancia: "STK-1", vendedor_id: "u1" },
    ]);

    const res = await GET(reqGet());
    const { atendimentos } = await res.json();

    expect(res.status).toBe(200);
    expect(atendimentos.map((a: any) => a.id)).toEqual(["a1", "a3"]);
  });

  it("gestor (diretor) vê os atendimentos de todas as instâncias", async () => {
    seedPerfil({ id: "u1", cargo: "diretor", whatsapp_instance: null });
    seedAtendimentos([
      { id: "a1", instancia: "STK-1", vendedor_id: "outr" },
      { id: "a2", instancia: "STK-2", vendedor_id: "outr" },
      { id: "a3", instancia: null, vendedor_id: null },
    ]);

    const res = await GET(reqGet());
    const { atendimentos } = await res.json();

    expect(atendimentos.map((a: any) => a.id)).toEqual(["a1", "a2", "a3"]);
  });

  it("vendedor sem instância vê os próprios e os não atribuídos (não os dos outros)", async () => {
    seedPerfil({ id: "u1", cargo: "vendedor", whatsapp_instance: null });
    seedAtendimentos([
      { id: "a1", vendedor_id: "u1" },
      { id: "a2", vendedor_id: "outr" },
      { id: "a3", vendedor_id: null },
    ]);

    const res = await GET(reqGet());
    const { atendimentos } = await res.json();

    expect(atendimentos.map((a: any) => a.id)).toEqual(["a1", "a3"]);
  });

  it("usuário de demonstração vê apenas os atendimentos que são dele", async () => {
    seedPerfil({ id: "u1", cargo: "demonstracao", whatsapp_instance: null });
    seedAtendimentos([
      { id: "a1", vendedor_id: "u1" },
      { id: "a2", vendedor_id: null },
      { id: "a3", vendedor_id: "outr" },
    ]);

    const res = await GET(reqGet());
    const { atendimentos } = await res.json();

    expect(atendimentos.map((a: any) => a.id)).toEqual(["a1"]);
  });

  it("perfil inexistente é tratado como vendedor comum (vê os seus e os órfãos)", async () => {
    seedPerfil(null);
    seedAtendimentos([
      { id: "a1", vendedor_id: "u1" },
      { id: "a2", vendedor_id: "outr" },
      { id: "a3", vendedor_id: null },
    ]);

    const res = await GET(reqGet());
    const { atendimentos } = await res.json();

    expect(atendimentos.map((a: any) => a.id)).toEqual(["a1", "a3"]);
  });

  it("?status= filtra pela coluna status", async () => {
    seedPerfil({ id: "u1", cargo: "admin", whatsapp_instance: null });
    seedAtendimentos([
      { id: "a1", status: "aberto" },
      { id: "a2", status: "fechado" },
      { id: "a3", status: "aberto" },
    ]);

    const res = await GET(reqGet("?status=fechado"));
    const { atendimentos } = await res.json();

    expect(atendimentos.map((a: any) => a.id)).toEqual(["a2"]);
  });

  it("erro do Supabase devolve 500 com code e hint", async () => {
    seedPerfil({ id: "u1", cargo: "admin", whatsapp_instance: null });
    cenario.estado.erroSimulado = {
      tabela: "atendimentos",
      operacao: "select",
      error: {
        message: "coluna inexistente",
        code: "XX000",
        hint: "confira o select",
      },
    };

    const res = await GET(reqGet());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("coluna inexistente");
    expect(json.code).toBe("XX000");
    expect(json.hint).toBe("confira o select");
  });
});

// ─── POST ───────────────────────────────────────────────────────────────

describe("POST /api/atendimentos — validação e rate limit", () => {
  it("21ª requisição no mesmo minuto é bloqueada com 429 e Retry-After", async () => {
    const ip = "rl-ip";
    for (let i = 0; i < 20; i++) {
      const res = await POST(reqJson("POST", {}, ip));
      // corpo inválido: o rate limit é a primeira barreira, antes do 400
      expect(res.status).toBe(400);
    }

    const bloqueada = await POST(reqJson("POST", {}, ip));
    expect(bloqueada.status).toBe(429);
    expect((await bloqueada.json()).error).toBe("Muitas requisições. Aguarde.");
    expect(bloqueada.headers.get("Retry-After")).toBeTruthy();
    // outro IP segue tranquilo
    const outroIp = await POST(reqJson("POST", {}, "rl-ip-outro"));
    expect(outroIp.status).toBe(400);
  });

  it("sem usuário logado devolve 401", async () => {
    cenario.estado.usuario = null;
    const res = await POST(reqJson("POST", { telefone_cliente: "62999990000" }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Não autenticado");
  });

  it("sem telefone_cliente devolve 400 e não grava nada", async () => {
    const res = await POST(reqJson("POST", { nome_cliente: "João", mensagem: "oi" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Telefone é obrigatório");
    expect(cenario.tabelas.atendimentos).toHaveLength(0);
  });
});

describe("POST /api/atendimentos — criação", () => {
  it("achou o cliente: cria com cliente_id, prioridade normal e registra a mensagem", async () => {
    cenario.tabelas.clientes = [
      {
        id: "cli-1",
        nome_razao_social: "Rede ABC",
        telefone: null,
        celular: "5562999990000",
        vendedor_responsavel_id: "ven-9",
      },
    ];

    const res = await POST(
      reqJson("POST", {
        telefone_cliente: "5562999990000",
        nome_cliente: "",
        mensagem: "Olá, tudo bem?",
      })
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.cliente_encontrado).toBe(true);

    const linha = cenario.tabelas.atendimentos[0];
    expect(linha.cliente_id).toBe("cli-1");
    expect(linha.vendedor_id).toBe("ven-9");
    expect(linha.status).toBe("aberto");
    expect(linha.prioridade).toBe("normal");
    expect(linha.telefone_cliente).toBe("5562999990000");
    expect(linha.canal).toBe("whatsapp");
    expect(linha.ultima_mensagem).toBe("Olá, tudo bem?");
    // sem nome no payload, o nome vem do cadastro (nada de "Cliente" genérico)
    expect(linha.nome_cliente).toBe("Rede ABC");
    expect(linha.assunto).toBe("Olá, tudo bem?");

    const msg = cenario.tabelas.atendimento_mensagens[0];
    expect(msg.atendimento_id).toBe(json.atendimento_id);
    expect(msg.remetente).toBe("cliente");
    expect(msg.conteudo).toBe("Olá, tudo bem?");
  });

  it("nome enviado pelo balcão prevalece sobre o do cadastro", async () => {
    cenario.tabelas.clientes = [
      {
        id: "cli-1",
        nome_razao_social: "Rede ABC",
        telefone: "62999990000",
        celular: null,
        vendedor_responsavel_id: "ven-9",
      },
    ];

    const res = await POST(
      reqJson("POST", { telefone_cliente: "62999990000", nome_cliente: "Maria do Balcão" })
    );
    await res.json();

    expect(cenario.tabelas.atendimentos[0].nome_cliente).toBe("Maria do Balcão");
  });

  it("sem cliente no cadastro: prioridade alta, sem cliente_id e vendedor padrão do roteamento", async () => {
    const res = await POST(
      reqJson("POST", {
        telefone_cliente: "6233334444",
        mensagem: "novo número",
      })
    );
    const json = await res.json();

    expect(json.cliente_encontrado).toBe(false);
    const linha = cenario.tabelas.atendimentos[0];
    expect(linha.cliente_id).toBeNull();
    expect(linha.prioridade).toBe("alta");
    expect(linha.vendedor_id).toBe("ven-padrao");
    expect(buscarVendedorPadrao).toHaveBeenCalledTimes(1);
    // cliente sem nome → a tela mostra "CLIENTE - <número>"
    expect(linha.nome_cliente).toBe("");
  });

  it("assunto é truncado nos 100 primeiros caracteres (ou vira 'Nova mensagem')", async () => {
    const longo = "x".repeat(150);
    await POST(reqJson("POST", { telefone_cliente: "6233334444", mensagem: longo }));
    expect(cenario.tabelas.atendimentos[0].assunto).toBe("x".repeat(100));

    cenario.limpar();
    cenario.estado.usuario = USUARIO;
    await POST(reqJson("POST", { telefone_cliente: "6233334444" }));
    expect(cenario.tabelas.atendimentos[0].assunto).toBe("Nova mensagem");
  });

  it("usuário de demonstração sempre fica com o atendimento, mesmo com cliente com vendedor", async () => {
    seedPerfil({ id: "u1", cargo: "demonstracao", whatsapp_instance: null });
    cenario.tabelas.clientes = [
      {
        id: "cli-1",
        nome_razao_social: "Rede ABC",
        telefone: "62999990000",
        celular: null,
        vendedor_responsavel_id: "ven-9",
      },
    ];

    await POST(reqJson("POST", { telefone_cliente: "62999990000" }));

    expect(cenario.tabelas.atendimentos[0].vendedor_id).toBe("u1");
  });

  it("cliente encontrado só pelo sufixo do número (55 perdido) conta como encontrado", async () => {
    cenario.tabelas.clientes = [
      {
        id: "cli-1",
        nome_razao_social: "Rede ABC",
        telefone: "5562999990000",
        celular: null,
        vendedor_responsavel_id: null,
      },
    ];

    const res = await POST(reqJson("POST", { telefone_cliente: "62999990000" }));
    const json = await res.json();

    expect(json.cliente_encontrado).toBe(true);
    expect(cenario.tabelas.atendimentos[0].cliente_id).toBe("cli-1");
    // sem vendedor no cadastro → vendedor padrão do roteamento
    expect(cenario.tabelas.atendimentos[0].vendedor_id).toBe("ven-padrao");
  });

  it("erro do insert devolve 500 com a mensagem do Supabase", async () => {
    cenario.estado.erroSimulado = {
      tabela: "atendimentos",
      operacao: "insert",
      error: { message: "chave duplicada", code: "23505" },
    };

    const res = await POST(reqJson("POST", { telefone_cliente: "6233334444" }));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("chave duplicada");
  });
});

describe("POST /api/atendimentos — reabre atendimento já aberto", () => {
  it("atendimento aberto com o MESMO telefone: atualiza em vez de criar outro", async () => {
    seedAtendimentos([
      {
        id: "a1",
        telefone_cliente: "62999990000",
        status: "aberto",
        ultima_mensagem: "antes",
        vendedor_id: "ven-antigo",
      },
    ]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await POST(
      reqJson("POST", {
        telefone_cliente: "62999990000",
        mensagem: "depois",
        nome_cliente: "Maria",
      })
    );
    const json = await res.json();

    expect(json.success).toBe(true);
    expect(json.updated).toBe(true);
    expect(json.atendimento_id).toBe("a1");
    expect(cenario.tabelas.atendimentos).toHaveLength(1);

    const linha = cenario.tabelas.atendimentos[0];
    expect(linha.ultima_mensagem).toBe("depois");
    expect(linha.nome_cliente).toBe("Maria");
    expect(new Date(linha.ultima_mensagem_data).toString()).not.toBe("Invalid Date");
    // histórico recebe a nova mensagem
    expect(cenario.tabelas.atendimento_mensagens).toHaveLength(1);
    expect(cenario.tabelas.atendimento_mensagens[0].atendimento_id).toBe("a1");
    expect(cenario.tabelas.atendimento_mensagens[0].conteudo).toBe("depois");
  });

  it("tolerante: telefone gravado formatado é achado pelos últimos 8 dígitos", async () => {
    seedAtendimentos([
      {
        id: "a1",
        telefone_cliente: "(62) 99999-0000",
        status: "aberto",
        ultima_mensagem_data: "2026-01-01",
      },
    ]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await POST(reqJson("POST", { telefone_cliente: "62999990000", mensagem: "oi" }));
    const json = await res.json();

    expect(json.updated).toBe(true);
    expect(json.atendimento_id).toBe("a1");
    expect(cenario.tabelas.atendimentos).toHaveLength(1);
  });

  it("não reabre atendimento que já está fechado", async () => {
    seedAtendimentos([
      { id: "a1", telefone_cliente: "62999990000", status: "fechado" },
    ]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await POST(reqJson("POST", { telefone_cliente: "62999990000", mensagem: "oi" }));
    const json = await res.json();

    expect(json.updated).toBeUndefined();
    expect(cenario.tabelas.atendimentos).toHaveLength(2);
    expect(json.cliente_encontrado).toBe(false);
  });
});

// ─── PATCH ──────────────────────────────────────────────────────────────

describe("PATCH /api/atendimentos — autorização", () => {
  it("sem usuário logado devolve 401", async () => {
    cenario.estado.usuario = null;
    const res = await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));
    expect(res.status).toBe(401);
  });

  it("sem id devolve 400", async () => {
    const res = await PATCH(reqJson("PATCH", { status: "fechado" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("ID é obrigatório");
  });

  it("não dono e de outra instância: 403", async () => {
    seedPerfil({ id: "u1", cargo: "vendedor", whatsapp_instance: "STK-1" });
    seedAtendimentos([{ id: "a1", vendedor_id: "outr", instancia: "STK-2" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));

    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Sem permissão para alterar este atendimento");
    expect(cenario.tabelas.atendimentos[0].status).toBe("aberto");
  });

  it("dono do atendimento altera normalmente", async () => {
    seedPerfil({ id: "u1", cargo: "vendedor", whatsapp_instance: "STK-1" });
    seedAtendimentos([{ id: "a1", vendedor_id: "u1", instancia: "STK-2" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.atendimento.status).toBe("fechado");
    expect(cenario.tabelas.atendimentos[0].status).toBe("fechado");
  });

  it("mesma instância (sem ser dono) também altera", async () => {
    seedPerfil({ id: "u1", cargo: "vendedor", whatsapp_instance: "STK-1" });
    seedAtendimentos([{ id: "a1", vendedor_id: "outr", instancia: "STK-1" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));
    expect(res.status).toBe(200);
    expect(cenario.tabelas.atendimentos[0].status).toBe("fechado");
  });

  it("gestor altera atendimento de qualquer instância", async () => {
    seedPerfil({ id: "u1", cargo: "gerente_comercial", whatsapp_instance: null });
    seedAtendimentos([{ id: "a1", vendedor_id: "outr", instancia: "STK-9" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));
    expect(res.status).toBe(200);
    expect(cenario.tabelas.atendimentos[0].status).toBe("fechado");
  });
});

describe("PATCH /api/atendimentos — efeitos", () => {
  it("assumir atribui o atendimento ao próprio usuário sem checar permissão", async () => {
    seedPerfil({ id: "u1", cargo: "vendedor", whatsapp_instance: "STK-1" });
    seedAtendimentos([{ id: "a1", vendedor_id: null, instancia: "STK-2" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", assumir: true }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.atendimento.vendedor_id).toBe("u1");
    expect(cenario.tabelas.atendimentos[0].vendedor_id).toBe("u1");
  });

  it("transferir marca transbordado e carimbo de data", async () => {
    seedPerfil({ id: "u1", cargo: "diretor", whatsapp_instance: null });
    seedAtendimentos([{ id: "a1", vendedor_id: "u1" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", vendedor_id: "ven-novo" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.atendimento.vendedor_id).toBe("ven-novo");
    expect(cenario.tabelas.atendimentos[0].transbordado).toBe(true);
    expect(
      new Date(cenario.tabelas.atendimentos[0].data_transbordo).toString()
    ).not.toBe("Invalid Date");
  });

  it("nao_lido booleano é aplicado (marcar como lido)", async () => {
    seedPerfil({ id: "u1", cargo: "diretor", whatsapp_instance: null });
    seedAtendimentos([{ id: "a1", nao_lido: true }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    const res = await PATCH(reqJson("PATCH", { id: "a1", nao_lido: false }));
    await res.json();

    expect(cenario.tabelas.atendimentos[0].nao_lido).toBe(false);
  });

  it("não envia colunas a mais: só o que veio no corpo", async () => {
    seedPerfil({ id: "u1", cargo: "diretor", whatsapp_instance: null });
    seedAtendimentos([{ id: "a1", status: "aberto", nome_cliente: "Maria" }]);
    cenario.tabelas.atendimentos[0].id = "a1";

    await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));
    const linha = cenario.tabelas.atendimentos[0];

    expect(linha.status).toBe("fechado");
    expect(linha.nome_cliente).toBe("Maria");
    expect("transbordado" in linha).toBe(false);
    expect("vendedor_id" in linha && linha.vendedor_id).toBeFalsy();
  });

  it("atendimento inexistente devolve 500 com 'Atendimento não encontrado'", async () => {
    seedPerfil({ id: "u1", cargo: "diretor", whatsapp_instance: null });

    const res = await PATCH(reqJson("PATCH", { id: "nao-existe", status: "fechado" }));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("Atendimento não encontrado");
  });

  it("erro do Supabase devolve 500 com a mensagem", async () => {
    seedPerfil({ id: "u1", cargo: "diretor", whatsapp_instance: null });
    cenario.estado.erroSimulado = {
      tabela: "atendimentos",
      operacao: "update",
      error: { message: "RLS negou", code: "42501" },
    };

    const res = await PATCH(reqJson("PATCH", { id: "a1", status: "fechado" }));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("RLS negou");
    expect(json.details.code).toBe("42501");
  });
});
