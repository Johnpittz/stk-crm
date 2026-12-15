// @vitest-environment jsdom
/**
 * /clientes/[clienteId]/axs-novo — formulário de nova proposta AXS.
 *
 * Cobre: carga (tabela `clientes` com fallback na view), formatação de CPF/CEP,
 * ViaCEP, navegação dos 8 passos, geração própria, montagem do payload da fila,
 * atualização do cliente, estados de envio (botão desativado), erro da API
 * (`erros[]` do validarPayloadProposta), erro de rede e as telas de resultado.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

// jsdom não implementa APIs do Radix (Select/Switch/Popper)
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(window as any).ResizeObserver =
  (window as any).ResizeObserver || ResizeObserverStub;

const estado = vi.hoisted(() => ({
  push: [] as string[],
  voltas: 0,
  consultas: [] as string[],
  fila: { ok: true, status: 201, json: { message: "Proposta enfileirada" } } as any,
  filaLancar: null as Error | null,
  filaPendente: null as Promise<void> | null,
  viacep: {
    erro: false,
    logradouro: "Rua das Flores",
    bairro: "Centro",
    localidade: "Campinas",
    uf: "SP",
  } as any,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ clienteId: "c1" }),
  useRouter: () => ({
    push: (p: string) => estado.push.push(p),
    back: () => {
      estado.voltas += 1;
    },
    refresh: () => {},
  }),
}));

vi.mock("@/lib/supabase/client", async () => {
  const { cenario } = await import("@/lib/testes/supabase-fake");
  // createClient ESTÁVEL: a página usa o client como dependência de efeito
  const cliente = {
    from: (t: string) => {
      estado.consultas.push(t);
      return cenario.builder(t);
    },
  };
  return { createClient: () => cliente };
});

import { cenario } from "@/lib/testes/supabase-fake";
import AxSNovoPage from "./page";

let fetchMock: ReturnType<typeof vi.fn>;

function instalarFetch() {
  fetchMock = vi.fn(async (url: any, init: any = {}) => {
    const alvo = String(url);
    if (alvo.includes("viacep.com.br")) {
      return { ok: true, status: 200, json: async () => estado.viacep };
    }
    if (alvo.includes("/api/axs/fatura")) {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          caminho: "c1/123-fatura.pdf",
          nome: "fatura.pdf",
          leitura: { titular: "João da Silva", uc: "123456" },
        }),
      };
    }
    if (alvo.includes("/api/axs/fila")) {
      if (estado.filaLancar) throw estado.filaLancar;
      if (estado.filaPendente) await estado.filaPendente;
      return { ok: estado.fila.ok, status: estado.fila.status, json: async () => estado.fila.json };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const CLIENTE_TABELA = {
  id: "c1",
  nome_razao_social: "Rede ABC",
  cnpj_cpf: "123.456.789-00",
  email: "contato@rede.com",
  telefone: "(062) 3578-2650",
  cidade: "Goiânia",
  estado: "GO",
  classe_tarifaria: "Residencial",
  subgrupo_tarifario: "B1",
  instalacao: "987654",
  vencimento_fatura: "10",
  concessionaria: "EQUATORIAL GO",
  cep: "74000-000",
  logradouro: "Rua Original",
  numero: "12",
  bairro: "Setor Central",
};

beforeEach(() => {
  cenario.limpar();
  estado.push.length = 0;
  estado.voltas = 0;
  estado.consultas.length = 0;
  estado.fila = { ok: true, status: 201, json: { message: "Proposta enfileirada" } };
  estado.filaLancar = null;
  estado.filaPendente = null;
  estado.viacep = {
    erro: false,
    logradouro: "Rua das Flores",
    bairro: "Centro",
    localidade: "Campinas",
    uf: "SP",
  };
  cenario.tabelas.clientes = [{ ...CLIENTE_TABELA }];
  cenario.tabelas.v_unified_clientes = [];
  instalarFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function abrir() {
  render(<AxSNovoPage />);
  await screen.findByText("Nova Proposta AXS");
}

async function proximo(vezes = 1) {
  for (let i = 0; i < vezes; i++) {
    fireEvent.click(screen.getByRole("button", { name: /Próximo/ }));
  }
}

function anexarFatura() {
  const input = document.querySelector(
    'input[type="file"]'
  ) as HTMLInputElement | null;
  expect(input, "campo de arquivo da fatura não encontrado").toBeTruthy();
  fireEvent.change(input!, {
    target: {
      files: [new File(["pdf"], "fatura.pdf", { type: "application/pdf" })],
    },
  });
}

describe("conferência prévia da fatura", () => {
  it("divergência aparece lado a lado e trava o envio até confirmar", async () => {
    render(<AxSNovoPage />);
    expect(await screen.findByText("Nova Proposta AXS")).toBeTruthy();

    await proximo(4); // até a etapa Fatura
    anexarFatura();

    // a leitura (João da Silva / UC 123456) diverge do cadastro (Rede ABC)
    expect(
      await screen.findByText(/A fatura diverge do formulário/)
    ).toBeTruthy();
    const linhas = screen.getAllByText(/na fatura:/);
    expect(linhas[0].textContent).toContain("João da Silva");
    expect(linhas[0].textContent).toContain("Rede ABC");

    // sem confirmar, o envio é travado e a fila NÃO é chamada
    await proximo(3);
    expect(await screen.findByText("Resumo da Proposta AXS")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));
    expect(
      await screen.findByText(/Corrija os dados ou marque a confirmação/)
    ).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/api/axs/fila"))
    ).toBe(false);
  });
});

async function irAteRevisao() {
  await proximo(4); // até a etapa Fatura
  anexarFatura();
  // Conferência prévia: a leitura mockada (João da Silva/123456) diverge
  // do cadastro (Rede ABC) — confirma para seguir, como o vendedor faria.
  await waitFor(() => {
    expect(
      screen.queryByText(/Fatura confere com o formulário/) ||
        screen.queryByLabelText(/Conferi os dados e quero enfileirar/)
    ).toBeTruthy();
  });
  const chk = screen.queryByLabelText(
    /Conferi os dados e quero enfileirar mesmo assim/i
  );
  if (chk) fireEvent.click(chk);
  await proximo(3);
  expect(await screen.findByText("Resumo da Proposta AXS")).toBeTruthy();
}

function chamadaFila() {
  const achada = fetchMock.mock.calls.find(([u]) => String(u).includes("/api/axs/fila"));
  expect(achada, "POST /api/axs/fila não foi chamado").toBeTruthy();
  return JSON.parse(achada![1].body);
}

describe("carga do cliente", () => {
  it("mostra o loading e depois o formulário com o cliente", async () => {
    render(<AxSNovoPage />);
    expect(screen.getByText("Carregando dados do cliente...")).toBeTruthy();

    expect(await screen.findByText("Nova Proposta AXS")).toBeTruthy();
    // cabeçalho nome · CPF
    expect(screen.getByText("Rede ABC · 123.456.789-00")).toBeTruthy();
    expect(estado.consultas).toEqual(["clientes"]);
  });

  it("pré-preenche o formulário a partir da TABELA clientes (sem consultar a view)", async () => {
    await abrir();
    await proximo(1); // os campos do contratante

    expect(screen.getByDisplayValue("Rede ABC")).toBeTruthy();
    expect(screen.getByDisplayValue("123.456.789-00")).toBeTruthy();
    expect(screen.getByDisplayValue("contato@rede.com")).toBeTruthy();
    expect(screen.getByDisplayValue("(062) 3578-2650")).toBeTruthy();
    expect(estado.consultas).toEqual(["clientes"]);
  });

  it("cai para a view v_unified_clientes quando a linha não está na tabela", async () => {
    cenario.tabelas.clientes = [];
    cenario.tabelas.v_unified_clientes = [
      { id: "c1", nome: "CROPS AGROBUSINESS", cpf_cnpj: "99.888.777/0001-66" },
    ];

    await abrir();

    // normalizarCliente casa as duas grafias (view x tabela)
    expect(screen.getByText("CROPS AGROBUSINESS · 99.888.777/0001-66")).toBeTruthy();
    await proximo(1);
    expect(screen.getByDisplayValue("CROPS AGROBUSINESS")).toBeTruthy();
    expect(estado.consultas).toEqual(["clientes", "v_unified_clientes"]);
  });

  it("sem nenhuma fonte: renderiza sem o subtítulo do cabeçalho", async () => {
    cenario.tabelas.clientes = [];
    cenario.tabelas.v_unified_clientes = [];

    await abrir();

    expect(screen.queryByText(/·/)).toBeNull();
    expect(screen.getByText("Tipo de Imóvel")).toBeTruthy();
  });
});

describe("navegação dos passos", () => {
  it("começa no Passo 1 de 8 com 'Anterior' desativado e avança/volta", async () => {
    await abrir();

    expect(screen.getByText("Passo 1 de 8")).toBeTruthy();
    const anterior = screen.getByRole("button", { name: /Anterior/ }) as HTMLButtonElement;
    expect(anterior.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Próximo/ }));
    expect(screen.getByText("Passo 2 de 8")).toBeTruthy();
    expect(screen.getByText("Dados do Contratante")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /Anterior/ }) as HTMLButtonElement).disabled
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Anterior/ }));
    expect(screen.getByText("Passo 1 de 8")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /Anterior/ }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it("no passo 8 o botão de navegação vira 'Enviar para AXS'", async () => {
    await abrir();

    await irAteRevisao();

    expect(screen.getByText("Passo 8 de 8")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Enviar para AXS/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Próximo/ })).toBeNull();
  });

  it("selecionar o tipo de imóvel marca o cartão e troca PF/PJ", async () => {
    await abrir();

    const casa = screen.getByRole("button", { name: /Casa \/ Apartamento/ });
    expect(casa.className).not.toContain("bg-[#3B64CF]/10");
    fireEvent.click(casa);
    expect(casa.className).toContain("bg-[#3B64CF]/10");

    const pj = screen.getByRole("button", { name: /Pessoa Jurídica/ });
    fireEvent.click(pj);
    expect(pj.className).toContain("bg-[#3B64CF]/10");

    fireEvent.click(screen.getByRole("button", { name: /Próximo/ }));
    // PJ troca os campos do contratante e o badge do cabeçalho
    expect(screen.getByText("CNPJ *")).toBeTruthy();
    expect(screen.queryByText("CPF *")).toBeNull();
    expect(screen.getByText("PJ")).toBeTruthy();
  });
});

describe("formatação e ViaCEP", () => {
  it("formata o CPF enquanto o usuário digita", async () => {
    await abrir();
    await proximo(1);

    const cpf = screen.getByPlaceholderText("000.000.000-00");
    fireEvent.change(cpf, { target: { value: "12345678900" } });
    expect((cpf as HTMLInputElement).value).toBe("123.456.789-00");
  });

  it("CEP completo consulta o ViaCEP e preenche rua, bairro e cidade", async () => {
    await abrir();
    await proximo(2); // Endereço

    const cep = screen.getByPlaceholderText("00000-000");
    fireEvent.change(cep, { target: { value: "13000000" } });
    expect((cep as HTMLInputElement).value).toBe("13000-000");
    fireEvent.blur(cep);

    await waitFor(() => {
      expect(screen.getByDisplayValue("Rua das Flores")).toBeTruthy();
    });
    expect(screen.getByDisplayValue("Centro")).toBeTruthy();
    expect(screen.getByDisplayValue("Campinas")).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("viacep.com.br/ws/13000000"))
    ).toBe(true);
  });

  it("CEP incompleto NÃO consulta o ViaCEP", async () => {
    await abrir();
    await proximo(2);

    const cep = screen.getByPlaceholderText("00000-000");
    fireEvent.change(cep, { target: { value: "13000" } });
    fireEvent.blur(cep);

    await waitFor(() => expect((cep as HTMLInputElement).value).toBe("13000"));
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("viacep.com.br"))
    ).toBe(false);
    // endereço pré-preenchido do cadastro permanece
    expect(screen.getByDisplayValue("Rua Original")).toBeTruthy();
  });
});

describe("selects (Radix)", () => {
  it("abre o Select de classe e grava a escolha no formulário", async () => {
    await abrir();
    await proximo(3); // Consumo

    // a classe já vem pré-preenchida do cadastro (Residencial)
    const gatilho = screen.getByText("Residencial").closest("button") as HTMLButtonElement;
    fireEvent.click(gatilho);

    const opcao = await screen.findByRole("option", { name: /^Comercial$/ });
    fireEvent.click(opcao);

    expect(screen.getByText("Comercial")).toBeTruthy();
  });
});

describe("histórico de consumo", () => {
  it("o switch de geração própria revela os 12 campos de geração", async () => {
    await abrir();
    await proximo(5); // Histórico

    expect(screen.queryByText("Geração Própria (kWh)")).toBeNull();
    const sw = screen.getByRole("switch");
    expect(sw.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(sw);

    expect(screen.getByText("Geração Própria (kWh)")).toBeTruthy();
    expect(sw.getAttribute("aria-checked")).toBe("true");
    // 12 campos de consumo + 12 de geração
    expect(screen.getAllByPlaceholderText("0")).toHaveLength(24);
  });

  it("a soma do consumo aparece na Revisão", async () => {
    await abrir();
    await proximo(5);

    const campos = screen.getAllByPlaceholderText("0");
    fireEvent.change(campos[0], { target: { value: "100" } }); // jan
    fireEvent.change(campos[1], { target: { value: "50" } }); // fev

    await proximo(2); // Revisão

    expect(screen.getByText("150 kWh")).toBeTruthy();
    expect(screen.getByText("Não")).toBeTruthy(); // geração própria desligada
  });
});

describe("envio da proposta", () => {
  it("monta o payload da fila, atualiza o cliente e mostra a tela de sucesso", async () => {
    await abrir();

    // passo 1: tipo de imóvel
    fireEvent.click(screen.getByRole("button", { name: /Casa \/ Apartamento/ }));
    await proximo(1);

    // passo 2: contratante
    fireEvent.change(screen.getByPlaceholderText("000.000.000-00"), {
      target: { value: "12345678900" },
    });
    fireEvent.change(screen.getByPlaceholderText("Nome completo do contratante"), {
      target: { value: "João da Silva" },
    });
    fireEvent.change(screen.getByPlaceholderText("email@exemplo.com"), {
      target: { value: "joao@teste.com" },
    });
    await proximo(1);

    // passo 3: endereço + ViaCEP
    const cep = screen.getByPlaceholderText("00000-000");
    fireEvent.change(cep, { target: { value: "13000000" } });
    fireEvent.blur(cep);
    await waitFor(() => expect(screen.getByDisplayValue("Rua das Flores")).toBeTruthy());
    await proximo(1);

    // passo 4: consumo (classe já vem do cadastro)
    await proximo(1);
    // passo 5: fatura
    fireEvent.change(screen.getByPlaceholderText("Número da UC"), {
      target: { value: "123456" },
    });
    anexarFatura();
    await proximo(1);

    // passo 6: histórico
    const consumo = screen.getAllByPlaceholderText("0");
    fireEvent.change(consumo[0], { target: { value: "100" } });
    fireEvent.change(consumo[1], { target: { value: "50" } });
    await proximo(1);

    // passo 7: observações
    fireEvent.change(
      screen.getByPlaceholderText(
        "Notas sobre a proposta, restrições, observações adicionais..."
      ),
      { target: { value: "Sem restrições" } }
    );
    await proximo(1); // Observações -> Revisão
    expect(await screen.findByText("Resumo da Proposta AXS")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));
    expect(await screen.findByText("Proposta na fila!")).toBeTruthy();

    // ── payload enviado para /api/axs/fila
    const body = chamadaFila();
    expect(body.cliente_id).toBe("c1");
    expect(body.dados_proposta.fatura_caminho).toBe("c1/123-fatura.pdf");
    // leitura confere com o formulário editado → conferência limpa
    expect(body.dados_proposta.conferencia).toEqual({
      leitura_ok: true,
      divergencias: [],
      confirmado: false,
    });
    expect(body.dados_proposta.tipo_imovel).toBe("casa");
    expect(body.dados_proposta.cpf_cnpj).toBe("12345678900");
    expect(body.dados_proposta.nome).toBe("João da Silva");
    expect(body.dados_proposta.email).toBe("joao@teste.com");
    expect(body.dados_proposta.cep).toBe("13000000");
    expect(body.dados_proposta.logradouro).toBe("Rua das Flores");
    expect(body.dados_proposta.cidade).toBe("Campinas");
    expect(body.dados_proposta.estado).toBe("SP");
    expect(body.dados_proposta.uc_instalacao).toBe("123456");
    expect(body.dados_proposta.consumo_meses.jan).toBe("100");
    expect(body.dados_proposta.consumo_meses.fev).toBe("50");
    expect(body.dados_proposta.observacoes).toBe("Sem restrições");
    expect(body.dados_proposta.geracao_propria).toBe(false);

    // ── ficha atualizada (só colunas seguras — NUNCA cpf_cnpj)
    const linha = cenario.tabelas.clientes[0];
    expect(linha.nome_completo).toBe("João da Silva");
    expect(linha.email).toBe("joao@teste.com");
    expect(linha.cidade).toBe("Campinas");
    expect(linha.estado).toBe("SP");
    expect(linha.cnpj_cpf).toBe("123.456.789-00"); // intocado
    expect(Object.keys(linha)).not.toContain("cpf_cnpj");

    // ── navegação da tela de sucesso
    fireEvent.click(screen.getByRole("button", { name: /Ver Fila AXS/ }));
    expect(estado.push).toContain("/fila-axs");
    fireEvent.click(screen.getByRole("button", { name: /^Ver AXS$/ }));
    expect(estado.push).toContain("/clientes/c1/axs");
    fireEvent.click(screen.getByRole("button", { name: /Voltar ao Cliente/ }));
    expect(estado.push).toContain("/clientes/c1");
  });

  it("durante o envio o botão fica 'Enviando para AXS...' desativado (Anterior também)", async () => {
    await abrir();
    await irAteRevisao();

    let liberar!: () => void;
    estado.filaPendente = new Promise<void>((r) => {
      liberar = r;
    });

    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));

    const enviando = (await screen.findByRole("button", {
      name: /Enviando para AXS/,
    })) as HTMLButtonElement;
    expect(enviando.disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: /Anterior/ }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(screen.queryByRole("button", { name: /Próximo/ })).toBeNull();

    liberar();
    expect(await screen.findByText("Proposta na fila!")).toBeTruthy();
  });

  it("erro da API com a lista `erros` vira uma mensagem única na tela", async () => {
    estado.fila = {
      ok: false,
      status: 400,
      json: {
        error: "Proposta incompleta",
        erros: ["Nome / razão social é obrigatório", "CPF precisa ter 11 dígitos"],
      },
    };
    await abrir();
    await irAteRevisao();

    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));

    expect(await screen.findByText("Erro ao Enviar")).toBeTruthy();
    expect(
      screen.getByText("Nome / razão social é obrigatório — CPF precisa ter 11 dígitos")
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ver Fila AXS/ })).toBeNull();
    // só a saída de volta
    expect(screen.getByRole("button", { name: /Voltar ao Cliente/ })).toBeTruthy();
  });

  it("erro da API sem `erros` usa o `error` do corpo", async () => {
    estado.fila = { ok: false, status: 404, json: { error: "Cliente não encontrado" } };
    await abrir();
    await irAteRevisao();

    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));

    expect(await screen.findByText("Erro ao Enviar")).toBeTruthy();
    expect(screen.getByText("Cliente não encontrado")).toBeTruthy();
  });

  it("queda de rede mostra 'Erro ao Enviar' com a mensagem da exceção", async () => {
    estado.filaLancar = new Error("Falha de rede");
    await abrir();
    await irAteRevisao();

    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));

    expect(await screen.findByText("Erro ao Enviar")).toBeTruthy();
    expect(screen.getByText("Falha de rede")).toBeTruthy();
  });

  it("falha ao salvar a ficha NÃO impede o envio para a fila", async () => {
    cenario.estado.erroSimulado = {
      tabela: "clientes",
      operacao: "update",
      error: { message: "coluna inexistente" },
    };
    await abrir();
    await irAteRevisao();

    fireEvent.click(screen.getByRole("button", { name: /Enviar para AXS/ }));

    expect(await screen.findByText("Proposta na fila!")).toBeTruthy();
    expect(chamadaFila().cliente_id).toBe("c1");
  });
});
