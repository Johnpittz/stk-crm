/**
 * Preparação do disparo em massa — bug 03/10 (imagem virava arquivo 422 KB).
 *
 * A tela de Marketing > Campanhas gravava `fluxo_mensagens` direto no banco
 * com o prefixo `data:image/jpeg;base64,` (FileReader) e SEM subir a imagem
 * pro Storage; o robô mandava esse valor pra WAHA (que exige base64 puro) e a
 * decodificação saía corrompida — prova medida em produção: fileLength 432548
 * com prefixo (mágica 75ab5a8a, ≠ JPEG) vs 432533 limpo (ffd8ffe0).
 *
 * Regras daqui:
 * 1. mídia do fluxo (imagem/áudio/vídeo) SOBE pro Storage e o passo vira
 *    {type, url, mimetype} (áudio/vídeo levam também o filename);
 * 2. qualquer base64 que sair daqui já sai SEM prefixo (defesa dupla: o robô
 *    também limpa em `limpar_base64`);
 * 3. a lista `numbers` só pode ter TELEFONES — a instância no topo ('STK-3')
 *    virava chatId '553@c.us' e a WAHA respondia timeout.
 */

export interface PassoFluxo {
  type: 'text' | 'image' | 'audio' | 'video'
  content?: string
  base64?: string
  mimetype?: string
  url?: string
  filename?: string
}

/** Sobe uma mídia limpa pro Storage e devolve a URL pública (ou null). */
export type UploadMidia = (
  base64: string,
  mimetype: string,
) => Promise<string | null>

/** Nome histórico do tipo de upload (era só imagem) — mantido pros chamadores. */
export type UploadImagem = UploadMidia

/** Tipos de passo que são ARQUIVO (sobem pro Storage): imagem, áudio e vídeo. */
export const TIPOS_PASSO_MIDIA: ReadonlyArray<PassoFluxo['type']> = [
  'image',
  'audio',
  'video',
]

export function ehPassoMidia(tipo: PassoFluxo['type']): boolean {
  return TIPOS_PASSO_MIDIA.includes(tipo)
}

/** Remove o prefixo data:...;base64, do FileReader. */
export function limparBase64(valor: string): string {
  return String(valor ?? '').replace(/^data:[^;,]+;base64,/, '')
}

/** true se o valor parece telefone (>=10 dígitos) — 'STK-3' não é contato. */
export function ehTelefone(valor: unknown): boolean {
  const digits = String(valor ?? '').replace(/\D/g, '')
  return digits.length >= 10
}

/**
 * Extrai telefones de um texto colado ou digitado (campo Avulso).
 *
 * Aceita números separados por quebra de linha, vírgula, ponto-e-vírgula
 * ou tab — o jeito que sai de uma planilha colada — e, dentro de um mesmo
 * pedaço, por espaços quando cada pedaço é um número completo
 * ("5562999190117 5562999190118"). Números formatados ("(62) 99190-1117",
 * "+55 62 99190-1117") continuam valendo como UM número: só vira vários
 * quando o pedaço tem dígitos demais para um só telefone (>13).
 * Só entram números com 10 a 13 dígitos (código do país + DDD + número);
 * o resto é descartado, como antes.
 */
export function extrairTelefones(texto: string): string[] {
  const out: string[] = []
  for (const pedaco of String(texto ?? '').split(/[\n,;\t]+/)) {
    const digitos = pedaco.replace(/\D/g, '')
    if (digitos.length >= 10 && digitos.length <= 13) {
      out.push(digitos)
      continue
    }
    if (digitos.length > 13) {
      // Dois ou mais números completos separados só por espaço.
      for (const parte of pedaco.split(/\s+/)) {
        const d = parte.replace(/\D/g, '')
        if (d.length >= 10 && d.length <= 13) out.push(d)
      }
    }
    // Menos de 10 dígitos: não é um telefone completo — descartado.
  }
  return out
}

/**
 * Monta a coluna `numbers` da campanha: só contatos válidos.
 * (Antes a instância era prefixada na lista em massa/avulso — só o remarketing
 * estava corrigido.)
 * Entrada em string pode trazer vários números juntos ("num, num") — cada
 * um vira um contato; objeto continua sendo um contato só.
 */
export function montarNumbers(
  contatos: Array<{ nome?: string; telefone?: string } | string>,
): Array<{ nome: string; telefone: string }> {
  return contatos
    .flatMap((c) =>
      typeof c === 'string'
        ? extrairTelefones(c).map((telefone) => ({ nome: '', telefone }))
        : [{ nome: c.nome || '', telefone: c.telefone || '' }],
    )
    .filter((c) => ehTelefone(c.telefone))
}

/**
 * Prepara os passos do fluxo para persistência/envio:
 * - texto → intacto;
 * - mídia (imagem/áudio/vídeo) COM url → intacta (não faz upload de novo);
 * - mídia em base64 → upload pro Storage; se o upload falhar, mantém o passo
 *   com o base64 **limpo** (o robô limpa de novo antes de enviar).
 * Áudio/vídeo viram {type, url, mimetype, filename} (o nome do arquivo
 * acompanha: é ele que o WhatsApp mostra e o robô usa no envio); a imagem
 * mantém o formato histórico {type:'image', url, mimetype}.
 * A ordem dos passos é sempre preservada.
 */
export async function prepararPassosDoFluxo(
  steps: PassoFluxo[],
  upload: UploadMidia,
): Promise<PassoFluxo[]> {
  const out: PassoFluxo[] = []
  for (const step of steps ?? []) {
    if (!ehPassoMidia(step.type)) {
      out.push(step)
      continue
    }
    if (step.url) {
      out.push(step)
      continue
    }

    const base64 = limparBase64(step.base64 || '')
    const mimetype = step.mimetype || ''
    if (!base64 || !mimetype) {
      // Sem tipo não dá pra subir (a extensão vem do MIME) — sai limpo mesmo.
      out.push({ ...step, base64 })
      continue
    }

    let url: string | null = null
    try {
      url = await upload(base64, mimetype)
    } catch {
      url = null
    }
    if (!url) {
      out.push({ ...step, base64, mimetype })
      continue
    }
    if (step.type === 'image') {
      out.push({ type: 'image', url, mimetype })
    } else {
      const pronto: PassoFluxo = { type: step.type, url, mimetype }
      if (step.filename) pronto.filename = step.filename
      out.push(pronto)
    }
  }
  return out
}
