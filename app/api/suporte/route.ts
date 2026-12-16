import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import { usuarioAtual } from "@/lib/auth/usuario-atual";
import { criarNotificacao } from "@/lib/notificacoes";
import { ehSuporte, validarTextoSuporte } from "@/lib/suporte/tipos";

export const dynamic = "force-dynamic";

/**
 * Suporte interno — lado de quem USA o sistema (Central de Ajuda →
 * aba Suporte). A conversa é contínua por usuário: GET devolve o fio
 * inteiro da pessoa logada; POST envia uma mensagem dela (e acende
 * o sino de admin/diretor) ou marca as respostas do suporte como
 * lidas ({ acao: "lidas" }).
 *
 * As escritas usam o cliente admin (service role) depois de conferir
 * a sessão — mesmo padrão de /api/equipes/gestao.
 */

export async function GET() {
  const usuario = await usuarioAtual();
  if (!usuario) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("suporte_mensagens")
    .select("id, usuario_id, autor, texto, lida, created_at")
    .eq("usuario_id", usuario.id)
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

export async function POST(req: Request) {
  const usuario = await usuarioAtual();
  if (!usuario) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  let body: { texto?: unknown; acao?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const admin = createAdminClient();

  if (body.acao === "lidas") {
    await admin
      .from("suporte_mensagens")
      .update({ lida: true })
      .eq("usuario_id", usuario.id)
      .eq("autor", "suporte")
      .eq("lida", false);
    return NextResponse.json({ ok: true });
  }

  const texto = validarTextoSuporte(body.texto);
  if (!texto) {
    return NextResponse.json(
      { error: "Escreva a mensagem (até 2000 caracteres)" },
      { status: 400 }
    );
  }

  const { data: inserida, error } = await admin
    .from("suporte_mensagens")
    .insert({ usuario_id: usuario.id, autor: "usuario", texto })
    .select("id, usuario_id, autor, texto, lida, created_at")
    .single();

  if (error || !inserida) {
    return NextResponse.json(
      { error: "Não foi possível enviar a mensagem" },
      { status: 500 }
    );
  }

  // Acende o sino de quem atende (admin/diretor). Falha aqui nunca
  // derruba o envio — a mensagem já está gravada e o painel a mostra.
  try {
    const [{ data: perfis }, { data: remetente }] = await Promise.all([
      admin.from("profiles").select("id, cargo"),
      admin
        .from("profiles")
        .select("nome_completo")
        .eq("id", usuario.id)
        .maybeSingle(),
    ]);
    const destinatarios = (perfis ?? [])
      .filter((p) => ehSuporte(p.cargo) && p.id !== usuario.id)
      .map((p) => p.id as string);
    if (destinatarios.length) {
      const nome =
        remetente?.nome_completo || usuario.email || "Usuário do sistema";
      await criarNotificacao(admin, {
        userIds: destinatarios,
        tipo: "suporte_mensagem",
        titulo: "Suporte: nova mensagem",
        mensagem: `${nome}: ${texto.slice(0, 120)}`,
        dados: { origem: "suporte", usuario_id: usuario.id },
      });
    }
  } catch {
    // sino é cortesia; o painel é a fonte da verdade
  }

  return NextResponse.json({ ok: true, mensagem: inserida });
}
