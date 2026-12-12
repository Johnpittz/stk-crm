import { vi, describe, it, expect, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from './route'
import { LIMITE_AUDIO_VIDEO_BYTES } from '@/lib/media-storage'

/**
 * POST /api/upload-media — regras dos passos de mídia do disparo (12/12):
 * - imagem: como sempre foi (sem teto nesta rota);
 * - áudio/vídeo: aceitos, com teto de 16 MB aplicado no servidor;
 * - outro tipo qualquer: rejeitado (415) sem nem tentar subir.
 */

const uploads: Array<{ base64: string; mimetype: string; prefix: string; filename?: string }> = []

vi.mock('@/lib/media-storage', () => ({
  LIMITE_AUDIO_VIDEO_BYTES: 16 * 1024 * 1024,
  uploadMediaToStorage: vi.fn(
    async (base64: string, mimetype: string, prefix: string, filename?: string) => {
      uploads.push({ base64, mimetype, prefix, filename })
      return 'https://cdn.supabase.co/storage/v1/object/public/media/disparos/x'
    },
  ),
}))

function reqPost(body: any) {
  return new NextRequest('http://localhost/api/upload-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Base64 (só 'A's) que decodifica para exatamente `bytes` bytes. */
function base64DeBytes(bytes: number): string {
  // Cada grupo de 4 chars vira 3 bytes, menos o padding (0..2) do fim.
  const grupos = Math.ceil(bytes / 3)
  const padding = grupos * 3 - bytes
  return 'A'.repeat(grupos * 4 - padding) + '='.repeat(padding)
}

beforeEach(() => {
  uploads.length = 0
})

describe('POST /api/upload-media', () => {
  it('imagem pequena sobe como sempre (prefixo data: removido)', async () => {
    const res = await POST(
      reqPost({ base64: 'data:image/png;base64,iVBORw0KGgo=', mimetype: 'image/png', prefix: 'disparos' }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.url).toContain('https://cdn.supabase.co')
    expect(uploads).toHaveLength(1)
    expect(uploads[0].base64).toBe('iVBORw0KGgo=')
    expect(uploads[0].mimetype).toBe('image/png')
  })

  it('imagem acima de 16 MB continua aceita (imagem não tem teto nesta rota)', async () => {
    const res = await POST(
      reqPost({
        base64: base64DeBytes(LIMITE_AUDIO_VIDEO_BYTES + 1024),
        mimetype: 'image/jpeg',
        prefix: 'disparos',
      }),
    )
    expect(res.status).toBe(200)
    expect(uploads).toHaveLength(1)
  })

  it('áudio MP3 pequeno é aceito e sobe', async () => {
    const res = await POST(
      reqPost({ base64: 'SUQzBAAAAAAA', mimetype: 'audio/mpeg', prefix: 'disparos', filename: 'recado.mp3' }),
    )
    expect(res.status).toBe(200)
    expect(uploads).toHaveLength(1)
    expect(uploads[0].mimetype).toBe('audio/mpeg')
    expect(uploads[0].filename).toBe('recado.mp3')
  })

  it('áudio OGG com codecs no mimetype é aceito (família vem antes do ";")', async () => {
    const res = await POST(
      reqPost({ base64: 'T2dnUw==', mimetype: 'audio/ogg; codecs=opus', prefix: 'disparos' }),
    )
    expect(res.status).toBe(200)
    expect(uploads).toHaveLength(1)
  })

  it('vídeo MP4 pequeno é aceito e sobe', async () => {
    const res = await POST(
      reqPost({ base64: 'AAAAIGZ0eXBpc29t', mimetype: 'video/mp4', prefix: 'disparos', filename: 'oferta.mp4' }),
    )
    expect(res.status).toBe(200)
    expect(uploads).toHaveLength(1)
    expect(uploads[0].filename).toBe('oferta.mp4')
  })

  it('áudio exatamente no teto de 16 MB é aceito', async () => {
    const res = await POST(
      reqPost({
        base64: base64DeBytes(LIMITE_AUDIO_VIDEO_BYTES),
        mimetype: 'audio/mpeg',
        prefix: 'disparos',
      }),
    )
    expect(res.status).toBe(200)
    expect(uploads).toHaveLength(1)
  })

  it('áudio acima de 16 MB é rejeitado (413) e NÃO sobe', async () => {
    const res = await POST(
      reqPost({
        base64: base64DeBytes(LIMITE_AUDIO_VIDEO_BYTES + 3),
        mimetype: 'audio/mpeg',
        prefix: 'disparos',
      }),
    )
    expect(res.status).toBe(413)
    const json = await res.json()
    expect(json.error).toContain('16 MB')
    expect(uploads).toHaveLength(0)
  })

  it('vídeo acima de 16 MB é rejeitado (413) e NÃO sobe', async () => {
    const res = await POST(
      reqPost({
        base64: base64DeBytes(LIMITE_AUDIO_VIDEO_BYTES + 3),
        mimetype: 'video/mp4',
        prefix: 'disparos',
      }),
    )
    expect(res.status).toBe(413)
    expect(uploads).toHaveLength(0)
  })

  it('tipo não permitido (PDF) é rejeitado (415) e NÃO sobe', async () => {
    const res = await POST(
      reqPost({ base64: 'JVBERi0xLjQ=', mimetype: 'application/pdf', prefix: 'disparos' }),
    )
    expect(res.status).toBe(415)
    expect(uploads).toHaveLength(0)
  })

  it('sem base64 ou sem mimetype → 400, como antes', async () => {
    expect((await POST(reqPost({ mimetype: 'image/png' }))).status).toBe(400)
    expect((await POST(reqPost({ base64: 'QUJD' }))).status).toBe(400)
    expect(uploads).toHaveLength(0)
  })
})
