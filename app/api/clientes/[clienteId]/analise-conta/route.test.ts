/**
 * POST /api/clientes/[clienteId]/analise-conta — passo 2 do fluxo único
 * ("Análise da Conta"): lê foto/PDF, grava o que casa com colunas reais,
 * vira a linha do kanban em ANALISADA, cria as abas da IA e os cards do funil.
 * O Supabase aqui é o cliente de serviço criado direto por
 * `@supabase/supabase-js` — por isso o mock é nesse módulo.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/supabase-js", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    createClient: () => ({
      from: (t: string) => cenario.builder(t),
      storage: cenario.storage,
      auth: {
        getUser: async () => ({
          data: { user: cenario.estado.usuario },
          error: cenario.estado.usuario ? null : new Error("no session"),
        }),
      },
    }),
  };
});

vi.mock("@/lib/ia/pdf-texto", () => ({ extrairTextoPdf: vi.fn() }));

vi.mock("@/lib/ia/analisar-fatura", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ia/analisar-fatura")>();
  return { ...real, analisarFatura: vi.fn(), analisarFaturaTexto: vi.fn() };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { analisarFatura, analisarFaturaTexto, diagFatura } from "@/lib/ia/analisar-fatura";
import { extrairTextoPdf } from "@/lib/ia/pdf-texto";
import type { ResumoFatura } from "@/lib/ia/analisar-fatura";
import { diaDeHoje } from "@/lib/clientes/analise-conta";
import { POST } from "./route";

const HOJE = diaDeHoje();
const AUTH = String.fromCharCode(66) + "earer tok-1";
const BUCKET = "faturas-contas";
const TEXTO = "CONSUMO: 342 kWh\nTOTAL A PAGAR R$ 1.234,56";

function resumo(): ResumoFatura {
  return {
    concessionaria: "Copasa",
    uc: "2.709.771.018-81",
    titular: "Rede ABC",
    cnpj_cpf: "12345678000199",
    vencimento: "10/12/2026",
    consumo: "1.234,56",
    valor: "850,00",
    grupo: "B",
    contratacao_livre: false,
    cnae_principal: null,
    consumo_ponta: null,
    energia_injetada: null,
    uc_geradora: null,
    uc_consumidora: null,
  };
}

function req(
  form: Record<string, any> = { arquivo: new File(["x"], "conta.png", { type: "image/png" }) },
  cabecalhos: Record<string, string> = { authorization: AUTH }
) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(form)) fd.append(k, v as any);
  return new NextRequest("http://test/api/clientes/c1/analise-conta", {
    method: "POST",
    headers: cabecalhos,
    body: fd,
  });
}

const params = { params: { clienteId: "c1" } };

beforeEach(() => {
  cenario.limpar();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  cenario.estado.usuario = { id: "u1", email: "vendedor@stk.com" };
  cenario.tabelas.clientes = [
    { id: "c1", nome_razao_social: "Rede ABC", vendedor_responsavel_id: "ven-1" },
  ];
  cenario.tabelas.cliente_pasta_linhas = [
    {
      id: "l1",
      cliente_id: "c1",
      linha: "gestao_fatura",
      created_at: "2026-01-01",
      dados: { dia: HOJE, competencia: "2026-01", valor: 100, consumo_kwh: 300, situacao: "Pendente", fluxo: "recebida" },
    },
  ];
  cenario.tabelas.oportunidades = [];
  vi.mocked(analisarFatura).mockResolvedValue(resumo());
  vi.mocked(analisarFaturaTexto).mockResolvedValue(resumo());
  vi.mocked(extrairTextoPdf).mockResolvedValue(TEXTO);
  diagFatura.erro = null;
});

afterEach(() => {
  cenario.estado.tabelaQuebrada = null;
  diagFatura.erro = null;
});
describe("POST /api/clientes/[clienteId]/analise-conta", () => {
  it("401 sem cabeçalho de autorização", async () => {
    const res = await POST(req({}, {}), params);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toContain("autenticado");
  });

  it("401 quando o token não devolve usuário", async () => {
    cenario.estado.usuario = null;
    expect((await POST(req(), params)).status).toBe(401);
  });

  it("400 quando não vem arquivo nem linha_id", async () => {
    const res = await POST(req({}), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Envie o arquivo");
  });

  it("415 quando o arquivo não é imagem nem PDF", async () => {
    const res = await POST(
      req({ arquivo: new File(["x"], "conta.zip", { type: "application/zip" }) }),
      params
    );
    expect(res.status).toBe(415);
    expect((await res.json()).error).toContain("jpg/png/heic");
  });

  it("422 quando o PDF não tem texto legível", async () => {
    vi.mocked(extrairTextoPdf).mockResolvedValue("   ");
    const res = await POST(
      req({ arquivo: new File(["x"], "conta.pdf", { type: "application/pdf" }) }),
      params
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.detalhe).toBe("pdf_sem_texto");
    expect(analisarFaturaTexto).not.toHaveBeenCalled();
  });

  it("422 quando o PDF não abre (ilegível) — detalhe pdf_ilegivel", async () => {
    vi.mocked(extrairTextoPdf).mockRejectedValue(new Error("PDF ilegível"));
    const res = await POST(
      req({ arquivo: new File(["x"], "conta.pdf", { type: "application/pdf" }) }),
      params
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.detalhe).toBe("pdf_ilegivel");
    expect(body.error).toContain("PDF");
    expect(analisarFaturaTexto).not.toHaveBeenCalled();
  });

  it("422 quando a IA não devolve nada legível (foto)", async () => {
    vi.mocked(analisarFatura).mockResolvedValue({
      ...resumo(), concessionaria: null, uc: null, valor: null,
    });
    const res = await POST(req(), params);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.detalhe).toBe("ia_vazia");
    expect(body.error).toContain("nítida");
  });

  it("422 com o erro real do provedor em detalhe (ia: ...)", async () => {
    diagFatura.erro = "timeout";
    vi.mocked(analisarFatura).mockResolvedValue({
      ...resumo(), concessionaria: null, uc: null, valor: null,
    });
    const res = await POST(req(), params);
    expect(res.status).toBe(422);
    expect((await res.json()).detalhe).toBe("ia: timeout");
  });

  it("foto: grava colunas reais, vira a linha do dia em ANALISADA e cria abas + cards", async () => {
    const res = await POST(req(), params);
    expect(res.status).toBe(200);
    const body = await res.json();

    // a IA foi chamada com os bytes da imagem
    expect(analisarFatura).toHaveBeenCalledTimes(1);
    expect(analisarFaturaTexto).not.toHaveBeenCalled();
    const chamada = vi.mocked(analisarFatura).mock.calls[0][0];
    expect(chamada.mimeTipo).toBe("image/png");
    expect(Buffer.from(chamada.base64, "base64").toString()).toBe("x");

    // o que casou com colunas reais foi salvo no cliente
    expect(body.salvo).toBe(true);
    expect(body.camposSalvos).toEqual(["concessionaria", "instalacao", "vencimento_fatura"]);
    const cli = cenario.tabelas.clientes[0] as any;
    expect(cli.concessionaria).toBe("Copasa");
    expect(cli.instalacao).toBe("2.709.771.018-81");
    expect(cli.vencimento_fatura).toBe("10/12/2026");

    // a linha do kanban vira ANALISADA sem perder o valor já lido no PDF
    expect(body.faturaCompletada).toBe(true);
    const linha = (cenario.tabelas.cliente_pasta_linhas as any[])[0];
    expect(linha.dados.fluxo).toBe("analise-concluida");
    expect(linha.dados.situacao).toBe("Conferida");
    expect(linha.dados.valor).toBe(100);
    expect(linha.dados.consumo_kwh).toBe(300);
    expect(linha.dados.resumo_analise.uc).toBe("2.709.771.018-81");

    // FASE A: regras comerciais
    const ml = (body.oportunidades as any[]).find((o) => o.produto === "mercado_livre");
    expect(ml.status).toBe("identificada");
    // FASE C: produtos com aba viram linha com origem IA (nunca duplica)
    expect(body.abasCriadas).toContain("mercado_livre");
    const aba = (cenario.tabelas.cliente_pasta_linhas as any[]).find(
      (l) => l.linha === "mercado_livre"
    );
    expect(aba.dados.origem).toBe("IA");

    // cards do funil (os dois, idempotentes)
    expect(body.cardsFunil).toEqual({ recebida: "criado", analisada: "criado" });
    const cards = cenario.tabelas.oportunidades as any[];
    expect(cards.map((c) => c.titulo).sort()).toEqual(["Fatura Analisada", "Fatura Recebida"]);
    const analisado = cards.find((c) => c.titulo === "Fatura Analisada");
    expect(analisado.etapa).toBe("recebeu_conta");
    expect(analisado.uc).toBe("2.709.771.018-81");
    expect(analisado.consumo_kwh).toBe(1235); // inteiro: coluna é INTEGER
    expect(analisado.valor_venda).toBe(850);
    expect(cards[0].vendedor_id).toBe("u1");
  });
});

describe("POST .../analise-conta — PDF, idempotência e falhas", () => {
  const pdf = { arquivo: new File(["x"], "conta.pdf", { type: "application/pdf" }) };

  it("PDF: usa o caminho de texto (analisarFaturaTexto) e completa a conta", async () => {
    const res = await POST(req(pdf), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(vi.mocked(extrairTextoPdf).mock.calls.length).toBe(1);
    expect(vi.mocked(extrairTextoPdf).mock.calls[0][0].toString()).toBe("x");
    expect(analisarFaturaTexto).toHaveBeenCalledWith(TEXTO);
    expect(analisarFatura).not.toHaveBeenCalled();
    expect(body.faturaCompletada).toBe(true);
    expect(body.resumo.valor).toBe("850,00");
  });

  it("sem nenhuma linha: cria a linha já ANALISADA com dia de hoje", async () => {
    cenario.tabelas.cliente_pasta_linhas = [];
    const body = await (await POST(req(), params)).json();
    expect(body.faturaCompletada).toBe(true);
    const gestao = (cenario.tabelas.cliente_pasta_linhas as any[]).filter(
      (l) => l.linha === "gestao_fatura"
    );
    expect(gestao).toHaveLength(1);
    expect(gestao[0].dados.dia).toBe(HOJE);
    expect(gestao[0].dados.fluxo).toBe("analise-concluida");
  });

  it("cards do funil já existem → não duplica (ja_existia)", async () => {
    cenario.tabelas.oportunidades = [
      { id: "o1", cliente_id: "c1", titulo: "Fatura Recebida", etapa: "recebeu_conta" },
      { id: "o2", cliente_id: "c1", titulo: "Fatura Analisada", etapa: "recebeu_conta" },
    ];
    const body = await (await POST(req(), params)).json();
    expect(body.cardsFunil).toEqual({ recebida: "ja_existia", analisada: "ja_existia" });
    expect(cenario.tabelas.oportunidades).toHaveLength(2);
  });

  it("aba da IA já existe → não cria linha duplicada", async () => {
    (cenario.tabelas.cliente_pasta_linhas as any[]).push({
      id: "lx", cliente_id: "c1", linha: "mercado_livre", dados: { origem: "manual" },
    });
    const body = await (await POST(req(), params)).json();
    expect(body.abasCriadas).not.toContain("mercado_livre");
    const iguais = (cenario.tabelas.cliente_pasta_linhas as any[]).filter(
      (l) => l.linha === "mercado_livre"
    );
    expect(iguais).toHaveLength(1);
  });

  it("não dá para gravar a linha → faturaCompletada false e NENHUM card criado", async () => {
    cenario.estado.tabelaQuebrada = "cliente_pasta_linhas";
    const body = await (await POST(req(), params)).json();
    expect(body.faturaCompletada).toBe(false);
    expect(body.cardsFunil).toEqual({});
    expect(body.abasCriadas).toEqual([]);
    expect(cenario.tabelas.oportunidades).toHaveLength(0);
  });

  it("falha no card fica visível em cardsFunil (falhou: ...)", async () => {
    cenario.estado.tabelaQuebrada = "oportunidades";
    const body = await (await POST(req(), params)).json();
    expect(body.faturaCompletada).toBe(true);
    expect(String(body.cardsFunil.recebida)).toContain("falhou");
    expect(cenario.tabelas.oportunidades).toHaveLength(0);
  });

  it("enriquece: cliente que só existe na view ganha a linha em `clientes`", async () => {
    cenario.tabelas.clientes = [];
    cenario.tabelas.v_unified_clientes = [
      { id: "c1", nome: "Padaria Central", vendedor_id: "ven-1" },
    ];
    const body = await (await POST(req(), params)).json();
    expect(body.salvo).toBe(true);
    const criado = cenario.tabelas.clientes.find((c: any) => c.id === "c1");
    expect(criado?.nome_razao_social).toBe("Padaria Central");
    const card = (cenario.tabelas.oportunidades as any[])[0];
    expect(card.cliente_nome).toBe("Padaria Central");
  });
});

describe("POST .../analise-conta — reanalisar (linha_id)", () => {
  async function guardarArquivo(caminho = "c1/176-conta.pdf") {
    await cenario.storage.createBucket("faturas-contas");
    await cenario.storage.from("faturas-contas").upload(caminho, Buffer.from("%PDF-1.4 conta"));
  }

  it("404 quando a linha_id não existe", async () => {
    const res = await POST(req({ linha_id: "nao-existe" }), params);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain("não encontrada");
  });

  it("404 quando a linha pertence a OUTRO cliente", async () => {
    (cenario.tabelas.cliente_pasta_linhas as any[]).push({
      id: "outra", cliente_id: "c2", linha: "gestao_fatura", dados: {},
    });
    const res = await POST(req({ linha_id: "outra" }), params);
    expect(res.status).toBe(404);
  });

  it("422 quando a linha não tem o arquivo guardado (linha antiga)", async () => {
    const res = await POST(req({ linha_id: "l1" }), params);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.detalhe).toBe("sem_arquivo_guardado");
    expect(body.error).toContain("não tem o arquivo guardado");
    expect(analisarFaturaTexto).not.toHaveBeenCalled();
  });

  it("422 quando o arquivo sumiu do Storage", async () => {
    (cenario.tabelas.cliente_pasta_linhas as any[])[0].dados.arquivo = "c1/perdeu.pdf";
    const res = await POST(req({ linha_id: "l1" }), params);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("Não consegui abrir");
  });

  it("reanalisar: relê o PDF guardado e marca AQUELA linha (de outro dia) sem criar outra", async () => {
    await guardarArquivo();
    const linha = (cenario.tabelas.cliente_pasta_linhas as any[])[0];
    linha.dados.dia = "2020-05-05";
    linha.dados.arquivo = "c1/176-conta.pdf";
    linha.dados.arquivo_mime = "application/pdf";

    const res = await POST(req({ linha_id: "l1" }), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.faturaCompletada).toBe(true);
    expect(analisarFaturaTexto).toHaveBeenCalledWith(TEXTO);
    expect(analisarFatura).not.toHaveBeenCalled();

    const gestao = (cenario.tabelas.cliente_pasta_linhas as any[]).filter(
      (l) => l.linha === "gestao_fatura"
    );
    expect(gestao).toHaveLength(1);
    expect(gestao[0].id).toBe("l1");
    expect(gestao[0].dados.dia).toBe("2020-05-05");
    expect(gestao[0].dados.fluxo).toBe("analise-concluida");
    expect(gestao[0].dados.situacao).toBe("Conferida");
    expect(body.cardsFunil.recebida).toBe("criado");
  });
});
