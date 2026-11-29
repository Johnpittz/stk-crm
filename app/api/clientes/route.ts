import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { montarPayloadCliente } from "@/lib/clientes/montar-payload";
import { registrarAuditoria } from "@/lib/auditoria";
import { usuarioAtual } from "@/lib/auth/usuario-atual";

export const dynamic = "force-dynamic";

// GET - Listar clientes com busca e paginação
export async function GET(request: NextRequest) {
  try {
    const supabase = createAdminClient();
    const { searchParams } = new URL(request.url);

    const search = searchParams.get("search") || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("pageSize") || "50", 10))
    );
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // Buscar colunas que existem na tabela
    // Primeiro tentar com SELECT simples para descobrir colunas disponíveis
    let query = supabase
      .from("clientes")
      .select("*", { count: "exact" });

    // Busca por nome, CPF/CNPJ, email, telefone (apenas colunas que existem)
    if (search) {
      // Usar ilike em colunas que com certeza existem
      const searchFilter = `nome_completo.ilike.%${search}%,email.ilike.%${search}%,telefone.ilike.%${search}%`;
      query = query.or(searchFilter);
    }

    const { data, error, count } = await query
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      console.error("Erro na busca de clientes:", error.message);
      // Fallback: buscar sem filtro
      const { data: fallbackData, error: fallbackError, count: fallbackCount } = await supabase
        .from("clientes")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(from, to);

      if (fallbackError) throw fallbackError;

      return NextResponse.json({
        clientes: fallbackData || [],
        total: fallbackCount || 0,
        page,
        pageSize,
        totalPages: Math.ceil((fallbackCount || 0) / pageSize),
      });
    }

    return NextResponse.json({
      clientes: data || [],
      total: count || 0,
      page,
      pageSize,
      totalPages: Math.ceil((count || 0) / pageSize),
    });
  } catch (error: any) {
    console.error("Erro interno:", error.message);
    return NextResponse.json(
      { error: error.message || "Erro interno" },
      { status: 500 }
    );
  }
}

// POST - Criar cliente

/** Régua do /api/clientes/check-duplicate: só os dígitos valem. */
function normalizarDocumento(valor: unknown): string {
  return String(valor ?? "").replace(/\D/g, "");
}

/**
 * 28/11 — acha conflito de CPF/CNPJ com a MESMA régua do
 * /api/clientes/check-duplicate: compara os documentos NORMALIZADOS dos
 * dois lados (máscara/pontuação fora), cascata `clientes` → `clientes_reciee`.
 * Devolve o conflito (id + nome) ou null.
 */
async function acharDocumentoDuplicado(
  supabase: any,
  digitos: string
): Promise<{ id: string | null; nome: string; source: string } | null> {
  // 1) `clientes` — caminho rápido: igualdade sobre o valor já normalizado
  const { data: iguais } = await supabase
    .from("clientes")
    .select("id, nome_razao_social, cnpj_cpf")
    .eq("cnpj_cpf", digitos)
    .limit(1);

  let achado: any = (iguais ?? [])[0];
  if (!achado) {
    // Linha salva com MÁSCARA (ou POST com máscara): o eq do PostgREST não
    // casa — compara só os dígitos dos dois lados, como o check-duplicate.
    const { data: candidatos } = await supabase
      .from("clientes")
      .select("id, nome_razao_social, cnpj_cpf")
      .limit(1000);
    achado = (candidatos ?? []).find(
      (l: any) => normalizarDocumento(l.cnpj_cpf) === digitos
    );
  }
  if (achado) {
    return {
      id: achado.id ?? null,
      nome: achado.nome_razao_social ?? "(sem nome)",
      source: "clientes",
    };
  }

  // 2) `clientes_reciee` — mesma cascata do check-duplicate
  const { data: reciee } = await supabase
    .from("clientes_reciee")
    .select("id, nome, cpf_cnpj")
    .eq("cpf_cnpj", digitos)
    .limit(1);

  let linha: any = (reciee ?? [])[0];
  if (!linha) {
    const { data: todos } = await supabase
      .from("clientes_reciee")
      .select("id, nome, cpf_cnpj")
      .limit(1000);
    linha = (todos ?? []).find(
      (l: any) => normalizarDocumento(l.cpf_cnpj) === digitos
    );
  }
  if (linha) {
    return {
      id: linha.id ?? null,
      nome: linha.nome ?? "(sem nome)",
      source: "clientes_reciee",
    };
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient();
    const body = await request.json();

    // 06/10: o formulário inteiro passa pelo mapeador de colunas REAIS
    // (antes o create jogava fora endereço/energia/consumo e os campos
    // novos de contato/proprietário).
    const clienteData: Record<string, any> = montarPayloadCliente({
      ...body,
      status: body.status || "ativo",
    });

    // Validação mínima
    if (!clienteData.nome_razao_social) {
      return NextResponse.json(
        { error: "nome_razao_social é obrigatório" },
        { status: 400 }
      );
    }

    // 28/11 — GUARDA DE DUPLICIDADE antes do insert (bug medido em produção:
    // dois clientes com o MESMO CNPJ 13s aparte). Mesma régua do
    // /api/clientes/check-duplicate: compara só os dígitos do CPF/CNPJ.
    // Só aplica com documento preenchido — sem CPF/CNPJ ninguém é bloqueado.
    const digitosDocumento = normalizarDocumento(clienteData.cnpj_cpf);
    if (digitosDocumento) {
      const conflito = await acharDocumentoDuplicado(supabase, digitosDocumento);
      if (conflito) {
        console.warn(
          `POST /api/clientes bloqueado por duplicidade: documento já existe em ${conflito.source} (${conflito.id})`
        );
        return NextResponse.json(
          {
            error: `Já existe cliente com este CPF/CNPJ: ${conflito.nome}`,
            clienteId: conflito.id,
            clienteNome: conflito.nome,
            source: conflito.source,
          },
          { status: 409 }
        );
      }
    }

    const { data, error } = await supabase
      .from("clientes")
      .insert(clienteData)
      .select()
      .maybeSingle();

    if (error) throw error;

    // LOG DE CRIAÇÃO (06/10) — best-effort, nunca derruba o create
    const usuario = await usuarioAtual().catch(() => null);
    await registrarAuditoria(supabase, {
      clienteId: data.id,
      clienteNome: data.nome_razao_social ?? null,
      acao: "criado",
      campos: Object.keys(clienteData)
        .filter((k) => clienteData[k] != null)
        .sort(),
      usuario: usuario ? { id: usuario.id, email: usuario.email } : null,
    });

    return NextResponse.json({ cliente: data }, { status: 201 });
  } catch (error: any) {
    console.error("Erro ao criar cliente:", error.message);
    return NextResponse.json(
      { error: error.message || "Erro interno" },
      { status: 500 }
    );
  }
}
