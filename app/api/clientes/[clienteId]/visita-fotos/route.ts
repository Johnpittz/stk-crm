/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 4: FOTOS DA VISITA TÉCNICA.
 *
 * POST /api/clientes/[clienteId]/visita-fotos
 *   FormData: arquivo (foto/PDF) + item (id do item do checklist).
 *   Sobe o arquivo para o bucket privado `faturas-contas` (o mesmo da
 *   análise de conta) com a SERVICE ROLE — o bucket não aceita escrita
 *   do navegador — sob `<clienteId>/visita/<item>/…` e devolve
 *   { caminho, nome } para a aba gravar em cliente_pasta_linhas.
 *
 * GET /api/clientes/[clienteId]/visita-fotos?caminho=…
 *   Devolve uma URL assinada (1h) para VER a foto; o caminho precisa
 *   pertencer à visita deste cliente (guarda em lib/usina/visita-fotos).
 *
 * Autenticação: mesmo padrão das rotas de fatura (Bearer do usuário).
 */
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { BUCKET } from "@/lib/clientes/arquivo-fatura";
import { createAdminClient } from "@/lib/supabase/admin-server";
import {
  caminhoEhDaVisita,
  caminhoFotoVisita,
  itemAceitaFoto,
  validarArquivoFoto,
} from "@/lib/usina/visita-fotos";

export const runtime = "nodejs";
export const maxDuration = 30;

function usuarioLogado(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace("Bearer", "").trim();
  if (!token) return null;
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${token}` } } }
  );
  return supabase.auth.getUser(token).then(({ data }) => data.user || null);
}

export async function POST(
  request: NextRequest,
  { params }: { params: { clienteId: string } }
) {
  const user = await usuarioLogado(request);
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const { clienteId } = params;
  const fd = await request.formData().catch(() => null);
  const arquivo = fd?.get("arquivo") as File | null;
  const item = String(fd?.get("item") ?? "");
  if (!arquivo) {
    return NextResponse.json({ error: "Arquivo (arquivo) é obrigatório" }, { status: 400 });
  }
  if (!itemAceitaFoto(item)) {
    return NextResponse.json(
      { error: "Este item do checklist não aceita foto" },
      { status: 400 }
    );
  }
  const erros = validarArquivoFoto(arquivo);
  if (erros.length > 0) {
    return NextResponse.json({ error: erros[0] }, { status: 400 });
  }

  const admin = createAdminClient();
  // idempotente: garante o bucket (mesmo padrão de guardarArquivoFatura)
  await admin.storage.createBucket(BUCKET, { public: false });
  const caminho = caminhoFotoVisita(clienteId, item, arquivo.name);
  const bytes = Buffer.from(await arquivo.arrayBuffer());
  const { error } = await admin.storage.from(BUCKET).upload(caminho, bytes, {
    contentType: arquivo.type || "application/octet-stream",
    upsert: true,
  });
  if (error) {
    console.error("[visita-fotos] upload:", error.message);
    return NextResponse.json(
      { error: "Não foi possível enviar a foto — tente de novo" },
      { status: 500 }
    );
  }
  return NextResponse.json({ caminho, nome: arquivo.name });
}

export async function GET(
  request: NextRequest,
  { params }: { params: { clienteId: string } }
) {
  const user = await usuarioLogado(request);
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const { clienteId } = params;
  const caminho = request.nextUrl.searchParams.get("caminho") || "";
  if (!caminhoEhDaVisita(clienteId, caminho)) {
    return NextResponse.json({ error: "Caminho inválido" }, { status: 400 });
  }
  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(caminho, 3600);
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "Foto não encontrada" }, { status: 404 });
  }
  return NextResponse.json({ url: data.signedUrl });
}
