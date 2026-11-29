import { createClient } from "@/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";

/**
 * Módulo VENDAS — GET (lista + stats) e POST (lançar venda com itens).
 *
 * 24/11/2026 — o POST morria no banco: ele inseria colunas que a tabela
 * `vendas` não tinha (`numero_pedido`, `valor_final`, `forma_pagamento`…) e
 * usava nomes errados em `venda_itens` (`valor_unitario` em vez de
 * `preco_unitario`). Toda tentativa de lançar venda falhava com "column does
 * not exist" — por isso o módulo nunca saiu do papel. A migration 107 alinha
 * o banco às colunas que a interface usa.
 *
 * Correções desta rodada:
 *  - `valor_final` é recalculado NO SERVIDO (valor_total − desconto + frete);
 *    não se confia no valor mandado pelo cliente;
 *  - se o insert dos itens falhar, a venda criada é DESFEITA (compensação) —
 *    antes ficava um pedido órfão sem itens e o retry duplicava o número;
 *  - itens são validados antes de qualquer escrita.
 */

/** Garante um client awaitável (o createClient do projeto é async). */
async function clienteAuth(token: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(token);
  return { supabase, user: error ? null : user };
}

function lerToken(request: NextRequest) {
  return (request.headers.get("authorization") || "").replace("Bearer ", "").trim();
}

export async function GET(request: NextRequest) {
  const token = lerToken(request);
  if (!token) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  const { supabase, user } = await clienteAuth(token);
  if (!user) {
    return NextResponse.json({ error: "Token inválido" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const busca = searchParams.get("q") || "";
  const status = searchParams.get("status") || "todos";
  const periodo = searchParams.get("periodo") || "mes";

  // Verifica papel do usuário para controle de acesso (Fase 4)
  const { data: meuPerfil } = await supabase
    .from("profiles")
    .select("cargo")
    .eq("id", user.id)
    .single();
  const isGestor = ["diretor", "admin", "gerente_comercial"].includes(
    meuPerfil?.cargo || ""
  );

  // Filtro de período
  const hoje = new Date();
  let dataInicio: Date;

  switch (periodo) {
    case "semana":
      dataInicio = new Date(hoje.getTime() - 7 * 24 * 60 * 60 * 1000);
      break;
    case "ano":
      dataInicio = new Date(hoje.getFullYear(), 0, 1);
      break;
    case "mes":
    default:
      dataInicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
      break;
  }
  const dataInicioStr = dataInicio.toISOString().split("T")[0];

  // Query principal com LIMIT (evita retornar milhares de registros)
  const limite = Math.min(parseInt(searchParams.get("limite") || "100", 10), 500);

  let query = supabase
    .from("vendas")
    .select("*, clientes(nome_razao_social)", { count: "exact" })
    .gte("data_venda", dataInicioStr);

  // Vendedor comum só vê suas próprias vendas
  if (!isGestor) {
    query = query.eq("vendedor_id", user.id);
  }

  if (busca) {
    query = query.ilike("clientes.nome_razao_social", `%${busca}%`);
  }

  if (status !== "todos") {
    query = query.eq("status", status);
  }

  const { data: vendas, error, count } = await query
    .order("data_venda", { ascending: false })
    .limit(limite);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Stats — query agregada leve (só sum/count, sem dados)
  let statsQuery = supabase
    .from("vendas")
    .select("valor_final.sum(), count()")
    .gte("data_venda", dataInicioStr);
  if (!isGestor) {
    statsQuery = statsQuery.eq("vendedor_id", user.id);
  }
  const { data: aggData } = await statsQuery.single();

  const soma = Number(aggData?.sum) || 0;
  const total = Number(aggData?.count) || 0;
  const stats = {
    total_vendas: count ?? total,
    total_faturado: soma,
    ticket_medio: total > 0 ? soma / total : 0,
  };

  return NextResponse.json({ vendas: vendas || [], stats, count });
}

export async function POST(request: NextRequest) {
  const token = lerToken(request);
  if (!token) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  const { supabase, user } = await clienteAuth(token);
  if (!user) {
    return NextResponse.json({ error: "Token inválido" }, { status: 401 });
  }

  const body = await request.json();
  const {
    cliente_id,
    canal_id,
    data_venda,
    valor_total,
    valor_desconto = 0,
    valor_frete = 0,
    status = "confirmada",
    forma_pagamento,
    prazo_pagamento,
    itens,
  } = body;

  if (!cliente_id || !data_venda || valor_total == null) {
    return NextResponse.json(
      { error: "Cliente, data e valores são obrigatórios" },
      { status: 400 }
    );
  }

  const total = Number(valor_total);
  const desconto = Number(valor_desconto) || 0;
  const frete = Number(valor_frete) || 0;
  if (!Number.isFinite(total) || total <= 0) {
    return NextResponse.json(
      { error: "Valor total da venda deve ser maior que zero" },
      { status: 400 }
    );
  }

  // Itens: validados ANTES de qualquer escrita no banco
  const listaItens: any[] = Array.isArray(itens) ? itens : [];
  for (const item of listaItens) {
    const qtd = Number(item?.quantidade);
    const unitario = Number(item?.valor_unitario);
    if (!item?.produto_id || !Number.isFinite(qtd) || qtd <= 0 || !Number.isFinite(unitario) || unitario < 0) {
      return NextResponse.json(
        { error: "Item inválido: produto, quantidade e valor unitário são obrigatórios" },
        { status: 400 }
      );
    }
  }

  // valor_final recalculado no servidor — não confia no que o cliente mandou
  const valorFinal = total - desconto + frete;

  // Gera número do pedido (sequencial a partir do último existente)
  const { data: lastVenda } = await supabase
    .from("vendas")
    .select("numero_pedido")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  let numeroPedido = "V001";
  if (lastVenda?.numero_pedido) {
    const num = parseInt(String(lastVenda.numero_pedido).replace(/\D/g, ""), 10);
    if (Number.isFinite(num)) {
      numeroPedido = `V${(num + 1).toString().padStart(3, "0")}`;
    }
  }

  const { data: venda, error: vendaError } = await supabase
    .from("vendas")
    .insert({
      cliente_id,
      vendedor_id: user.id,
      canal_id: canal_id ?? null,
      numero_pedido: numeroPedido,
      data_venda,
      valor_total: total,
      valor_desconto: desconto,
      valor_frete: frete,
      valor_final: valorFinal,
      status,
      forma_pagamento: forma_pagamento ?? null,
      prazo_pagamento: prazo_pagamento ?? null,
    })
    .select()
    .single();

  if (vendaError) {
    return NextResponse.json({ error: vendaError.message }, { status: 500 });
  }

  // Insere itens se houver; se falhar, DESFAZ a venda para não deixar
  // pedido órfão sem itens (o retry do usuário duplicaria o número)
  if (listaItens.length > 0) {
    const itensComVendaId = listaItens.map((item) => ({
      venda_id: venda.id,
      produto_id: item.produto_id,
      quantidade: Number(item.quantidade),
      valor_unitario: Number(item.valor_unitario),
      valor_total:
        item.valor_total != null
          ? Number(item.valor_total)
          : Number(item.quantidade) * Number(item.valor_unitario),
      desconto_percentual: Number(item.desconto_percentual) || 0,
    }));

    const { error: itensError } = await supabase
      .from("venda_itens")
      .insert(itensComVendaId);

    if (itensError) {
      // compensação: remove a venda recém-criada
      await supabase.from("vendas").delete().eq("id", venda.id);
      return NextResponse.json(
        { error: `Falha ao registrar os itens: ${itensError.message}` },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ success: true, venda });
}
