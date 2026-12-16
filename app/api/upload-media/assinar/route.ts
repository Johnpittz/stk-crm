/**
 * API para ASSINAR um upload direto de mídia para o Supabase Storage
 *
 * POST /api/upload-media/assinar
 * Body: { mimetype: string, prefix: string, filename?: string, tamanho?: number }
 * Returns: { signedUrl, token, path, publicUrl }
 *
 * Por que existe (2026-12-16): a rota /api/upload-media recebia o
 * arquivo em base64 dentro do JSON, e a Vercel corta o corpo da
 * requisição em 4,5 MB — na prática, vídeos acima de ~3 MB nunca
 * subiam, apesar de o teto do disparo ser 16 MB (a sócia bateu
 * nisso ao criar um disparo com áudio e vídeo: o áudio subiu, o
 * vídeo não, e a criação morreu com o aviso genérico). Aqui o
 * servidor só valida e ASSINA; quem transfere o arquivo é o
 * navegador, direto para o Storage.
 *
 * Regras: mesmas da rota antiga — imagem/áudio/vídeo apenas (415
 * para outros tipos) e áudio/vídeo até 16 MB (413), pelo tamanho
 * declarado pelo cliente (medido do arquivo real no navegador).
 */

import { NextRequest, NextResponse } from "next/server";
import {
  criarUrlAssinadaUpload,
  LIMITE_AUDIO_VIDEO_BYTES,
} from "@/lib/media-storage";

export const dynamic = "force-dynamic";

/** Família do mimetype ("audio/ogg; codecs=opus" → "audio"). */
function familiaMime(mimetype: string): string {
  return String(mimetype || "").split(";")[0].trim().toLowerCase().split("/")[0] || "";
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { mimetype, prefix, filename, tamanho } = body;

    if (!mimetype) {
      return NextResponse.json(
        { error: "mimetype é obrigatório" },
        { status: 400 }
      );
    }

    const familia = familiaMime(mimetype);
    if (familia !== "image" && familia !== "audio" && familia !== "video") {
      return NextResponse.json(
        { error: "Tipo de arquivo não permitido: envie imagem, áudio ou vídeo" },
        { status: 415 }
      );
    }

    if (
      (familia === "audio" || familia === "video") &&
      Number(tamanho || 0) > LIMITE_AUDIO_VIDEO_BYTES
    ) {
      return NextResponse.json(
        { error: "Arquivo muito grande. Áudio e vídeo têm no máximo 16 MB" },
        { status: 413 }
      );
    }

    const assinatura = await criarUrlAssinadaUpload(
      mimetype,
      prefix || "media",
      filename || undefined
    );

    if (!assinatura) {
      return NextResponse.json(
        { error: "Falha ao preparar o upload da mídia" },
        { status: 500 }
      );
    }

    return NextResponse.json(assinatura);
  } catch (error: any) {
    console.error("[UploadMediaAssinar] Error:", error.message);
    return NextResponse.json(
      { error: "Erro interno ao preparar o upload" },
      { status: 500 }
    );
  }
}
