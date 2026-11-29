// @vitest-environment jsdom
/**
 * Modal de detalhes da Tarefa (Atendimento) — 2ª leva de testes.
 *
 * Cobre: renderização (badges, cliente, datas, descrição), transições de
 * coluna (pendente → em andamento), o fluxo de conclusão com validação de
 * resultado/observação/valor (regra: valor só quando "sucesso"), edição de
 * uma tarefa concluída e exclusão com confirm().
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react"

const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
  },
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }))

import { ModalDetalhesTarefa } from "./modal-detalhes-tarefa"

// jsdom não tem scrollIntoView (radix Select precisa)
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }))

function tarefa(parcial: Record<string, any> = {}) {
  return {
    id: "tar-1",
    titulo: "Ligar para João",
    descricao: "Falar sobre a fatura de dezembro",
    tipo: "ligacao",
    prioridade: "alta",
    status: "pendente",
    coluna_kanban: "a_fazer",
    data_inicio: "2026-01-10",
    hora_inicio: "09:00",
    data_fim: "2026-01-20",
    hora_fim: null,
    resultado: null,
    observacao_resultado: null,
    valor_venda: null,
    cliente_nome: "João Pedro",
    clientes: { id: "cli-1", nome_razao_social: "João Pedro" },
    ...parcial,
  }
}

let onClose: any
let onAtualizar: any

function abrir(props: any = {}) {
  return render(
    <ModalDetalhesTarefa
      tarefa={tarefa()}
      aberto
      onClose={onClose}
      onAtualizar={onAtualizar}
      {...props}
    />
  )
}

/** Abre um Select radix pelo texto visível do trigger. */
function abrirSelect(textoVisivel: string) {
  const trigger = screen.getByText(textoVisivel).closest("[role=combobox]") as HTMLElement
  fireEvent.click(trigger)
}

function escolher(textoOpcao: string) {
  fireEvent.click(screen.getByText(textoOpcao))
}

function chamadas(method: string) {
  return fetchMock.mock.calls.filter(([, init]: any) => init?.method === method) as unknown as Array<
    [string, any]
  >
}

function corpo(method: string, indice = 0) {
  return JSON.parse(chamadas(method)[indice][1].body)
}

beforeEach(() => {
  fetchMock.mockClear()
  mockSupabase.auth.getSession.mockClear()
  onClose = vi.fn()
  onAtualizar = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("confirm", vi.fn(() => true))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ModalDetalhesTarefa — renderização", () => {
  it("mostra título, prioridade, tipo, status, cliente e datas", async () => {
    abrir()
    await screen.findByRole("dialog")

    expect(screen.getByText("Ligar para João")).toBeTruthy()
    expect(screen.getByText("alta")).toBeTruthy()
    expect(screen.getByText("Ligação")).toBeTruthy()
    expect(screen.getByText("A Fazer")).toBeTruthy()
    expect(screen.getByText("João Pedro")).toBeTruthy()
    expect(screen.getByText("10/01/2026")).toBeTruthy()
    expect(screen.getByText("20/01/2026")).toBeTruthy()
    expect(screen.getByText("Falar sobre a fatura de dezembro")).toBeTruthy()
  })

  it("datas vazias viram '—'", async () => {
    abrir({ tarefa: tarefa({ data_inicio: null, data_fim: null }) })
    await screen.findByRole("dialog")
    expect(screen.getAllByText("—")).toHaveLength(2)
  })

  it("sem tarefa não renderiza nada (não quebra)", () => {
    const { container } = render(
      <ModalDetalhesTarefa tarefa={null} aberto onClose={onClose} onAtualizar={onAtualizar} />
    )
    expect(container.innerHTML).toBe("")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("fechado não mostra o diálogo", () => {
    abrir({ aberto: false })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("tarefa concluída mostra badge 'Concluído' e o resultado registrado", async () => {
    abrir({
      tarefa: tarefa({
        coluna_kanban: "concluida",
        resultado: "sucesso",
        observacao_resultado: "Venda fechada",
        valor_venda: 1500,
      }),
    })
    await screen.findByRole("dialog")
    expect(screen.getByText("Concluído")).toBeTruthy()
    expect(screen.getByText("✅ Sucesso")).toBeTruthy()
    expect(screen.getByText("Venda fechada")).toBeTruthy()
    expect(screen.getByText(/R\$\s?1\.500,00/)).toBeTruthy()
  })
})

describe("ModalDetalhesTarefa — transições de coluna", () => {
  it("'Andamento' faz PATCH {coluna_kanban: em_andamento, status} e fecha", async () => {
    abrir()
    await screen.findByRole("dialog")

    fireEvent.click(screen.getByText("Andamento"))

    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(chamadas("PATCH")[0][0]).toBe("/api/tarefas")
    expect(corpo("PATCH")).toEqual({
      id: "tar-1",
      coluna_kanban: "em_andamento",
      status: "em_andamento",
    })
    expect(onAtualizar).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it("em andamento troca o badge e habilita o caminho de conclusão", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento", status: "em_andamento" }) })
    await screen.findByRole("dialog")

    const metadados = screen.getByText("Ligação").parentElement as HTMLElement
    expect(within(metadados).getByText("Andamento")).toBeTruthy()
    expect(screen.queryByText("A Fazer")).toBeNull()
    // não salva nada ao clicar: só abre o formulário
    fireEvent.click(screen.getByText("Concluir"))
    expect(await screen.findByText("Registrar resultado da tarefa")).toBeTruthy()
    expect(chamadas("PATCH")).toHaveLength(0)
    expect(onClose).not.toHaveBeenCalled()
  })

  it("tarefa concluída não oferece mover (só Editar)", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "concluida" }) })
    await screen.findByRole("dialog")
    expect(screen.getByText(/✏️ Editar/)).toBeTruthy()
    expect(screen.queryByText("Andamento")).toBeNull()
    expect(screen.queryByText("Concluir")).toBeNull()
  })

  it("aberto com iniciarConcluindo já entra no formulário de conclusão", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }), iniciarConcluindo: true })
    expect(await screen.findByText("Registrar resultado da tarefa")).toBeTruthy()
  })
})

describe("ModalDetalhesTarefa — conclusão com validação", () => {
  function concluir() {
    return screen.getByText("Confirmar conclusão") as HTMLButtonElement
  }

  it("Confirmar fica desabilitado até resultado + observação (+ valor se sucesso)", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }) })
    await screen.findByRole("dialog")
    fireEvent.click(screen.getByText("Concluir"))
    await screen.findByText("Registrar resultado da tarefa")

    expect(concluir().disabled).toBe(true)

    // resultado sozinho não basta
    abrirSelect("Selecione...")
    escolher("✅ Sucesso — contato/negociação realizada")
    expect(concluir().disabled).toBe(true)
    // sucesso exige valor: o campo apareceu
    expect(screen.getByPlaceholderText("0,00")).toBeTruthy()

    abrirSelect("Selecione...")
    escolher("Venda fechada")
    expect(concluir().disabled).toBe(true) // ainda sem valor

    fireEvent.change(screen.getByPlaceholderText("0,00"), {
      target: { value: "123456" },
    })
    expect(concluir().disabled).toBe(false)
  })

  it("resultado que não é sucesso não pede valor", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }) })
    await screen.findByRole("dialog")
    fireEvent.click(screen.getByText("Concluir"))
    await screen.findByText("Registrar resultado da tarefa")

    abrirSelect("Selecione...")
    escolher("❌ Insucesso — não houve interesse")
    expect(screen.queryByPlaceholderText("0,00")).toBeNull()

    abrirSelect("Selecione...")
    escolher("Sem interesse")
    expect(concluir().disabled).toBe(false)
  })

  it("as opções de observação mudam conforme o resultado", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }) })
    await screen.findByRole("dialog")
    fireEvent.click(screen.getByText("Concluir"))
    await screen.findByText("Registrar resultado da tarefa")

    abrirSelect("Selecione...")
    escolher("📞 Sem contato — não atendeu")
    abrirSelect("Selecione...")
    expect(screen.getByText("Número inválido")).toBeTruthy()
    expect(screen.queryByText("Venda fechada")).toBeNull()

    // trocar o resultado zera a observação escolhida
    fireEvent.click(screen.getByText("Número inválido")) // fecha o select
    abrirSelect("📞 Sem contato — não atendeu") // trigger do Resultado
    escolher("✅ Sucesso — contato/negociação realizada")
    expect(screen.queryByText("Número inválido")).toBeNull()
    abrirSelect("Selecione...")
    expect(screen.getByText("Venda fechada")).toBeTruthy()
  })

  it("confirmação grava resultado, observação e valor (1.234,56 → 1234.56) e fecha", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }) })
    await screen.findByRole("dialog")
    fireEvent.click(screen.getByText("Concluir"))
    await screen.findByText("Registrar resultado da tarefa")

    abrirSelect("Selecione...")
    escolher("✅ Sucesso — contato/negociação realizada")
    abrirSelect("Selecione...")
    escolher("Venda fechada")
    fireEvent.change(screen.getByPlaceholderText("0,00"), {
      target: { value: "123456" }, // digitação em centavos vira "1.234,56"
    })
    expect((screen.getByPlaceholderText("0,00") as HTMLInputElement).value).toBe("1.234,56")

    fireEvent.click(concluir())

    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(corpo("PATCH")).toEqual({
      id: "tar-1",
      coluna_kanban: "concluida",
      status: "concluida",
      titulo: "Ligar para João",
      descricao: "Falar sobre a fatura de dezembro",
      prioridade: "alta",
      resultado: "sucesso",
      observacao_resultado: "Venda fechada",
      valor_venda: 1234.56,
    })
    expect(onAtualizar).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it("sem sucesso não manda valor_venda no corpo", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }) })
    await screen.findByRole("dialog")
    fireEvent.click(screen.getByText("Concluir"))
    await screen.findByText("Registrar resultado da tarefa")

    abrirSelect("Selecione...")
    escolher("🔄 Follow-up necessário")
    abrirSelect("Selecione...")
    escolher("Enviar orçamento")

    fireEvent.click(concluir())
    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(corpo("PATCH")).not.toHaveProperty("valor_venda")
    expect(corpo("PATCH").resultado).toBe("follow_up_necessario")
  })

  it("Cancelar o fluxo volta para a visualização sem tocar na API", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "em_andamento" }) })
    await screen.findByRole("dialog")
    fireEvent.click(screen.getByText("Concluir"))
    await screen.findByText("Registrar resultado da tarefa")

    fireEvent.click(screen.getByText("Cancelar"))
    expect(screen.queryByText("Registrar resultado da tarefa")).toBeNull()
    expect(screen.getByText("Concluir")).toBeTruthy()
    expect(chamadas("PATCH")).toHaveLength(0)
  })
})

describe("ModalDetalhesTarefa — edição de tarefa concluída", () => {
  it("Editar libera os campos e Salvar faz PATCH só com os dados editados", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "concluida" }) })
    await screen.findByRole("dialog")

    fireEvent.click(screen.getByText(/✏️ Editar/))
    const input = screen.getByDisplayValue("Ligar para João") as HTMLInputElement
    fireEvent.change(input, { target: { value: "Ligar para João (revisar)" } })

    fireEvent.click(screen.getByText("Salvar"))

    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(corpo("PATCH")).toEqual({
      id: "tar-1",
      titulo: "Ligar para João (revisar)",
      descricao: "Falar sobre a fatura de dezembro",
      prioridade: "alta",
    })
    expect(onClose).toHaveBeenCalled()
  })

  it("valor vazio em tarefa com sucesso NÃO zera o valor já salvo", async () => {
    abrir({
      tarefa: tarefa({
        coluna_kanban: "concluida",
        resultado: "sucesso",
        valor_venda: 1500,
      }),
    })
    await screen.findByRole("dialog")

    fireEvent.click(screen.getByText(/✏️ Editar/))
    const valor = screen.getByPlaceholderText("0,00") as HTMLInputElement
    expect(valor.value).toBe("1.500,00")
    fireEvent.change(valor, { target: { value: "" } })

    fireEvent.click(screen.getByText("Salvar"))
    await waitFor(() => expect(chamadas("PATCH")).toHaveLength(1))
    expect(corpo("PATCH")).not.toHaveProperty("valor_venda")
  })

  it("Cancelar edição restaura o título original e não chama a API", async () => {
    abrir({ tarefa: tarefa({ coluna_kanban: "concluida" }) })
    await screen.findByRole("dialog")

    fireEvent.click(screen.getByText(/✏️ Editar/))
    fireEvent.change(screen.getByDisplayValue("Ligar para João"), {
      target: { value: "Título errado" },
    })
    fireEvent.click(screen.getByText("Cancelar"))

    expect(screen.getByText("Ligar para João")).toBeTruthy()
    expect(screen.queryByText("Título errado")).toBeNull()
    expect(chamadas("PATCH")).toHaveLength(0)
  })
})

describe("ModalDetalhesTarefa — exclusão", () => {
  it("confirm() sim → DELETE e fecha", async () => {
    abrir()
    await screen.findByRole("dialog")

    const dialogo = screen.getByRole("dialog")
    const excluir = Array.from(dialogo.querySelectorAll("button")).find((b) =>
      b.className.includes("ml-auto")
    ) as HTMLElement
    expect(excluir).toBeTruthy()

    fireEvent.click(excluir)

    await waitFor(() => expect(chamadas("DELETE")).toHaveLength(1))
    expect(chamadas("DELETE")[0][0]).toBe("/api/tarefas?id=tar-1")
    expect(onAtualizar).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it("confirm() não → não exclui", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false))
    abrir()
    await screen.findByRole("dialog")

    const dialogo = screen.getByRole("dialog")
    const excluir = Array.from(dialogo.querySelectorAll("button")).find((b) =>
      b.className.includes("ml-auto")
    ) as HTMLElement

    fireEvent.click(excluir)
    await new Promise((r) => setTimeout(r, 20))
    expect(chamadas("DELETE")).toHaveLength(0)
    expect(onClose).not.toHaveBeenCalled()
  })
})
