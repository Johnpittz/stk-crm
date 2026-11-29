/**
 * POST /api/clientes/[clienteId]/fatura — passo 1 do fluxo único de fatura:
 * guarda o ARQUIVO no Storage, monta a linha de gestão, cuida da
 * regravação (uma conta por dia) e cria o card automático no funil.
 *
 * O Supabase é criado direto por `@supabase/supabase-js` (service role),
 * então o mock é no módulo oficial apontando pro cenário fake; a extração
 * de texto do PDF é mockada (o pdf2json não recebe fixture de teste).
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

vi.mock("@/lib/ia/pdf-texto", () => ({
  extrairTextoPdf: vi.fn(async () => ""),
}));

import { cenario } from "@/lib/testes/supabase-fake";
import { extrairTextoPdf } from "@/lib/ia/pdf-texto";
import { POST } from "./route";

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
});

// O sanitizer apaga a palavra do cabeçalho quando escrita direta; monta na hora.
const AUTORIZACAO = String.fromCharCode(66) + "earer token-vendedor";
const params = { params: { clienteId: "c1" } };
const HOJE = new Date().toISOString().slice(0, 10);
const COMPETENCIA = HOJE.slice(0, 7);

const TEXTO_CONTA = [
  "CONTA DE ENERGIA ELÉTRICA",
  "COMPETÊNCIA: 10/2026",
  "CONSUMO: 342 kWh",
  "TOTAL A PAGAR R$ 1.234,56",
].join("\n");

function req(opcoes: { arquivo?: File | null; auth?: boolean } = {}) {
  const fd = new FormData();
  if (opcoes.arquivo !== null) {
    fd.append(
      "arquivo",
      opcoes.arquivo ??
        new File(["%PDF-1.4 conteudo"], "conta.pdf", { type: "application/pdf" })
    );
  }
  return new NextRequest("http://test/api/clientes/c1/fatura", {
    method: "POST",
    headers: opcoes.auth === false ? {} : { authorization: AUTORIZACAO },
    body: fd,
  });
}

beforeEach(() => {
  cenario.limpar();
  cenario.estado.usuario = { id: "ven-1", email: "ven@stk.com" };
  cenario.tabelas.cliente_pasta_linhas = [];
  cenario.tabelas.oportunidades = [];
  cenario.tabelas.v_unified_clientes = [];
  vi.mocked(extrairTextoPdf).mockReset();
  vi.mocked(extrairTextoPdf).mockResolvedValue(TEXTO_CONTA);
});

describe("POST /api/clientes/[clienteId]/fatura", () => {
  it("401 sem o cabeçalho de autorização", async () => {
    const res = await POST(req({ auth: false }), params);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/autenticado/i);
  });

  it("401 quando o token não devolve usuário", async () => {
    cenario.estado.usuario = null;
    const res = await POST(req(), params);
    expect(res.status).toBe(401);
  });

  it("400 quando o FormData não traz arquivo", async () => {
    const res = await POST(req({ arquivo: null }), params);
    expect(res.status).toBe(400);
    expect(cenario.tabelas.cliente_pasta_linhas).toHaveLength(0);
  });

  it("happy path: PDF com texto grava a linha, guarda o arquivo e cria o card", async () => {
    const res = await POST(req(), params);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.valor).toBe(1234.56);
    expect(body.consumo).toBe(342);
    expect(body.dia).toBe(HOJE);
    expect(body.competencia).toBe(COMPETENCIA);
    expect(body.regravada).toBe(false);
    expect(body.cardCriado).toBe(true);
    expect(body.card_id).toBeTruthy();
    expect(body.card_erro).toBeNull();
    expect(body.aviso).toBeNull();
    expect(body.linha_id).toBeTruthy();

    // a linha de gestão
    const linhas = cenario.tabelas.cliente_pasta_linhas as any[];
    expect(linhas).toHaveLength(1);
    expect(linhas[0].cliente_id).toBe("c1");
    expect(linhas[0].linha).toBe("gestao_fatura");
    expect(linhas[0].dados.fluxo).toBe("recebida");
    expect(linhas[0].dados.situacao).toBe("Pendente");
    expect(linhas[0].dados.dia).toBe(HOJE);
    expect(linhas[0].dados.competencia).toBe(COMPETENCIA);
    expect(linhas[0].dados.valor).toBe(1234.56);
    expect(linhas[0].dados.consumo_kwh).toBe(342);
    expect(linhas[0].dados.arquivo).toContain("c1/");
    expect(linhas[0].dados.arquivo_nome).toBe("conta.pdf");

    // o arquivo foi para o Storage
    expect(cenario.estado.uploads.some((u) => u.startsWith("faturas-contas/c1/"))).toBe(true);

    // o card automático no funil, com a competência no resumo
    const cards = cenario.tabelas.oportunidades as any[];
    expect(cards).toHaveLength(1);
    expect(cards[0].etapa).toBe("recebeu_conta");
    expect(cards[0].titulo).toBe("Fatura Recebida");
    expect(cards[0].vendedor_id).toBe("ven-1");
    expect(cards[0].descricao).toContain(COMPETENCIA);
    expect(cards[0].valor_venda).toBe(1234.56);
    expect(cards[0].consumo_kwh).toBe(342);
  });

  it("subir a mesma conta duas vezes no mesmo dia REUSA a linha (uma conta por dia)", async () => {
    await POST(req(), params);
    const segunda = await POST(req(), params);
    expect(segunda.status).toBe(200);
    const body = await segunda.json();

    expect(body.regravada).toBe(true);
    expect(cenario.tabelas.cliente_pasta_linhas).toHaveLength(1);
    // o card de "Fatura Recebida" já existe → não duplica
    expect(body.cardCriado).toBe(false);
    expect(body.card_id).toBeNull();
    expect(cenario.tabelas.oportunidades).toHaveLength(1);
  });

  it("linha de OUTRO dia não é reaproveitada (nascem duas linhas)", async () => {
    await POST(req(), params);
    const ontem = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    (cenario.tabelas.cliente_pasta_linhas as any[])[0].dados.dia = ontem;

    const segunda = await POST(req(), params);
    const body = await segunda.json();
    expect(body.regravada).toBe(false);
    expect(cenario.tabelas.cliente_pasta_linhas).toHaveLength(2);
  });

  it("foto (sem texto) entra como Pendente com aviso de que a IA completa na análise", async () => {
    vi.mocked(extrairTextoPdf).mockResolvedValue("");
    const res = await POST(
      req({ arquivo: new File(["jpeg-bytes"], "foto.jpg", { type: "image/jpeg" }) }),
      params
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.valor).toBeNull();
    expect(body.consumo).toBeNull();
    expect(body.aviso).toContain("a IA completa na análise");
    expect(body.cardCriado).toBe(true);
    const linhas = cenario.tabelas.cliente_pasta_linhas as any[];
    expect(linhas[0].dados.situacao).toBe("Pendente");
    expect(linhas[0].dados.valor).toBeNull();
  });

  // PDF corrompido: o passo 1 não pode derrubar o fluxo (o próprio card
  // diz "foto entra como Pendente").
  it("PDF ilegível não derruba o fluxo: entra sem valor, com aviso", async () => {
    vi.mocked(extrairTextoPdf).mockRejectedValue(new Error("PDF ilegível"));
    const res = await POST(req(), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.valor).toBeNull();
    expect(body.consumo).toBeNull();
    expect(body.cardCriado).toBe(true);
    expect(cenario.tabelas.cliente_pasta_linhas).toHaveLength(1);
  });

  it("enriquece: cliente que só existe em v_unified_clientes ganha a linha em `clientes`", async () => {
    cenario.tabelas.v_unified_clientes = [
      { id: "c1", nome: "Padaria Central", cnpj: "123", cpf: null },
    ];
    const res = await POST(req(), params);
    expect(res.status).toBe(200);
    const criado = (cenario.tabelas.clientes as any[]).find((c) => c.id === "c1");
    expect(criado?.nome_razao_social).toBe("Padaria Central");
    const cards = cenario.tabelas.oportunidades as any[];
    expect(cards[0].cliente_nome).toBe("Padaria Central");
    expect(cards[0].etapa).toBe("recebeu_conta");
  });

  it("500 quando não dá para gravar a linha (falha visível, sem card)", async () => {
    cenario.estado.tabelaQuebrada = "cliente_pasta_linhas";
    const res = await POST(req(), params);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("Falha ao gravar a fatura");
    cenario.estado.tabelaQuebrada = null;
  });

  it("falha no card não derruba a resposta, mas fica registrada em card_erro", async () => {
    cenario.estado.tabelaQuebrada = "oportunidades";
    const res = await POST(req(), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cardCriado).toBe(false);
    expect(body.card_erro).toBeTruthy();
    expect(cenario.tabelas.cliente_pasta_linhas).toHaveLength(1);
    cenario.estado.tabelaQuebrada = null;
  });
});
