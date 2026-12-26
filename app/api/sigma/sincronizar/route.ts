/**
 * /api/sigma/sincronizar — Projeto Sigma × Solzi (26/12/2026).
 *
 * Dispara a sincronização Solzi → CRM (usinas + leituras dos últimos
 * 30 dias; lib/sigma/sincronizar.ts). Dois chamadores legítimos:
 *
 * - GET: cron diário da Vercel (vercel.json). A Vercel chama com o
 *   cabeçalho Authorization: Bearer <CRON_SECRET> quando a variável
 *   CRON_SECRET existe no projeto — sem ela, o GET é recusado.
 * - POST: botão "Sincronizar agora" da aba Sigma Solar, com o token
 *   de sessão do usuário logado (mesmo padrão de /api/clientes/gfat).
 *
 * A gravação é com service role dentro da sincronização; a chave da
 * Solzi (SOLZI_API_KEY) só existe no servidor.
 */
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { executarSincronizacaoSigma } from "@/lib/sigma/sincronizar";

export const runtime = "nodejs";
export const maxDuration = 60;

async function usuarioLogado(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace("Bearer ", "").trim();
  if (!token) return null;
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${token}` } } }
  );
  const { data } = await supabase.auth.getUser(token);
  return data.user || null;
}

function ehCron(req: NextRequest): boolean {
  const segredo = (process.env.CRON_SECRET || "").trim();
  if (!segredo) return false;
  return req.headers.get("authorization") === `Bearer ${segredo}`;
}

async function sincronizar() {
  try {
    const resumo = await executarSincronizacaoSigma();
    return NextResponse.json({ ok: true, ...resumo });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro desconhecido";
    return NextResponse.json({ ok: false, error: msg }, { status: 502 });
  }
}

export async function GET(req: NextRequest) {
  if (!ehCron(req)) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  return sincronizar();
}

export async function POST(req: NextRequest) {
  const user = await usuarioLogado(req);
  if (!user) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }
  return sincronizar();
}
