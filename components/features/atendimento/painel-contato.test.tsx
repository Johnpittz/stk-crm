// @vitest-environment jsdom
/**
 * PainelContato — painel direito do Atendimento (dados do contato, funil,
 * cliente, abas e etiquetas).
 *
 * Cobre: estado vazio, nome/telefone/status, "Concluir", "Enviar para o funil"
 * (com card já existente), criação de cliente com checagem de duplicata,
 * enriquecimento de cadastro, abas Dados/Propostas, vínculo automático de
 * cliente pelo telefone e o CRUD de etiquetas.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

// Cadeia do supabase compartilhada (igual ao singleton do browser): o
// `from()` devolve SEMPRE o mesmo objeto para os callbacks serem estáveis.
const { chain } = vi.hoisted(() => {
  const c: any = {}
  c.update = vi.fn(() => c)
  c.eq = vi.fn(() => Promise.resolve({ error: null }))
  c.select = vi.fn(() => c)
  c.single = vi.fn(async () => ({ data: null, error: null }))
  return { chain: c }
})

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste" } },
      }),
    },
    from: () => chain,
  }
  return { createClient: () => client }
})

import { PainelContato } from "./painel-contato"

const fetchMock = vi.fn()
type Resposta = { ok?: boolean; json?: unknown }
type Rota = Resposta | ((url: string, init?: RequestInit) => Resposta)

function stub(rotas: Record<string, Rota>) {
  fetchMock.mockImplementation((url: unknown, init?: RequestInit) => {
    const alvo = String(url)
    const metodo = (init?.method || "GET").toUpperCase()
    for (const [chave, def] of Object.entries(rotas)) {
      const [m, rota] = chave.split(" ")
      if (m === metodo && alvo.startsWith(rota)) {
        const r = typeof def === "function" ? def(alvo, init) : def
        return Promise.resolve({
          ok: r.ok !== false,
          json: async () => r.json ?? {},
        })
      }
    }
    return Promise.resolve({ ok: true, json: async () => ({}) })
  })
}

function chamadas(metodo: string, caminhoExato?: string) {
  // compara o CAMINHO sem query string, senão "/api/clientes" engole
  // "/api/clientes/check-duplicate"
  return fetchMock.mock.calls.filter(
    ([u, i]) =>
      ((i as RequestInit | undefined)?.method || "GET").toUpperCase() === metodo &&
      (!caminhoExato || String(u).split("?")[0] === caminhoExato)
  ) as Array<[string, RequestInit | undefined]>
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
  vi.stubGlobal("fetch", fetchMock)
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const AT = {
  id: "AT-1",
  telefone_cliente: "62981269368",
  nome_cliente: "João da Silva",
  status: "aberto",
  cliente_id: null as string | null,
  clientes: null as any,
  created_at: "2026-01-15T10:00:00.000Z",
  nao_lido: false,
  badge: null as string | null,
  ultima_mensagem: null as string | null,
}

const onFechar = vi.fn()
const onMarcarConcluido = vi.fn()
const onEtiquetaChange = vi.fn()
const onClienteCriado = vi.fn()
const base = { onFechar, onMarcarConcluido, onEtiquetaChange, onClienteCriado }

function abrir(props: Partial<Parameters<typeof PainelContato>[0]> = {}) {
  return render(<PainelContato {...base} atendimento={AT} {...props} />)
}

describe("PainelContato", () => {
  it("sem conversa selecionada mostra o estado vazio e não busca nada", () => {
    render(<PainelContato {...base} atendimento={null} />)
    expect(screen.getByText("Selecione uma conversa para ver as informações")).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("cabeçalho: nome do atendimento, telefone, iniciais e status Aberto", async () => {
    stub({})
    abrir()
    // sem cliente vinculado com telefone divergente → nome salvo no atendimento
    expect(await screen.findByText("João da Silva")).toBeTruthy()
    expect(screen.getAllByText("62981269368").length).toBeGreaterThan(0)
    expect(screen.getByText("JO")).toBeTruthy() // iniciais do avatar
    expect(screen.getByText("Aberto")).toBeTruthy()
    // sem cliente → mostra o CTA de criação, não o de enriquecer
    expect(screen.getByText("Criar Cliente")).toBeTruthy()
    expect(screen.queryByText("Enriquecer com detalhes")).toBeNull()
  })

  it("Concluir chama onMarcarConcluido com o id", async () => {
    stub({})
    abrir()
    fireEvent.click(await screen.findByText("Concluir"))
    expect(onMarcarConcluido).toHaveBeenCalledWith("AT-1")
  })

  it("concluído mostra 'Concluído' e some com o botão Concluir", async () => {
    stub({})
    abrir({ atendimento: { ...AT, status: "fechado" } })
    expect(await screen.findByText("Concluído")).toBeTruthy()
    expect(screen.queryByText("Concluir")).toBeNull()
    expect(screen.queryByText("Aberto")).toBeNull()
  })

  it("funil: sem card, 'Enviar para o funil' cria a oportunidade e trava o botão", async () => {
    stub({
      "GET /api/oportunidades": { ok: true, json: { oportunidades: [] } },
      "POST /api/oportunidades": { ok: true, json: { ok: true } },
    })
    abrir()
    const botao = await screen.findByText("Enviar para o funil")
    expect((botao.closest("button") as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(botao)
    expect(await screen.findByText("✓ Enviado ao funil — etapa Recebeu a Conta")).toBeTruthy()
    const criadas = chamadas("POST", "/api/oportunidades")
    expect(criadas).toHaveLength(1)
    expect(JSON.parse(String(criadas[0][1]!.body)).atendimento_id).toBe("AT-1")

    const agora = screen.getByText("✓ Está no funil").closest("button") as HTMLButtonElement
    expect(agora.disabled).toBe(true)
  })

  it("funil: card já existe → botão nasce travado e não duplica oportunidade", async () => {
    stub({
      "GET /api/oportunidades": {
        ok: true,
        json: { oportunidades: [{ id: "opp-1", titulo: "x" }] },
      },
    })
    abrir()
    const botao = await screen.findByText("✓ Está no funil")
    expect((botao.closest("button") as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(botao)
    await new Promise((r) => setTimeout(r, 30))
    expect(chamadas("POST", "/api/oportunidades")).toHaveLength(0)
  })

  it("Criar Cliente: Salvar fica travado sem nome e cadastro vincula o atendimento", async () => {
    stub({
      "POST /api/clientes": { ok: true, json: { cliente: { id: "c-new" } } },
    })
    abrir({ atendimento: { ...AT, nome_cliente: null as any } })
    fireEvent.click(await screen.findByText("Criar Cliente"))

    const nome = screen.getByPlaceholderText("Nome / Razão Social *")
    expect(nome).toBeTruthy()
    const salvar = screen.getByText("Salvar").closest("button") as HTMLButtonElement
    expect(salvar.disabled).toBe(true)

    fireEvent.change(nome, { target: { value: "Nova Loja" } })
    expect((screen.getByText("Salvar").closest("button") as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByText("Salvar"))

    expect(await screen.findByText("Cliente criado com sucesso!")).toBeTruthy()
    const post = chamadas("POST", "/api/clientes")
    expect(post).toHaveLength(1)
    expect(JSON.parse(String(post[0][1]!.body)).nome_razao_social).toBe("Nova Loja")
    // atendimento passa a apontar para o cliente novo
    expect(chain.update).toHaveBeenCalledWith({ cliente_id: "c-new" })
    // formulário fecha depois do sucesso
    expect(screen.queryByPlaceholderText("Nome / Razão Social *")).toBeNull()
  })

  it("Criar Cliente: CPF repetido bloqueia o cadastro com mensagem de duplicata", async () => {
    stub({
      "POST /api/clientes/check-duplicate": {
        ok: true,
        json: { exists: true, cliente: { nome_razao_social: "Maria Antônia" } },
      },
      "POST /api/clientes": { ok: true, json: { cliente: { id: "c-x" } } },
    })
    abrir()
    fireEvent.click(await screen.findByText("Criar Cliente"))
    fireEvent.change(screen.getByPlaceholderText("CPF/CNPJ"), {
      target: { value: "12345678900" },
    })
    fireEvent.click(screen.getByText("Salvar"))

    expect(
      await screen.findByText("Já existe cliente com este CPF/CNPJ: Maria Antônia")
    ).toBeTruthy()
    expect(chamadas("POST", "/api/clientes")).toHaveLength(0)
    // o form continua aberto para o usuário decidir
    expect(screen.getByPlaceholderText("Nome / Razão Social *")).toBeTruthy()
  })

  it("com cliente vinculado: enriquecer cadastro abre/fecha o formulário e salva via PUT", async () => {
    stub({ "PUT /api/clientes/c1": { ok: true, json: {} } })
    abrir({
      atendimento: {
        ...AT,
        cliente_id: "c1",
        clientes: {
          id: "c1",
          nome_razao_social: "Maria Loja",
          telefone: "62981269368",
          email: "maria@loja.com.br",
          cnpj_cpf: "11222333000181",
        },
      },
    })

    fireEvent.click(await screen.findByText("Enriquecer com detalhes"))
    expect(screen.getByText("Enriquecer Cadastro")).toBeTruthy()
    // dados do cliente já preenchem o form
    expect((screen.getByPlaceholderText("Nome / Razão Social") as HTMLInputElement).value).toBe(
      "Maria Loja"
    )
    fireEvent.click(screen.getByText("Fechar"))
    expect(screen.queryByText("Enriquecer Cadastro")).toBeNull()

    fireEvent.click(screen.getByText("Enriquecer com detalhes"))
    fireEvent.click(screen.getByText("Salvar"))
    expect(await screen.findByText("Cadastro enriquecido com sucesso!")).toBeTruthy()
    expect(chamadas("PUT", "/api/clientes/c1")).toHaveLength(1)
  })

  it("abas Dados/Propostas só aparecem com cliente vinculado", async () => {
    stub({})
    abrir()
    await screen.findByText("Criar Cliente")
    expect(screen.queryByText("Propostas")).toBeNull()
    expect(screen.queryByText("Dados")).toBeNull()
  })

  it("com cliente: aba Dados e aba Propostas abrem o conteúdo certo", async () => {
    stub({})
    abrir({
      atendimento: {
        ...AT,
        cliente_id: "c1",
        clientes: { id: "c1", nome_razao_social: "Maria Loja", telefone: "62981269368" },
      },
    })
    expect(await screen.findByText("Dados")).toBeTruthy()
    expect(screen.getByText("Informações do cliente vinculado.")).toBeTruthy()

    fireEvent.click(screen.getByText("Propostas"))
    expect(await screen.findByText(/Selecione GD ou RECIEE acima/)).toBeTruthy()

    fireEvent.click(screen.getByText("Dados"))
    expect(await screen.findByText("Informações do cliente vinculado.")).toBeTruthy()
  })

  it("Etiquetas: seção nasce fechada, abre lista completa e exclui as vinculadas", async () => {
    stub({
      "GET /api/atendimentos/etiquetas": {
        ok: true,
        json: { etiquetas: [{ etiqueta: "Contatos" }] },
      },
    })
    abrir()
    // fechada por padrão: nem busca nem lista aparecem
    expect(screen.queryByPlaceholderText("Busca")).toBeNull()

    const secao = await screen.findByRole("button", { name: /Etiquetas/ })
    expect(secao.textContent).toContain("1") // badge da vinculada
    fireEvent.click(secao)

    expect(screen.getByPlaceholderText("Busca")).toBeTruthy()
    expect(screen.getByText("Contatos")).toBeTruthy() // vira chip
    expect(screen.queryByRole("button", { name: "Contatos" })).toBeNull() // sai da lista
    expect(screen.getByRole("button", { name: "Fechado" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Venda Perdida" })).toBeTruthy()
  })

  it("busca de etiqueta filtra a lista e avisa quando nada bate", async () => {
    stub({ "GET /api/atendimentos/etiquetas": { ok: true, json: { etiquetas: [] } } })
    abrir()
    fireEvent.click(await screen.findByRole("button", { name: /Etiquetas/ }))
    const busca = await screen.findByPlaceholderText("Busca")

    fireEvent.change(busca, { target: { value: "fech" } })
    expect(screen.getByRole("button", { name: "Fechado" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Contatos" })).toBeNull()

    fireEvent.change(busca, { target: { value: "zzzz" } })
    expect(screen.getByText("Nenhuma etiqueta encontrada")).toBeTruthy()
  })

  it("vincular etiqueta: POST com o corpo certo, chip na tela e sai da lista", async () => {
    stub({
      "GET /api/atendimentos/etiquetas": { ok: true, json: { etiquetas: [] } },
      "POST /api/atendimentos/etiquetas": { ok: true, json: { ok: true } },
    })
    abrir()
    fireEvent.click(await screen.findByRole("button", { name: /Etiquetas/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Fechado" }))

    await waitFor(() =>
      expect(chamadas("POST", "/api/atendimentos/etiquetas")).toHaveLength(1)
    )
    expect(
      JSON.parse(String(chamadas("POST", "/api/atendimentos/etiquetas")[0][1]!.body))
    ).toEqual({ atendimento_id: "AT-1", etiqueta: "Fechado" })

    // vira chip (span clicável) e some das opções disponíveis
    await waitFor(() => expect(screen.queryByRole("button", { name: "Fechado" })).toBeNull())
    expect(screen.getByText("Fechado")).toBeTruthy()
    expect(onEtiquetaChange).toHaveBeenCalled()
  })

  it("remover etiqueta: DELETE com a query certa e a opção volta para a lista", async () => {
    stub({
      "GET /api/atendimentos/etiquetas": {
        ok: true,
        json: { etiquetas: [{ etiqueta: "Fechado" }] },
      },
      "DELETE /api/atendimentos/etiquetas": { ok: true, json: { ok: true } },
    })
    abrir()
    fireEvent.click(await screen.findByRole("button", { name: /Etiquetas/ }))
    // como chip (span) a etiqueta ainda não é botão
    expect(await screen.findByText("Fechado")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Fechado" })).toBeNull()

    fireEvent.click(screen.getByText("Fechado"))
    await waitFor(() =>
      expect(chamadas("DELETE", "/api/atendimentos/etiquetas")).toHaveLength(1)
    )
    expect(String(chamadas("DELETE", "/api/atendimentos/etiquetas")[0][0])).toContain(
      "etiqueta=Fechado"
    )
    // saiu do chip e voltou a ser opção disponível
    await waitFor(() => expect(screen.getByRole("button", { name: "Fechado" })).toBeTruthy())
    expect(onEtiquetaChange).toHaveBeenCalled()
  })

  it("atualização do polling (objeto novo, mesmo id) não apaga a busca de etiquetas", async () => {
    stub({ "GET /api/atendimentos/etiquetas": { ok: true, json: { etiquetas: [] } } })
    const { rerender } = abrir()
    fireEvent.click(await screen.findByRole("button", { name: /Etiquetas/ }))
    const busca = screen.getByPlaceholderText("Busca") as HTMLInputElement
    fireEvent.change(busca, { target: { value: "fech" } })
    expect(busca.value).toBe("fech")

    // page-data devolve um objeto NOVO a cada poll — mesmo id, mesma conversa
    rerender(<PainelContato {...base} atendimento={{ ...AT }} />)
    expect((screen.getByPlaceholderText("Busca") as HTMLInputElement).value).toBe("fech")
  })

  it("telefone já cadastrado em outro cliente → vincula automático e avisa a página", async () => {
    stub({
      "POST /api/clientes/check-duplicate": {
        ok: true,
        json: { exists: true, cliente: { id: "c9" }, source: "clientes" },
      },
    })
    abrir()
    await waitFor(() => expect(onClienteCriado).toHaveBeenCalled())
    expect(chain.update).toHaveBeenCalledWith({ cliente_id: "c9" })
    expect(chain.eq).toHaveBeenCalledWith("id", "AT-1")
    expect(await screen.findByText("Enriquecer com detalhes")).toBeTruthy()
  })
})
