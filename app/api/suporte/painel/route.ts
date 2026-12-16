import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import { usuarioAtual } from "@/lib/auth/usuario-atual";
import { criarNotificacao } from "@/lib/notificacoes";
import {
  agruparConversas,
  ehSuporte,
  totalNaoLidas,
  validarTextoSuporte,
  type MensagemSuporte,
} from "@/lib/suporte/tipos";

export const dynamic = "force-dynamic";

/**
 * Suporte interno — lado de quem ATENDE (painel /suporte).
 * Só admin/diretor. GET sem parâmetro devolve as conversas agrupadas
 * (com não lidas por conversa e o total, que é o que dispara o som
 * do painel); GET ?usuario=<id> devolve o fio daquela pessoa.
 * POST responde ({ usuarioId, texto }) — e acende o sino da pessoa —
 * ou marca as mensagens dela como lidas ({ usuarioId, acao: "lidas" }).
 */

async function exigirSuporte() {
  const usuario = await usuarioAtual();
  if (!usuario) {
    return {
      erro: NextResponse.json({ error: "Não autenticado" }, { status: 401 }),
    };
  }
  if (!ehSuporte(usuario.cargo)) {
    return {
      erro: NextResponse.json(
        { error: "Painel de suporte é só para admin/diretor" },
        { status: 403 }
      ),
    };
  }
  return { usuario };
}

export async function GET(req: Request) {
  const { erro } = await exigirSuporte();
  if (erro) return erro;

  const admin = createAdminClient();
  const usuarioId = new URL(req.url).searchParams.get("usuario");

  if (usuarioId) {
    const { data, error } = await admin
      .from("suporte_mensagens")
      .select("id, usuario_id, autor, texto, lida, created_at")
      .eq("usuario_id", usuarioId)
      .order("created_at", { ascending: true })
      .limit(500);
    if (error) {
      return NextResponse.json(
        { error: "Erro ao carregar a conversa" },
        { status: 500 }
      );
    }
    return NextResponse.json({ mensagens: data ?? [] });
  }

  const [{ data: mensagens, error }, { data: perfis }] = await Promise.all([
    admin
      .from("suporte_mensagens")
      .select("id, usuario_id, autor, texto, lida, created_at")
      .order("created_at", { ascending: false })
      .limit(1000),
    admin.from("profiles").select("id, nome_completo, email, cargo"),
  ]);

  if (error) {
    return NextResponse.json(
      { error: "Erro ao carregar as conversas" },
      { status: 500 }
    );
  }

  const conversas = agruparConversas(
    (mensagens ?? []) as MensagemSuporte[],
    perfis ?? []
  );
  return NextResponse.json({
    conversas,
    total_nao_lidas: totalNaoLidas(conversas),
  });
}

export async function POST(req: Request) {
  const { erro } = await exigirSuporte();
  if (erro) return erro;

  let body: { usuarioId?: unknown; texto?: unknown; acao?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const usuarioId = typeof body.usuarioId === "string" ? body.usuarioId : "";
  if (!usuarioId) {
    return NextResponse.json(
      { error: "Conversa não informada" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();

  if (body.acao === "lidas") {
    await admin
      .from("suporte_mensagens")
      .update({ lida: true })
      .eq("usuario_id", usuarioId)
      .eq("autor", "usuario")
      .eq("lida", false);
    return NextResponse.json({ ok: true });
  }

  const texto = validarTextoSuporte(body.texto);
  if (!texto) {
    return NextResponse.json(
      { error: "Escreva a resposta (até 2000 caracteres)" },
      { status: 400 }
    );
  }

  const { data: inserida, error } = await admin
    .from("suporte_mensagens")
    .insert({ usuario_id: usuarioId, autor: "suporte", texto })
    .select("id, usuario_id, autor, texto, lida, created_at")
    .single();

  if (error || !inserida) {
    return NextResponse.json(
      { error: "Não foi possível enviar a resposta" },
      { status: 500 }
    );
  }

  try {
    await criarNotificacao(admin, {
      userIds: [usuarioId],
      tipo: "suporte_mensagem",
      titulo: "Suporte respondeu",
      mensagem: texto.slice(0, 120),
      dados: { origem: "suporte" },
    });
  } catch {
    // idem: o sino é cortesia
  }

  return NextResponse.json({ ok: true, mensagem: inserida });
}
