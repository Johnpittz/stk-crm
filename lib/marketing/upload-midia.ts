/**
 * Upload de mídia do disparo DIRETO para o Supabase Storage
 * (navegador → Storage), sem passar o arquivo pelo servidor.
 *
 * Contexto (2026-12-16): o caminho antigo mandava o arquivo em
 * base64 dentro de um JSON para /api/upload-media, e a Vercel corta
 * o corpo da requisição em 4,5 MB — vídeos acima de ~3 MB nunca
 * subiam, a criação do disparo morria no fim com o aviso genérico
 * "Não foi possível criar o disparo." (o áudio, pequeno, subia; o
 * vídeo, não). Agora: o servidor só valida e assina
 * (/api/upload-media/assinar) e o arquivo viaja direto.
 *
 * Contrato: devolve a URL pública ou null em qualquer falha — o
 * chamador mantém o comportamento histórico (passo segue com o
 * base64 limpo quando o upload falha).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Converte base64 (com ou sem prefixo data:) em Blob do mimetype. */
export function base64ParaBlob(base64: string, mimetype: string): Blob {
  const limpo = String(base64 || "")
    .replace(/^data:[^;,]+;base64,/, "")
    .replace(/\s/g, "");
  const bin = atob(limpo);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes.buffer as ArrayBuffer], { type: mimetype });
}

/**
 * Sobe uma mídia (em base64) direto para o bucket "media" e devolve
 * a URL pública — ou null se qualquer etapa falhar.
 */
export async function uploadMidiaDireto(
  base64: string,
  mimetype: string,
  prefix: string,
  supabase: SupabaseClient,
): Promise<string | null> {
  try {
    const blob = base64ParaBlob(base64, mimetype);
    if (!blob.size) return null;

    const res = await fetch("/api/upload-media/assinar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimetype, prefix, tamanho: blob.size }),
    });
    if (!res.ok) return null;

    const { token, path, publicUrl } = await res.json();
    if (!token || !path || !publicUrl) return null;

    const { error } = await supabase.storage
      .from("media")
      .uploadToSignedUrl(path, token, blob, { contentType: mimetype });
    if (error) return null;

    return publicUrl;
  } catch {
    return null;
  }
}
