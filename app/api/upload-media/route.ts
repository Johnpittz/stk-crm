/**
 * API para upload de mídia (imagens, áudio e vídeo) para Supabase Storage
 *
 * POST /api/upload-media
 * Body: { base64: string, mimetype: string, prefix: string, filename?: string }
 * Returns: { url: string }
 *
 * Regras (12/12 — passos de áudio/vídeo no disparo):
 * - imagem: como sempre foi (sem teto aqui);
 * - áudio/vídeo: teto de 16 MB aplicado NO SERVIDOR (acima disso o
 *   WhatsApp degrada/recusa a mídia — a tela também valida, mas a
 *   garantia é esta rota);
 * - qualquer outro tipo de arquivo: rejeitado (415).
 */

import { NextRequest, NextResponse } from "next/server";
import { uploadMediaToStorage } from "@/lib/media-storage";

export const dynamic = "force-dynamic";

/** Teto de áudio/vídeo no disparo: 16 MB (limite prático do WhatsApp). */
export const LIMITE_AUDIO_VIDEO_BYTES = 16 * 1024 * 1024;

/** Família do mimetype ("audio/ogg; codecs=opus" → "audio"). */
export function familiaMime(mimetype: string): string {
  return String(mimetype || "").split(";")[0].trim().toLowerCase().split("/")[0] || "";
}

/** Tamanho em bytes do conteúdo de um base64 (sem decodificar). */
export function tamanhoBase64Bytes(base64: string): number {
  const limpo = String(base64 || "").replace(/\s/g, "");
  if (!limpo) return 0;
  const padding = limpo.endsWith("==") ? 2 : limpo.endsWith("=") ? 1 : 0;
  return Math.floor((limpo.length * 3) / 4) - padding;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { base64, mimetype, prefix, filename } = body;

    if (!base64 || !mimetype) {
      return NextResponse.json(
        { error: "base64 e mimetype são obrigatórios" },
        { status: 400 }
      );
    }

    // Remove prefixo data:...;base64, se houver
    const base64Clean = base64.replace(/^data:[^;]+;base64,/, "");

    const familia = familiaMime(mimetype);
    if (familia !== "image" && familia !== "audio" && familia !== "video") {
      return NextResponse.json(
        { error: "Tipo de arquivo não permitido: envie imagem, áudio ou vídeo" },
        { status: 415 }
      );
    }

    if (
      (familia === "audio" || familia === "video") &&
      tamanhoBase64Bytes(base64Clean) > LIMITE_AUDIO_VIDEO_BYTES
    ) {
      return NextResponse.json(
        { error: "Arquivo muito grande. Áudio e vídeo têm no máximo 16 MB" },
        { status: 413 }
      );
    }

    const url = await uploadMediaToStorage(
      base64Clean,
      mimetype,
      prefix || "media",
      filename || undefined
    );

    if (!url) {
      return NextResponse.json(
        { error: "Falha ao fazer upload da mídia" },
        { status: 500 }
      );
    }

    return NextResponse.json({ url });
  } catch (error: any) {
    console.error("[Upload Media] Erro:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
