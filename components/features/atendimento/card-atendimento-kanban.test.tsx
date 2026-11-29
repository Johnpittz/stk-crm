// @vitest-environment jsdom
/**
 * Card de atendimento no Kanban — 2ª leva de testes.
 *
 * Cobre: nome exibido (cadastro do cliente → nome_cliente → fallback),
 * badge "NOVO" (não lido), prefixo de quem falou por último ("Você:" vs
 * "Cliente:"), telefone/hora formatados, estado sem mensagem, botão
 * "Abrir Chat" (sumir quando disabled) e o callback onAbrirChat.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"

import { CardAtendimentoKanban } from "./card-atendimento-kanban"

afterEach(() => cleanup())

const atendimento = (parcial: any = {}) => ({
  id: "at-1",
  telefone_cliente: "31999990000",
  nome_cliente: "João",
  assunto: "Fatura",
  ultima_mensagem: "Bom dia, tudo bem?",
  ultima_mensagem_data: "2026-01-10T09:30:00.000Z",
  status: "aguardando",
  transbordado: false,
  nao_lido: false,
  vendedor_interagiu: false,
  ultima_mensagem_remetente: null,
  data_fechamento: null,
  clientes: { id: "cli-1", nome_razao_social: "João Pedro" },
  ...parcial,
})

function renderCard(props: any = {}, atend = atendimento()) {
  const onAbrirChat = vi.fn()
  const utils = render(
    <CardAtendimentoKanban atendimento={atend} onAbrirChat={onAbrirChat} {...props} />
  )
  return { ...utils, onAbrirChat }
}

describe("CardAtendimentoKanban — renderização", () => {
  it("mostra o badge de atendimento, o nome do CADASTRO e o telefone", () => {
    renderCard()
    expect(screen.getByText("ATENDIMENTO")).toBeTruthy()
    expect(screen.getByText("João Pedro")).toBeTruthy()
    expect(screen.getByText("31999990000")).toBeTruthy()
  })

  it("cai para o nome do WhatsApp e depois para o fallback", () => {
    renderCard({}, atendimento({ clientes: null, nome_cliente: "Maria" }))
    expect(screen.getByText("Maria")).toBeTruthy()

    cleanup()
    renderCard({}, atendimento({ clientes: null, nome_cliente: null }))
    expect(screen.getByText("Cliente não identificado")).toBeTruthy()
  })

  it("badge NOVO só quando a mensagem não foi lida", () => {
    renderCard({}, atendimento({ nao_lido: true }))
    expect(screen.getByText("NOVO")).toBeTruthy()

    cleanup()
    renderCard()
    expect(screen.queryByText("NOVO")).toBeNull()
  })

  it("prefixo 'Você:' quando o vendedor falou por último, 'Cliente:' quando foi o cliente", () => {
    renderCard({}, atendimento({ ultima_mensagem_remetente: "vendedor" }))
    expect(screen.getByText("Você:")).toBeTruthy()
    expect(screen.queryByText("Cliente:")).toBeNull()

    cleanup()
    renderCard({}, atendimento({ ultima_mensagem_remetente: "cliente" }))
    expect(screen.getByText("Cliente:")).toBeTruthy()
    expect(screen.queryByText("Você:")).toBeNull()
  })

  it("sem mensagem não mostra o bloco de conversa", () => {
    renderCard({}, atendimento({ ultima_mensagem: null }))
    expect(screen.queryByText(/tudo bem/)).toBeNull()
    expect(screen.getByText("João Pedro")).toBeTruthy()
  })

  it("mostra a hora da última mensagem formatada em pt-BR", () => {
    renderCard()
    // 09:30Z em UTC (fuso do CI) — aceita qualquer formato com os dois dígitos
    expect(screen.getByText(/\d{2}:\d{2}/)).toBeTruthy()
  })

  it("sem data de mensagem não mostra a hora", () => {
    renderCard({}, atendimento({ ultima_mensagem_data: null }))
    expect(screen.queryByText(/\d{2}:\d{2}/)).toBeNull()
  })
})

describe("CardAtendimentoKanban — botão Abrir Chat", () => {
  it("chama onAbrirChat com o atendimento inteiro", () => {
    const atend = atendimento()
    const { onAbrirChat } = renderCard({}, atend)
    fireEvent.click(screen.getByText("Abrir Chat"))
    expect(onAbrirChat).toHaveBeenCalledTimes(1)
    expect(onAbrirChat.mock.calls[0][0]).toEqual(atend)
  })

  it("quando disabled o botão some (não dá para abrir)", () => {
    const { onAbrirChat } = renderCard({ disabled: true })
    expect(screen.queryByText("Abrir Chat")).toBeNull()
    expect(onAbrirChat).not.toHaveBeenCalled()
  })
})
