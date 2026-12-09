import { describe, it, expect } from 'vitest'
import fixtures from './__fixtures__/waha-webhook.json'
import { parseEventoWaha, mapearTipoMidiaDb, mapearCheckmark, montarConteudo, ehPlaceholderConteudo, rankAck, ackEntregue, ackLido, type MensagemWaha, type AckWaha, type StatusWaha } from './waha-webhook'

describe('parseEventoWaha — LID: telefone alternativo + nome verificado (bug 26/09)', () => {
  // Payload REAL capturado via GET /api/STK-3/chats/.../messages em 26/09:
  // from=@lid, PushName vazio, telefone em _data.Info.SenderAlt e nome de
  // empresa em _data.Info.VerifiedName (Vivo Comunica).
  const payloadVivo = {
    event: 'message.any',
    session: 'STK-3',
    payload: {
      id: 'false_183095059849432@lid_2EE475ED119BBF43C4',
      timestamp: 1790419552,
      from: '183095059849432@lid',
      fromMe: false,
      body: 'Seu saldo de recarga acabou.',
      pushName: '',
      _data: {
        Info: {
          SenderAlt: '5511919351515@s.whatsapp.net',
          PushName: '',
          VerifiedName: { Details: { verifiedName: 'Vivo Comunica' } },
        },
      },
    },
  }

  it('extrai SenderAlt do _data: número real mesmo com from=@lid', () => {
    const r = parseEventoWaha(payloadVivo) as MensagemWaha
    expect(r.evento).toBe('message')
    expect(r.de_lid).toBe(true)
    expect(r.telefone_alt).toBe('5511919351515')
  })

  it('usa VerifiedName quando o PushName vem vazio (não pode cair em Cliente)', () => {
    const r = parseEventoWaha(payloadVivo) as MensagemWaha
    expect(r.nome).toBe('Vivo Comunica')
  })

  it('aceita variação flat (senderAlt/fromAlt no payload)', () => {
    const r = parseEventoWaha({
      event: 'message.any',
      session: 'STK-3',
      payload: {
        id: 'x', from: '171288010219688@lid', fromMe: false, body: 'oi',
        senderAlt: '5562988887777@s.whatsapp.net',
      },
    }) as MensagemWaha
    expect(r.telefone_alt).toBe('5562988887777')
  })

  it('strip do sufixo de dispositivo no SenderAlt (556295094949:23 → 556295094949)', () => {
    const r = parseEventoWaha({
      event: 'message.any',
      session: 'STK-2',
      payload: {
        id: 'false_38195379097631@lid_3EB0X',
        timestamp: 1790426000,
        from: '38195379097631@lid',
        fromMe: false,
        body: 'oi',
        pushName: 'Sustentalski Ltda',
        _data: { Info: { SenderAlt: '556295094949:23@s.whatsapp.net' } },
      },
    }) as MensagemWaha
    expect(r.telefone_alt).toBe('556295094949')
  })

  it('pushName vazio vira null (sempre permite fallback)', () => {
    const r = parseEventoWaha({
      event: 'message.any', session: 'STK-3',
      payload: { id: 'x', from: '5562999990000@c.us', fromMe: false, body: 'oi', pushName: '' },
    }) as MensagemWaha
    expect(r.nome).toBeNull()
  })
})

describe('parseEventoWaha', () => {
  it('extrai os campos de uma mensagem de texto', () => {
    const resultado = parseEventoWaha(fixtures.message_text) as MensagemWaha

    expect(resultado.evento).toBe('message')
    expect(resultado.telefone).toBe('5562999990000')
    expect(resultado.conteudo).toBe('Olá, tudo bem?')
    expect(resultado.tipo_midia).toBeNull()
    expect(resultado.url_midia).toBeNull()
    expect(resultado.whatsapp_message_id).toBe(
      'false_5562999990000@c.us_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    )
    expect(resultado.from_me).toBe(false)
    expect(resultado.grupo).toBe(false)
  })

  it('extrai mídia com tipo, url e file_name', () => {
    const resultado = parseEventoWaha(fixtures.message_media) as MensagemWaha

    expect(resultado.tipo_midia).toBe('image')
    expect(resultado.url_midia).toBe(
      'http://localhost:3000/api/files/false_5562999990000@c.us_BBBB.jpg'
    )
    expect(resultado.conteudo).toBe('Check this out (caption for the media)!')
    expect(resultado.midia_erro).toBeNull()
  })

  it('marca mídia não baixada (url null) com o erro', () => {
    const resultado = parseEventoWaha(fixtures.message_media_not_downloaded) as MensagemWaha

    expect(resultado.tipo_midia).toBe('audio')
    expect(resultado.url_midia).toBeNull()
    expect(resultado.file_name).toBe('audio-0000.opus')
    expect(resultado.midia_erro).toBe('download error')
  })

  it('reconhece evento message.any (mensagens ENVIADAS do celular — fromMe)', () => {
    // REGRA REAL (prova em produção 23/09): em qualquer mensagem, `to` = EU,
    // `from` = o CHAT (interlocutor ou grupo). fromMe só muda a direção.
    const payload: any = { ...fixtures.message_text.payload }
    const resultado = parseEventoWaha({
      event: 'message.any',
      payload: {
        ...payload,
        fromMe: true,
        from: '5562999990000@c.us',
        to: '556234165014@c.us',
        id: 'true_556234165014@c.us_BEEF',
        body: 'beleza',
      },
    }) as MensagemWaha
    expect(resultado.evento).toBe('message')
    expect(resultado.from_me).toBe(true)
    // telefone vem do CHAT (from), NUNCA do `to` (que é o próprio usuário)
    expect(resultado.telefone).toBe('5562999990000')
    expect(resultado.conteudo).toBe('beleza')
    expect(resultado.whatsapp_message_id).toBe('true_556234165014@c.us_BEEF')
  })

  it('mensagem ENVIADA em grupo: chat = grupo (from @g.us), não o próprio usuário', () => {
    const resultado = parseEventoWaha({
      event: 'message.any',
      payload: {
        ...fixtures.message_text.payload,
        fromMe: true,
        from: '1203630498458665@g.us',
        to: '556234165014@c.us',
        body: 'teste',
      },
    }) as MensagemWaha
    expect(resultado.from_me).toBe(true)
    expect(resultado.grupo).toBe(true)
    expect(resultado.telefone).toBe('1203630498458665')
    expect(resultado.telefone).not.toBe('556234165014')
  })

  it('message.any de recebimento parseia igual ao evento message', () => {
    const payload: any = { ...fixtures.message_text.payload }
    const resultado = parseEventoWaha({ event: 'message.any', payload }) as MensagemWaha
    expect(resultado.evento).toBe('message')
    expect(resultado.from_me).toBe(false)
    expect(resultado.telefone).toBe('5562999990000')
    expect(resultado.conteudo).toBe(payload.body)
  })

  it('ignora mensagem de canal/newsletter (from terminado em @newsletter)', () => {
    const resultado = parseEventoWaha({
      event: 'message.any',
      payload: {
        id: '120363426287119703@newsletter_ABC123',
        from: '120363426287119703@newsletter',
        to: '5562999961553@s.whatsapp.net',
        fromMe: false,
        body: 'post de canal',
      },
    })
    expect(resultado.evento).toBe('ignorado')
  })

  it('ignora mensagem com type newsletter mesmo vindo de chat comum', () => {
    const resultado = parseEventoWaha({
      event: 'message.any',
      payload: {
        id: '3EB0ABC',
        from: '5562999990000@c.us',
        fromMe: false,
        type: 'newsletter',
        body: 'x',
      },
    })
    expect(resultado.evento).toBe('ignorado')
  })

  it('reconhece evento message.ack', () => {
    const resultado = parseEventoWaha(fixtures.message_ack_read) as AckWaha

    expect(resultado.evento).toBe('message.ack')
    expect(resultado.whatsapp_message_id).toBe(
      'true_11111111111@c.us_4CC5EDD64BC22EBA6D639F2AF571346C'
    )
    expect(resultado.ack).toBe('read')
  })

  it('reconhece evento session.status', () => {
    const resultado = parseEventoWaha(fixtures.session_status_working) as StatusWaha

    expect(resultado.evento).toBe('session.status')
    expect(resultado.session).toBe('STK-1')
    expect(resultado.status).toBe('WORKING')
  })

  it('detecta grupo pelo sufixo @g.us', () => {
    const payloadGrupo = {
      ...fixtures.message_text,
      payload: { ...fixtures.message_text.payload, from: '5562999990000@g.us' },
    }

    const resultado = parseEventoWaha(payloadGrupo) as MensagemWaha

    expect(resultado.grupo).toBe(true)
    expect(resultado.telefone).toBe('5562999990000')
  })

  it('retorna ignorado para evento desconhecido', () => {
    expect(parseEventoWaha({ event: 'presence.update', payload: {} })).toEqual({
      evento: 'ignorado',
    })
    expect(parseEventoWaha(null)).toEqual({ evento: 'ignorado' })
  })
})

describe('parseEventoWaha (payloads GOWS)', () => {
  it('aceita pushname em minúsculas (payload GOWS)', () => {
    const payload: any = { ...fixtures.message_text.payload }
    delete payload.pushName
    const resultado = parseEventoWaha({
      event: 'message',
      payload: { ...payload, pushname: 'Maria G.' },
    }) as MensagemWaha
    expect(resultado.nome).toBe('Maria G.')
  })

  it('marca mensagens vindas de JID @lid (número real é resolvido depois)', () => {
    const resultado = parseEventoWaha({
      event: 'message',
      payload: { ...fixtures.message_text.payload, from: '17502058848385@lid' },
    }) as MensagemWaha
    expect(resultado.de_lid).toBe(true)
    expect(resultado.jid).toBe('17502058848385@lid')
    expect(resultado.telefone).toBe('17502058848385')
  })

  it('não marca @c.us como lid', () => {
    const resultado = parseEventoWaha(fixtures.message_text) as MensagemWaha
    expect(resultado.de_lid).toBe(false)
  })
})

describe('mapearCheckmark', () => {
  it('mapeia ack_status do WAHA para o checkmark visual', () => {
    expect(mapearCheckmark(null)).toBe('enviando')
    expect(mapearCheckmark('pending')).toBe('enviando')
    expect(mapearCheckmark('error')).toBe('erro')
    expect(mapearCheckmark('server')).toBe('entregue')
    expect(mapearCheckmark('device')).toBe('entregue')
    expect(mapearCheckmark('read')).toBe('lido')
    expect(mapearCheckmark('played')).toBe('lido')
  })
})

describe('mapearTipoMidiaDb', () => {
  it('mapeia para os valores do CHECK constraint do banco', () => {
    expect(mapearTipoMidiaDb('image')).toBe('imagem')
    expect(mapearTipoMidiaDb('document')).toBe('documento')
    expect(mapearTipoMidiaDb('audio')).toBe('audio')
    expect(mapearTipoMidiaDb(null)).toBeNull()
  })

  it('aceita valores já em pt-BR e maiúsculas (tolerante)', () => {
    expect(mapearTipoMidiaDb('imagem')).toBe('imagem')
    expect(mapearTipoMidiaDb('DOCUMENT')).toBe('documento')
  })

  it('preserva video e sticker (migração 068 amplia o CHECK)', () => {
    expect(mapearTipoMidiaDb('video')).toBe('video')
    expect(mapearTipoMidiaDb('sticker')).toBe('sticker')
  })
})

describe('montarConteudo', () => {
  it('usa [tipo] para mensagens com mídia', () => {
    const msg = parseEventoWaha(fixtures.message_media) as MensagemWaha
    expect(montarConteudo(msg)).toBe('[image]')
  })

  it('usa o texto para mensagens sem mídia', () => {
    const msg = parseEventoWaha(fixtures.message_text) as MensagemWaha
    expect(montarConteudo(msg)).toBe('Olá, tudo bem?')
  })
})

describe('ehPlaceholderConteudo (evita legenda [image] duplicada na imagem)', () => {
  it('reconhece placeholders de mídia gerados pelo WAHA, pelo banco e pelo legado Evolution', () => {
    for (const p of ['[image]', '[imagem]', '[audio]', '[áudio]', '[ptt]', '[video]', '[vídeo]', '[document]', '[documento]', '[sticker]', '[figurinha]', '[gif]']) {
      expect(ehPlaceholderConteudo(p), p).toBe(true)
    }
    expect(ehPlaceholderConteudo('[IMAGE]')).toBe(true) // caixa alta
    expect(ehPlaceholderConteudo('[ Imagem ]')).toBe(true) // espaços internos
  })

  it('texto de verdade nunca é placeholder, mesmo entre colchetes', () => {
    for (const t of ['Olá, tudo bem?', '[risos] que demais', 'segue o comprovante [2024]', '[anexo] pedido.pdf', 'foto [imagem] na legenda', '']) {
      expect(ehPlaceholderConteudo(t), t).toBe(false)
    }
    expect(ehPlaceholderConteudo(null)).toBe(false)
    expect(ehPlaceholderConteudo(undefined)).toBe(false)
  })
})

describe('parseEventoWaha — telefone numa mensagem MINHA (fromMe) [bug 30/09]', () => {
  // Payload REAL do WAHA em 30/09: numa mensagem enviada por mim, `from` é o chat
  // (lid do cliente) e os campos de REMETENTE trazem o MEU número —
  // `_data.Info.SenderAlt` vem vazio e os campos planos (senderAlt/fromAlt/
  // participantAlt) são o remetente (= eu). O telefone do cliente está em
  // `_data.Info.RecipientAlt`. Antes do fix o extractor lia os campos do
  // remetente e o chat inteiro era arquivado no atendimento do NOSSO número.
  const payloadMinha = {
    event: 'message.any',
    session: 'STK-1',
    payload: {
      id: 'true_279885889175741@lid_ACDB99210F71E0E09C3932064D2BCA32',
      timestamp: 1790784546,
      from: '279885889175741@lid',
      fromMe: true,
      body: 'Muito grato Alan.',
      senderAlt: '556295094949@s.whatsapp.net', // = EU (remetente)
      _data: {
        Info: {
          SenderAlt: '',
          RecipientAlt: '554784227161@s.whatsapp.net', // = o cliente
          PushName: 'Sustentalski Ltda', // = o nosso nome
        },
      },
    },
  }

  it('usa RecipientAlt (o cliente) quando a mensagem é minha', () => {
    const r = parseEventoWaha(payloadMinha) as MensagemWaha
    expect(r.de_lid).toBe(true)
    expect(r.telefone_alt).toBe('554784227161')
  })

  it('NUNCA devolve o remetente (nós) como telefone do cliente', () => {
    const r = parseEventoWaha({
      ...payloadMinha,
      payload: {
        ...payloadMinha.payload,
        _data: { Info: { SenderAlt: '556295094949:23@s.whatsapp.net' } },
      },
    }) as MensagemWaha
    expect(r.telefone_alt).toBeNull()
  })

  it('mensagem recebida continua lendo o remetente (cliente) normalmente', () => {
    const r = parseEventoWaha({
      ...payloadMinha,
      payload: {
        ...payloadMinha.payload,
        fromMe: false,
        senderAlt: '554784227161@s.whatsapp.net',
        _data: { Info: { SenderAlt: '554784227161@s.whatsapp.net', RecipientAlt: '' } },
      },
    }) as MensagemWaha
    expect(r.telefone_alt).toBe('554784227161')
  })
})

describe('parseEventoWaha — conteúdos sem texto e sem mídia [bug 30/09]', () => {
  // Payload REAL de 30/09 15:43 (Alan): cartão de contato — body null,
  // hasMedia false → o CRM gravava '' e a rota respondia 400 "Mensagem vazia".
  // A mensagem sumia do atendimento (mesma coisa com localização).
  it('cartão de contato (vCard) vira conteúdo e não é descartado', () => {
    const r = parseEventoWaha({
      event: 'message.any',
      session: 'STK-1',
      payload: {
        id: 'false_279885889175741@lid_AC7D94C24882527FAA787EC996E011FE',
        timestamp: 1790783021,
        from: '279885889175741@lid',
        fromMe: false,
        body: null,
        hasMedia: false,
        vCards: ['BEGIN:VCARD\nVERSION:3.0\nN:SISTEL;Sr;Eduardo\nEND:VCARD'],
        _data: { Info: { SenderAlt: '554784227161@s.whatsapp.net', Type: 'media', MediaType: 'vcard' } },
      },
    }) as MensagemWaha
    expect(montarConteudo(r)).not.toBe('')
    expect(montarConteudo(r)).toBe('[contato]')
  })

  it('localização vira conteúdo e não é descartado', () => {
    const r = parseEventoWaha({
      event: 'message.any',
      session: 'STK-1',
      payload: {
        id: 'false_279885889175741@lid_LOC123',
        timestamp: 1790783022,
        from: '279885889175741@lid',
        fromMe: false,
        body: null,
        hasMedia: false,
        location: { degreesLatitude: -16.7, degreesLongitude: -49.3 },
      },
    }) as MensagemWaha
    expect(montarConteudo(r)).not.toBe('')
    expect(montarConteudo(r)).toBe('[localização]')
  })
})

describe('rankAck / limiares (Fase 4 — ack monotônico dos disparos)', () => {
  it('ordena os acks na ordem do WhatsApp', () => {
    expect(rankAck('error')).toBeLessThan(rankAck('pending'))
    expect(rankAck('pending')).toBeLessThan(rankAck('server'))
    expect(rankAck('server')).toBeLessThan(rankAck('device'))
    expect(rankAck('device')).toBeLessThan(rankAck('read'))
    expect(rankAck('read')).toBeLessThan(rankAck('played'))
  })

  it('null/vazio/desconhecido fica abaixo de qualquer ack (inclusive error)', () => {
    expect(rankAck(null)).toBeLessThan(rankAck('error'))
    expect(rankAck(undefined)).toBeLessThan(rankAck('error'))
    expect(rankAck('')).toBeLessThan(rankAck('error'))
    expect(rankAck('desconhecido')).toBeLessThan(rankAck('error'))
  })

  it('entregue = server ou acima; lido = read ou acima (mesma regra do checkmark)', () => {
    expect(ackEntregue('pending')).toBe(false)
    expect(ackEntregue('error')).toBe(false)
    expect(ackEntregue('server')).toBe(true)
    expect(ackEntregue('device')).toBe(true)
    expect(ackEntregue('read')).toBe(true)
    expect(ackLido('device')).toBe(false)
    expect(ackLido('read')).toBe(true)
    expect(ackLido('played')).toBe(true)
    expect(ackLido(null)).toBe(false)
  })
})
