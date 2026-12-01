/**
 * Módulo VENDAS (24/11) — rota /api/vendas.
 *
 * Contexto: a página /vendas existia órfã (sem item no menu) e o POST morria
 * no banco porque a rota inseria colunas que a tabela `vendas` não tinha
 * (`numero_pedido`, `valor_final`, `forma_pagamento`…) e usava nomes de coluna
 * errados em `venda_itens` (`valor_unitario` em vez de `preco_unitario`).
 *
 * Cobre aqui o contrato da rota:
 *  - GET: 401, filtro por vendedor (vendedor vê o dele, gestor vê tudo),
 *    busca por nome do cliente (embed da FK) e os stats agregados;
 *  - POST: validação, recálculo de valor_final NO SERVIDO (não confia no
 *    cliente), número do pedido sequencial, itens e — o bug real — desfazer a
 *    venda quando o insert dos itens falha (hoje a venda fica órfã e o cliente
 *    que retenta acaba duplicando o pedido).
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  return {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: cenario.estado.usuario },
          error: cenario.estado.usuario ? null : { message: "no session" },
        }),
      },
      from: (tabela: string) => cenario.builder(tabela),
    }),
  };
});

import { cenario } from "@/lib/testes/supabase-fake";
import { GET, POST } from "./route";

function get(url = "http://localhost/api/vendas", token = "tok-ok") {
  return new NextRequest(url, {
    method: "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

function post(body: any, token = "tok-ok") {
  return new NextRequest("http://localhost/api/vendas", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function logar(id: string, cargo: string) {
  cenario.estado.usuario = { id, email: `${id}@x.com`, cargo };
}

/**
 * Dia do MÊS CORRENTE em AAAA-MM-DD.
 * A rota GET filtra por periodo=mes (padrão) usando o mês de hoje, então
 * data fixa envelhece: em 30/11 os testes passavam e na virada para 01/12
 * tudo caiu para fora do filtro. Por isso as datas daqui são relativas.
 */
function noMes(dia: number): string {
  const hoje = new Date();
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

const VENDA_BASE = {
  cliente_id: "cli-1",
  data_venda: noMes(24),
  valor_total: 1000,
};

beforeEach(() => {
  cenario.limpar();
  cenario.tabelas.profiles.push(
    { id: "ven-1", cargo: "vendedor" },
    { id: "ger-1", cargo: "gerente_comercial" }
  );
  cenario.tabelas.clientes.push({
    id: "cli-1",
    nome_razao_social: "Padaria São João",
  });
  cenario.tabelas.clientes.push({
    id: "cli-2",
    nome_razao_social: "Supermercado Central",
  });
  cenario.tabelas.vendas.push(
    {
      id: "v-1",
      cliente_id: "cli-1",
      vendedor_id: "ven-1",
      valor_total: 500,
      valor_final: 500,
      status: "confirmada",
      data_venda: noMes(10),
      numero_pedido: "V001",
      created_at: `${noMes(10)}T08:00:00.000Z`,
    },
    {
      id: "v-2",
      cliente_id: "cli-2",
      vendedor_id: "ger-1",
      valor_total: 800,
      valor_final: 750,
      status: "confirmada",
      data_venda: noMes(12),
      numero_pedido: "V002",
      created_at: `${noMes(12)}T09:00:00.000Z`,
    }
  );
});

describe("GET /api/vendas", () => {
  it("recusa sem token e com token inválido (401)", async () => {
    expect((await GET(get("http://localhost/api/vendas", ""))).status).toBe(401);
    cenario.estado.usuario = null;
    expect((await GET(get())).status).toBe(401);
  });

  it("vendedor comum vê só as próprias vendas; gestor vê todas", async () => {
    logar("ven-1", "vendedor");
    const doVendedor = await GET(get());
    expect(doVendedor.status).toBe(200);
    const corpoVendedor = await doVendedor.json();
    expect(corpoVendedor.vendas).toHaveLength(1);
    expect(corpoVendedor.vendas[0].id).toBe("v-1");

    logar("ger-1", "gerente_comercial");
    const doGestor = await GET(get());
    const corpoGestor = await doGestor.json();
    expect(corpoGestor.vendas).toHaveLength(2);
  });

  it("busca por nome do cliente (embed da FK) filtra corretamente", async () => {
    logar("ger-1", "diretor");
    const res = await GET(
      new NextRequest("http://localhost/api/vendas?q=padaria", {
        method: "GET",
        headers: { Authorization: "Bearer tok-ok" },
      })
    );
    const corpo = await res.json();
    expect(corpo.vendas).toHaveLength(1);
    expect(corpo.vendas[0].id).toBe("v-1");
  });

  it("devolve stats agregados (total de vendas, faturado e ticket médio)", async () => {
    logar("ger-1", "admin");
    const res = await GET(get());
    const corpo = await res.json();
    expect(corpo.stats.total_vendas).toBe(2);
    expect(corpo.stats.total_faturado).toBe(1250);
    expect(corpo.stats.ticket_medio).toBe(625);
  });
});

describe("POST /api/vendas", () => {
  it("recusa sem token (401) e sem campos obrigatórios (400)", async () => {
    expect((await POST(post(VENDA_BASE, ""))).status).toBe(401);

    logar("ven-1", "vendedor");
    const semCliente = await POST(post({ ...VENDA_BASE, cliente_id: null }));
    expect(semCliente.status).toBe(400);
    const semValores = await POST(
      post({ ...VENDA_BASE, valor_total: null, valor_final: null })
    );
    expect(semValores.status).toBe(400);
  });

  it("cria a venda com número do pedido sequencial e os itens", async () => {
    logar("ven-1", "vendedor");
    const res = await POST(
      post({
        ...VENDA_BASE,
        valor_desconto: 100,
        valor_frete: 50,
        itens: [
          {
            produto_id: "prod-1",
            quantidade: 2,
            valor_unitario: 500,
            valor_total: 1000,
          },
        ],
      })
    );
    expect(res.status).toBe(200);
    const corpo = await res.json();
    expect(corpo.success).toBe(true);
    // sequencial: a última é V002 → nova é V003
    expect(corpo.venda.numero_pedido).toBe("V003");
    expect(corpo.venda.vendedor_id).toBe("ven-1");

    expect(cenario.tabelas.venda_itens).toHaveLength(1);
    expect(cenario.tabelas.venda_itens[0].venda_id).toBe(corpo.venda.id);
    expect(cenario.tabelas.venda_itens[0].produto_id).toBe("prod-1");
  });

  it("recalcula valor_final no servidor (desconto e frete), não confia no cliente", async () => {
    logar("ven-1", "vendedor");
    const res = await POST(
      post({
        ...VENDA_BASE,
        valor_desconto: 100,
        valor_frete: 50,
        // cliente mandou valor_final errado de propósito
        valor_final: 999999,
      })
    );
    const corpo = await res.json();
    // 1000 - 100 + 50 = 950
    expect(corpo.venda.valor_final).toBe(950);
    expect(corpo.venda.valor_desconto).toBe(100);
    expect(corpo.venda.valor_frete).toBe(50);
  });

  it("BUG: quando o insert dos itens falha, desfaz a venda (não deixa órfã)", async () => {
    logar("ven-1", "vendedor");
    const antes = cenario.tabelas.vendas.length;

    cenario.estado.erroSimulado = {
      tabela: "venda_itens",
      operacao: "insert",
      error: { message: 'column "valor_unitario" does not exist', code: "42703" },
    };

    const res = await POST(
      post({
        ...VENDA_BASE,
        itens: [
          { produto_id: "prod-1", quantidade: 1, valor_unitario: 100, valor_total: 100 },
        ],
      })
    );

    expect(res.status).toBe(500);
    // a venda criada foi desfeita — nada de pedido sem itens
    expect(cenario.tabelas.vendas.length).toBe(antes);

    cenario.estado.erroSimulado = null;
  });

  it("aceita venda sem itens (só cabeçalho do pedido)", async () => {
    logar("ven-1", "vendedor");
    const res = await POST(post(VENDA_BASE));
    expect(res.status).toBe(200);
    expect(cenario.tabelas.venda_itens).toHaveLength(0);
  });
});
