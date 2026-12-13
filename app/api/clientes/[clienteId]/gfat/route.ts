/**
 * POST /api/clientes/[clienteId]/gfat — "Ler fatura (GFAT)".
 *
 * Leitura PRÓPRIA do GFAT (correção do João, 13/12/2026): o GFAT é um
 * módulo independente, com prompt/parser/motor de regras próprios em
 * lib/gfat (fatura.ts + analisar.ts), a partir da base GFAT. Esta rota
 * NÃO grava nada: recebe o arquivo, lê com a IA, roda as regras do
 * GFAT e devolve { fatura, ajustes, sinais } pra aba pré-preencher o
 * formulário — quem confirma e salva é o usuário, na tela.
 */
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  analisarFaturaGfatImagem,
  analisarFaturaGfatTexto,
  diagGfat,
  faturaGfatVazia,
} from "@/lib/gfat/fatura";
import { analisarFaturaGfat } from "@/lib/gfat/analisar";

export const runtime = "nodejs";
export const maxDuration = 60;

function usuarioLogado(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace("Bearer ", "").trim();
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

  void params.clienteId; // a leitura não grava nada — o id é só o endereço da aba

  const fd = await request.formData().catch(() => null);
  const arquivo = (fd?.get("arquivo") as File | null) || null;
  if (!arquivo) {
    return NextResponse.json({ error: "Envie o arquivo (arquivo)" }, { status: 400 });
  }

  const mime = arquivo.type || "";
  const ehPdf = mime === "application/pdf" || arquivo.name.toLowerCase().endsWith(".pdf");
  const buffer = Buffer.from(await arquivo.arrayBuffer());

  let fatura;
  let detalhe: string | null = null;
  if (mime.startsWith("image/")) {
    fatura = await analisarFaturaGfatImagem({
      mimeTipo: mime,
      base64: buffer.toString("base64"),
    });
  } else if (ehPdf) {
    try {
      const { extrairTextoPdf } = await import("@/lib/ia/pdf-texto");
      const texto = (await extrairTextoPdf(buffer)) || "";
      if (!texto.trim()) {
        return NextResponse.json(
          {
            error: "Este PDF não tem texto legível. Envie uma foto/print da conta.",
            detalhe: "pdf_sem_texto",
          },
          { status: 422 }
        );
      }
      fatura = await analisarFaturaGfatTexto(texto);
    } catch (erro) {
      console.error("[gfat] PDF:", (erro as Error)?.message ?? erro);
      detalhe = "pdf_ilegivel";
    }
  } else {
    return NextResponse.json(
      { error: "Envie uma imagem (jpg/png/heic) ou PDF da conta" },
      { status: 415 }
    );
  }

  if (!fatura || faturaGfatVazia(fatura)) {
    return NextResponse.json(
      {
        error: ehPdf
          ? "Não consegui ler os dados deste PDF. Reenvie o arquivo ou envie uma foto/print da conta."
          : "Não consegui ler os dados da conta. Tente uma foto mais nítida.",
        detalhe: detalhe ?? (diagGfat.erro ? `ia: ${diagGfat.erro}` : "ia_vazia"),
      },
      { status: 422 }
    );
  }

  const { ajustes, sinais } = analisarFaturaGfat(fatura);
  return NextResponse.json({ fatura, ajustes, sinais });
}
