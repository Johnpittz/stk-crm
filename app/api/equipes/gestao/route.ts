import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import { usuarioAtual } from "@/lib/auth/usuario-atual";
import {
  ehGerencia,
  podeEscreverGestao,
  validarPessoa,
  type PessoaEquipe,
} from "@/lib/equipes/tipos";

export const dynamic = "force-dynamic";

/**
 * Gestão de Equipes e Áreas — Fase 1 (equipes-areas-desenho.md).
 *
 * Leitura (GET): gerência (admin/diretor/gerente_comercial) — devolve
 * áreas + todas as pessoas para a tela montar os grupos.
 * Escrita (POST/PATCH): só admin/diretor.
 *  - POST {acao:"criar_area", nome}
 *  - POST {acao:"convidar", nome, email, cargo, area_id, gestor_id}
 *      → convite de login por e-mail (Supabase) + perfil completo.
 *  - PATCH {tipo:"area", id, nome?, ativo?}
 *  - PATCH {tipo:"pessoa", id, nome_completo?, cargo?, area_id?,
 *           gestor_id?, ativo?}
 *
 * As escritas em profiles/auth usam o cliente admin (service role):
 * a tela roda com a sessão do usuário, que não tem permissão de
 * escrever no perfil dos outros.
 */

async function exigirGerencia(escrita: boolean) {
  const usuario = await usuarioAtual();
  if (!usuario) {
    return { erro: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) };
  }
  const ok = escrita ? podeEscreverGestao(usuario.cargo) : ehGerencia(usuario.cargo);
  if (!ok) {
    return {
      erro: NextResponse.json(
        { error: "Sem permissão para a gestão de equipes" },
        { status: 403 }
      ),
    };
  }
  return { usuario };
}

export async function GET() {
  const { erro, usuario } = await exigirGerencia(false);
  if (erro) return erro;

  const admin = createAdminClient();
  const [areasRes, pessoasRes] = await Promise.all([
    admin.from("areas").select("id, nome, ativo").order("nome"),
    admin
      .from("profiles")
      .select("id, nome_completo, email, cargo, ativo, gestor_id, area_id, whatsapp_instance, created_at")
      .order("nome_completo"),
  ]);
  if (areasRes.error) {
    return NextResponse.json(
      {
        error:
          "Tabela de áreas ainda não existe — a migration 114 precisa rodar antes desta tela funcionar.",
        detalhe: areasRes.error.message,
      },
      { status: 500 }
    );
  }
  if (pessoasRes.error) {
    return NextResponse.json({ error: pessoasRes.error.message }, { status: 500 });
  }
  return NextResponse.json({
    areas: areasRes.data ?? [],
    pessoas: pessoasRes.data ?? [],
    meu_cargo: usuario?.cargo ?? "",
  });
}

export async function POST(request: NextRequest) {
  const { erro } = await exigirGerencia(true);
  if (erro) return erro;

  const body = await request.json().catch(() => null);
  if (!body?.acao) {
    return NextResponse.json({ error: "Ação não informada" }, { status: 400 });
  }
  const admin = createAdminClient();

  if (body.acao === "criar_area") {
    const nome = String(body.nome ?? "").trim();
    if (!nome) return NextResponse.json({ error: "Nome da área é obrigatório." }, { status: 400 });
    const { data, error } = await admin
      .from("areas")
      .insert({ nome })
      .select("id, nome, ativo")
      .single();
    if (error) {
      return NextResponse.json(
        { error: `Não consegui criar a área: ${error.message}` },
        { status: 400 }
      );
    }
    return NextResponse.json({ area: data });
  }

  if (body.acao === "convidar") {
    const { data: pessoas } = await admin
      .from("profiles")
      .select("id, nome_completo, email, cargo, ativo, gestor_id, area_id");
    const erros = validarPessoa(
      {
        nome: body.nome,
        email: body.email,
        cargo: body.cargo,
        area_id: body.area_id ?? null,
        gestor_id: body.gestor_id ?? null,
      },
      (pessoas ?? []) as PessoaEquipe[],
      true
    );
    if (erros.length) {
      return NextResponse.json({ error: erros.join(" ") }, { status: 400 });
    }
    const email = String(body.email).trim().toLowerCase();
    // O aceite cai na página /aceitar-convite (define a senha e entra).
    // Sem o redirectTo, o Supabase manda para a Site URL do projeto —
    // que apontava para localhost:3000 e jogava o convidado no WAHA.
    const origem = new URL(request.url).origin;
    const { data: convite, error: erroConvite } =
      await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: `${origem}/aceitar-convite`,
      });
    if (erroConvite || !convite?.user) {
      return NextResponse.json(
        {
          error: `Não consegui enviar o convite: ${erroConvite?.message ?? "erro desconhecido"}`,
        },
        { status: 400 }
      );
    }
    const perfil = {
      nome_completo: String(body.nome).trim(),
      email,
      cargo: body.cargo,
      area_id: body.area_id ?? null,
      gestor_id: body.cargo === "gerente_comercial" ? null : body.gestor_id ?? null,
      ativo: true,
    };
    // O perfil pode já existir (trigger de cadastro) ou não: upsert pelo id do convite.
    const { error: erroPerfil } = await admin
      .from("profiles")
      .upsert({ id: convite.user.id, ...perfil }, { onConflict: "id" });
    if (erroPerfil) {
      return NextResponse.json(
        {
          error: `Convite enviado, mas o perfil não salvou: ${erroPerfil.message}. Edite a pessoa na lista para completar.`,
        },
        { status: 207 }
      );
    }
    return NextResponse.json({ pessoa: { id: convite.user.id, ...perfil } });
  }

  return NextResponse.json({ error: `Ação desconhecida: ${body.acao}` }, { status: 400 });
}

export async function PATCH(request: NextRequest) {
  const { erro } = await exigirGerencia(true);
  if (erro) return erro;

  const body = await request.json().catch(() => null);
  if (!body?.tipo || !body?.id) {
    return NextResponse.json({ error: "Tipo e id são obrigatórios" }, { status: 400 });
  }
  const admin = createAdminClient();

  if (body.tipo === "area") {
    const patch: Record<string, unknown> = {};
    if (typeof body.nome === "string" && body.nome.trim()) patch.nome = body.nome.trim();
    if (typeof body.ativo === "boolean") patch.ativo = body.ativo;
    if (!Object.keys(patch).length) {
      return NextResponse.json({ error: "Nada para atualizar" }, { status: 400 });
    }
    const { error } = await admin.from("areas").update(patch).eq("id", body.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  if (body.tipo === "pessoa") {
    const { data: pessoas } = await admin
      .from("profiles")
      .select("id, nome_completo, email, cargo, ativo, gestor_id, area_id");
    const lista = (pessoas ?? []) as PessoaEquipe[];
    const atual = lista.find((p) => p.id === body.id);
    if (!atual) return NextResponse.json({ error: "Pessoa não encontrada" }, { status: 404 });

    const patch: Record<string, unknown> = {};
    if (typeof body.nome_completo === "string" && body.nome_completo.trim())
      patch.nome_completo = body.nome_completo.trim();
    if (body.cargo !== undefined) patch.cargo = body.cargo;
    if (body.area_id !== undefined) patch.area_id = body.area_id;
    if (body.gestor_id !== undefined) patch.gestor_id = body.gestor_id;
    if (body.whatsapp_instance !== undefined) patch.whatsapp_instance = body.whatsapp_instance;
    if (typeof body.ativo === "boolean") patch.ativo = body.ativo;

    // Valida o estado RESULTANTE só quando cargo/gestor mudam — trocar
    // o número de WhatsApp ou a área de alguém ainda sem gestor (estado
    // atual de toda a equipe) não pode travar nesta regra nova.
    if (patch.cargo !== undefined || patch.gestor_id !== undefined) {
      const resultante = { ...atual, ...patch } as PessoaEquipe;
      const erros = validarPessoa(
        {
          cargo: resultante.cargo,
          gestor_id: resultante.gestor_id,
          area_id: resultante.area_id,
        },
        lista,
        false
      );
      if (erros.length) {
        return NextResponse.json({ error: erros.join(" ") }, { status: 400 });
      }
      if (resultante.cargo === "gerente_comercial") patch.gestor_id = null;
    }

    const { error } = await admin.from("profiles").update(patch).eq("id", body.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: `Tipo desconhecido: ${body.tipo}` }, { status: 400 });
}
