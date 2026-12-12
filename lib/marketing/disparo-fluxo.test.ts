import { describe, it, expect, vi } from 'vitest'
import {
  limparBase64,
  ehTelefone,
  montarNumbers,
  extrairTelefones,
  prepararPassosDoFluxo,
  type PassoFluxo,
} from './disparo-fluxo'

/**
 * Bug 03/10 — imagem do disparo saía como ARQUIVO de 422 KB.
 *
 * Causa: a tela de Marketing > Campanhas gravava o passo de imagem com o
 * prefixo `data:image/jpeg;base64,` (FileReader) e SEM subir pro Storage —
 * o robô mandava esse valor pra WAHA, que exige base64 puro; a decodificação
 * saía corrompida (prova: fileLength 432548 com prefixo vs 432533 limpo).
 *
 * Aqui fica o contrato da preparação do fluxo: imagem sobe pro Storage e o
 * passo vira {type:'image', url}; o que sobrar sempre sai SEM prefixo.
 * Irmão: a lista `numbers` não pode mais conter a instância ('STK-3' virava
 * chatId '553@c.us' e a WAHA dava timeout).
 */

const dataUri = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='

describe('limparBase64 — a WAHA exige base64 puro', () => {
  it('remove o prefixo data:...;base64,', () => {
    expect(limparBase64(dataUri)).toBe('/9j/4AAQSkZJRgABAQ==')
  })

  it('aceita qualquer mimetype no prefixo', () => {
    expect(limparBase64('data:application/octet-stream;base64,QUJD')).toBe('QUJD')
  })

  it('base64 puro passa intacto', () => {
    expect(limparBase64('/9j/4AAQSkZJRgABAQ==')).toBe('/9j/4AAQSkZJRgABAQ==')
  })

  it('valor vazio não quebra', () => {
    expect(limparBase64('')).toBe('')
  })
})

describe('ehTelefone — a lista não pode conter a instância', () => {
  it("'STK-3' (instância) NÃO é contato", () => {
    expect(ehTelefone('STK-3')).toBe(false)
  })

  it('telefone com DDI e formatado são contatos', () => {
    expect(ehTelefone('556282735286')).toBe(true)
    expect(ehTelefone('(62) 99999-0000')).toBe(true)
  })

  it('curto/vazio não é contato', () => {
    expect(ehTelefone('553')).toBe(false)
    expect(ehTelefone('')).toBe(false)
  })
})

describe('montarNumbers — só contatos, nunca a instância', () => {
  it('descarta entradas que não são telefone', () => {
    const numbers = montarNumbers([
      'STK-3',
      { nome: 'João', telefone: '6282735286' },
      { nome: '', telefone: '553' },
    ])
    expect(numbers).toEqual([{ nome: 'João', telefone: '6282735286' }])
  })

  it('aceita contatos vindos como string', () => {
    expect(montarNumbers(['6282735286'])).toEqual([
      { nome: '', telefone: '6282735286' },
    ])
  })

  it('string com separadores expande para vários contatos', () => {
    expect(montarNumbers(['5562999190117, 5562999190118'])).toEqual([
      { nome: '', telefone: '5562999190117' },
      { nome: '', telefone: '5562999190118' },
    ])
  })
})

describe('extrairTelefones — colar da planilha (vírgula, ;, tab, linha)', () => {
  it('número, número, número colado vira 3 contatos', () => {
    expect(
      extrairTelefones('5562999190117, 5562999190118,5562999190119'),
    ).toEqual(['5562999190117', '5562999190118', '5562999190119'])
  })

  it('um por linha continua funcionando', () => {
    expect(extrairTelefones('5562999190117\n5562999190118\n5562999190119')).toEqual([
      '5562999190117',
      '5562999190118',
      '5562999190119',
    ])
  })

  it('ponto-e-vírgula (CSV pt-BR) e tab (linha de planilha)', () => {
    expect(extrairTelefones('5562999190117;5562999190118; 5562999190119')).toEqual([
      '5562999190117',
      '5562999190118',
      '5562999190119',
    ])
    expect(extrairTelefones('5562999190117\t5562999190118\t5562999190119')).toEqual([
      '5562999190117',
      '5562999190118',
      '5562999190119',
    ])
  })

  it('mistura de separadores', () => {
    expect(
      extrairTelefones('5562999190117, 5562999190118\n5562999190119;5562999190120'),
    ).toEqual(['5562999190117', '5562999190118', '5562999190119', '5562999190120'])
  })

  it('números completos separados só por espaço', () => {
    expect(extrairTelefones('5562999190117 5562999190118')).toEqual([
      '5562999190117',
      '5562999190118',
    ])
  })

  it('número formatado continua sendo UM número', () => {
    expect(extrairTelefones('+55 (62) 99190-1117')).toEqual(['5562991901117'])
    expect(extrairTelefones('(62) 99190-1117')).toEqual(['62991901117'])
  })

  it('descarta curtos demais e ignora vazio', () => {
    expect(extrairTelefones('123, 55, 5562999190117')).toEqual(['5562999190117'])
    expect(extrairTelefones('')).toEqual([])
    expect(extrairTelefones('   \n , ; ')).toEqual([])
  })
})

describe('prepararPassosDoFluxo — imagem sobe pro Storage', () => {
  it('texto fica como está e a ordem é preservada', async () => {
    const upload = vi.fn(async () => 'https://cdn/x.jpg')
    const passos = await prepararPassosDoFluxo(
      [
        { type: 'text', content: 'antes' },
        { type: 'image', base64: dataUri, mimetype: 'image/jpeg' },
        { type: 'text', content: 'depois' },
      ],
      upload,
    )
    expect(passos.map((p) => p.type)).toEqual(['text', 'image', 'text'])
    expect(passos[0].content).toBe('antes')
    expect(passos[2].content).toBe('depois')
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('imagem vira {type:image, url, mimetype} e o upload recebe base64 LIMPO', async () => {
    const upload = vi.fn(async () => 'https://cdn/x.jpg')
    const passos = await prepararPassosDoFluxo(
      [{ type: 'image', base64: dataUri, mimetype: 'image/jpeg' }],
      upload,
    )
    expect(upload).toHaveBeenCalledWith('/9j/4AAQSkZJRgABAQ==', 'image/jpeg')
    expect(passos[0]).toEqual({
      type: 'image',
      url: 'https://cdn/x.jpg',
      mimetype: 'image/jpeg',
    })
    expect(passos[0].base64).toBeUndefined()
  })

  it('upload falhou: mantém o passo com base64 JÁ LIMPO (defesa do robô)', async () => {
    const upload = vi.fn(async () => null)
    const passos = await prepararPassosDoFluxo(
      [{ type: 'image', base64: dataUri, mimetype: 'image/jpeg' }],
      upload,
    )
    expect(passos[0].base64).toBe('/9j/4AAQSkZJRgABAQ==')
    expect(passos[0].mimetype).toBe('image/jpeg')
  })

  it('imagem que já tem url não faz upload', async () => {
    const upload = vi.fn(async () => 'https://cdn/novo.jpg')
    const passos = await prepararPassosDoFluxo(
      [{ type: 'image', url: 'https://cdn/velho.jpg', mimetype: 'image/png' }],
      upload,
    )
    expect(upload).not.toHaveBeenCalled()
    expect(passos[0].url).toBe('https://cdn/velho.jpg')
  })

  it('passo sem mimetype não sobe (upload precisa do tipo), mas sai limpo', async () => {
    const upload = vi.fn(async () => 'https://cdn/x.jpg')
    const passos = await prepararPassosDoFluxo(
      [{ type: 'image', base64: dataUri }] as PassoFluxo[],
      upload,
    )
    expect(upload).not.toHaveBeenCalled()
    expect(passos[0].base64).toBe('/9j/4AAQSkZJRgABAQ==')
  })
})

describe('prepararPassosDoFluxo — áudio e vídeo sobem pro Storage (12/12)', () => {
  const audioUri = 'data:audio/mpeg;base64,SUQzBAAAAAAA'
  const videoUri = 'data:video/mp4;base64,AAAAIGZ0eXBpc29t'

  it('áudio em base64 vira {type:audio, url, mimetype, filename} e o upload recebe base64 LIMPO', async () => {
    const upload = vi.fn(async () => 'https://cdn/x.mp3')
    const passos = await prepararPassosDoFluxo(
      [
        {
          type: 'audio',
          base64: audioUri,
          mimetype: 'audio/mpeg',
          filename: 'recado.mp3',
        },
      ],
      upload,
    )
    expect(upload).toHaveBeenCalledWith('SUQzBAAAAAAA', 'audio/mpeg')
    expect(passos[0]).toEqual({
      type: 'audio',
      url: 'https://cdn/x.mp3',
      mimetype: 'audio/mpeg',
      filename: 'recado.mp3',
    })
    expect(passos[0].base64).toBeUndefined()
  })

  it('vídeo em base64 vira {type:video, url, mimetype, filename}', async () => {
    const upload = vi.fn(async () => 'https://cdn/x.mp4')
    const passos = await prepararPassosDoFluxo(
      [
        {
          type: 'video',
          base64: videoUri,
          mimetype: 'video/mp4',
          filename: 'oferta.mp4',
        },
      ],
      upload,
    )
    expect(upload).toHaveBeenCalledWith('AAAAIGZ0eXBpc29t', 'video/mp4')
    expect(passos[0]).toEqual({
      type: 'video',
      url: 'https://cdn/x.mp4',
      mimetype: 'video/mp4',
      filename: 'oferta.mp4',
    })
  })

  it('áudio sem filename sobe mesmo assim (o robô usa o default do tipo)', async () => {
    const upload = vi.fn(async () => 'https://cdn/x.ogg')
    const passos = await prepararPassosDoFluxo(
      [{ type: 'audio', base64: 'data:audio/ogg;base64,T2dnUw==', mimetype: 'audio/ogg' }],
      upload,
    )
    expect(passos[0]).toEqual({
      type: 'audio',
      url: 'https://cdn/x.ogg',
      mimetype: 'audio/ogg',
    })
  })

  it('upload de áudio falhou: mantém o passo com base64 JÁ LIMPO e o filename', async () => {
    const upload = vi.fn(async () => null)
    const passos = await prepararPassosDoFluxo(
      [
        {
          type: 'audio',
          base64: audioUri,
          mimetype: 'audio/mpeg',
          filename: 'recado.mp3',
        },
      ],
      upload,
    )
    expect(passos[0].type).toBe('audio')
    expect(passos[0].base64).toBe('SUQzBAAAAAAA')
    expect(passos[0].mimetype).toBe('audio/mpeg')
    expect(passos[0].filename).toBe('recado.mp3')
    expect(passos[0].url).toBeUndefined()
  })

  it('upload de vídeo lançou exceção: mantém o passo com base64 limpo', async () => {
    const upload = vi.fn(async () => {
      throw new Error('storage fora')
    })
    const passos = await prepararPassosDoFluxo(
      [{ type: 'video', base64: videoUri, mimetype: 'video/mp4', filename: 'v.mp4' }],
      upload,
    )
    expect(passos[0].base64).toBe('AAAAIGZ0eXBpc29t')
    expect(passos[0].url).toBeUndefined()
  })

  it('áudio/vídeo que já têm url não fazem upload de novo', async () => {
    const upload = vi.fn(async () => 'https://cdn/novo')
    const passos = await prepararPassosDoFluxo(
      [
        { type: 'audio', url: 'https://cdn/velho.mp3', mimetype: 'audio/mpeg', filename: 'a.mp3' },
        { type: 'video', url: 'https://cdn/velho.mp4', mimetype: 'video/mp4', filename: 'v.mp4' },
      ],
      upload,
    )
    expect(upload).not.toHaveBeenCalled()
    expect(passos[0].url).toBe('https://cdn/velho.mp3')
    expect(passos[1].url).toBe('https://cdn/velho.mp4')
  })

  it('fluxo misto texto+áudio+vídeo+imagem preserva a ordem e só sobe a mídia', async () => {
    const upload = vi.fn(async (_b: string, mime: string) => `https://cdn/${mime}`)
    const passos = await prepararPassosDoFluxo(
      [
        { type: 'text', content: 'oi' },
        { type: 'audio', base64: audioUri, mimetype: 'audio/mpeg', filename: 'a.mp3' },
        { type: 'video', base64: videoUri, mimetype: 'video/mp4', filename: 'v.mp4' },
        { type: 'image', base64: dataUri, mimetype: 'image/jpeg' },
        { type: 'text', content: 'fim' },
      ],
      upload,
    )
    expect(passos.map((p) => p.type)).toEqual(['text', 'audio', 'video', 'image', 'text'])
    expect(passos[1].url).toBe('https://cdn/audio/mpeg')
    expect(passos[2].url).toBe('https://cdn/video/mp4')
    expect(passos[3]).toEqual({
      type: 'image',
      url: 'https://cdn/image/jpeg',
      mimetype: 'image/jpeg',
    })
    expect(upload).toHaveBeenCalledTimes(3)
  })
})
