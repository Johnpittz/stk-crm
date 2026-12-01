// @vitest-environment jsdom
/**
 * Modal NOVA VENDA — bateria de testes do componente (29/11/2026).
 *
 * Contexto: o modal saiu de "esboço" para produção e o João pediu o máximo
 * de cobertura. Cobre aqui o que a rota NÃO vê (a rota tem os 9 dela):
 *   1  renderização + busca de clientes/produtos ao abrir
 *   2  validação: sem cliente
 *   3  validação: sem produto (linha sem produto não conta)
 *   4  total = Σ(qtd × valor unitário), recalcula ao vivo
 *   5  valor unitário editável (os produtos estão com preço 0 na tabela)
 *   6  adicionar e remover item (não deixa remover o último)
 *   7  payload do POST bate com o combinado (cliente, data, itens)
 *   8  erro da API aparece no modal e ele NÃO fecha
 *   9  sucesso fecha o modal e chama onSuccess
 *  10  status/forma/prazo enviados como estão no formulário
 */
import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  within,
} from "@testing-library/react";

// ─── mocks ────────────────────────────────────────────────────────────────
const mockSupabase = {
  auth: {
    getSession: vi.fn(async () => ({
      data: { session: { access_token: "tok-teste" } },
    })),
  },
  from: vi.fn(),
};
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mockSupabase }));

import { ModalNovaVenda } from "./modal-nova-venda";

// jsdom não tem scrollIntoView (radix Select precisa) nem pointer capture
if (typeof Element !== "undefined") {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
  }
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {};
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => {};
  }
}

const CLIENTES = [
  { id: "cli-1", nome_razao_social: "Padaria São João" },
  { id: "cli-2", nome_razao_social: "Supermercado Central" },
];
const PRODUTOS = [
  { id: "p-gd", nome: "GD", preco: 0 },
  { id: "p-reciee", nome: "RECIEE", preco: 0 },
];

/** builder fake do supabase: cadeia select().order() devolve os dados */
function tabelaFake(linhas: any[]) {
  const b: any = {
    select: () => b,
    order: () => b,
    eq: () => b,
    then: (res: any) => Promise.resolve(res({ data: linhas, error: null })),
  };
  return b;
}

const fetchMock = vi.fn();

function abrir() {
  return render(<ModalNovaVenda onSuccess={onSuccess} />);
}

/** prop recebida pelo componente — os asserts usam o mock em si */
const onSuccessMock = vi.fn();
let onSuccess: () => void = () => {};

beforeEach(() => {
  onSuccessMock.mockReset();
  onSuccess = onSuccessMock;
  mockSupabase.from.mockReset();
  mockSupabase.from.mockImplementation((tabela: string) =>
    tabelaFake(tabela === "clientes" ? CLIENTES : PRODUTOS),
  );
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, venda: { id: "v-1" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Abre o modal e espera os selects popularem. */
async function comModalAberto() {
  const utils = abrir();
  fireEvent.click(screen.getByRole("button", { name: /Nova Venda/i }));
  await waitFor(() => expect(mockSupabase.from).toHaveBeenCalled());
  await waitFor(() =>
    expect(screen.getByLabelText(/cliente/i)).toBeTruthy(),
  );
  // espera o fetch de clientes/produtos resolver
  await new Promise((r) => setTimeout(r, 30));
  return utils;
}

/** Texto do bloco "Valor Total" da venda (evita confundir com o do item). */
function totalDaVenda(): string {
  const rotulo = screen.getByText(/na venda/);
  const bloco = rotulo.closest("div.rounded-lg") as HTMLElement;
  const valor = within(bloco).getByText(/R\$/);
  // Intl.NumberFormat em pt-BR usa U+00A0 entre "R$" e o número
  return (valor.textContent || "").replace(/\u00A0/g, " ");
}

/** Escolhe a primeira opção de um select Radix no jsdom. */
function escolherOpcao(gatilho: HTMLElement, nome: string) {
  fireEvent.pointerDown(gatilho, { button: 0 });
  fireEvent.pointerUp(gatilho, { button: 0 });
  fireEvent.click(gatilho);
  const opcao = screen.getByRole("option", { name: new RegExp(nome, "i") });
  fireEvent.click(opcao);
}

describe("ModalNovaVenda — renderização e carga", () => {
  it("1 — renderiza o gatilho e busca clientes e produtos ao abrir", async () => {
    await comModalAberto();

    expect(mockSupabase.from).toHaveBeenCalledWith("clientes");
    expect(mockSupabase.from).toHaveBeenCalledWith("produtos");
    // título do modal (há também o botão do gatilho com o mesmo texto)
    expect(screen.getAllByText("Nova Venda").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      screen.getByText(/Cadastre uma nova venda/i),
    ).toBeTruthy();
    // seções de dados visíveis (layout com divisor)
    expect(screen.getByText(/Dados da venda/i)).toBeTruthy();
    expect(screen.getByText(/Produtos \*/i)).toBeTruthy();
    // botões de rodapé
    expect(screen.getByRole("button", { name: /^Cancelar$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Criar Venda/ })).toBeTruthy();
  });

  it("1b — o total começa zerado e mostra a contagem de itens", async () => {
    await comModalAberto();
    // linha inicial ainda sem produto → 0 itens válidos e total zerado
    expect(totalDaVenda()).toBe("R$ 0,00");
    expect(screen.getByText("0 itens na venda")).toBeTruthy();
  });
});

describe("ModalNovaVenda — validações (não envia nada)", () => {
  it("2 — sem cliente mostra 'Selecione um cliente' e não chama a API", async () => {
    await comModalAberto();

    // escolhe produto (para isolar a validação do cliente)
    escolherOpcao(
      screen.getAllByRole("combobox")[2] as HTMLElement,
      "GD",
    );
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "1500" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));

    await waitFor(() =>
      expect(screen.getByText("Selecione um cliente")).toBeTruthy(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("3 — sem produto mostra 'Adicione pelo menos um produto'", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Padaria");
    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));

    await waitFor(() =>
      expect(screen.getByText("Adicione pelo menos um produto")).toBeTruthy(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("3b — linha sem produto NÃO vai para o banco (só a válida)", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Padaria");
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "1000" },
    });

    // segunda linha SEM produto, mas com valor preenchido: não deve ir ao POST
    fireEvent.click(screen.getByRole("button", { name: /Adicionar item/ }));
    const campos = screen.getAllByLabelText("Valor unitário");
    fireEvent.change(campos[campos.length - 1], { target: { value: "999" } });
    expect(totalDaVenda()).toBe("R$ 1.000,00"); // linha órfã não soma

    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.itens).toHaveLength(1);
    expect(body.itens[0].produto_id).toBe("p-gd");
    expect(body.valor_total).toBe(1000);
  });
});

describe("ModalNovaVenda — cálculo de valores", () => {
  it("4 — total = quantidade × valor unitário e recalcula ao vivo", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    const qtd = screen.getByLabelText("Quantidade");
    const valor = screen.getByLabelText("Valor unitário");

    fireEvent.change(valor, { target: { value: "1500" } });
    expect(totalDaVenda()).toBe("R$ 1.500,00");

    fireEvent.change(qtd, { target: { value: "3" } });
    expect(totalDaVenda()).toBe("R$ 4.500,00");

    fireEvent.change(valor, { target: { value: "200" } });
    expect(totalDaVenda()).toBe("R$ 600,00");
    // contagem de itens continua 1
    expect(screen.getByText(/1 item na venda/)).toBeTruthy();
  });

  it("5 — produto com preço 0 deixa o valor zerado e editável", async () => {
    await comModalAberto();
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "RECIEE");

    const valor = screen.getByLabelText("Valor unitário") as HTMLInputElement;
    expect(valor.value).toBe("0"); // produtos da tabela estão sem preço
    expect(totalDaVenda()).toBe("R$ 0,00");

    fireEvent.change(valor, { target: { value: "3200" } });
    expect((screen.getByLabelText("Valor unitário") as HTMLInputElement).value)
      .toBe("3200");
    expect(totalDaVenda()).toBe("R$ 3.200,00");
  });

  it("6 — soma os dois itens e a contagem muda para 2 itens", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "1000" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Adicionar item/ }));
    // segunda linha: escolhe o outro produto no último combobox
    const combos = screen.getAllByRole("combobox");
    escolherOpcao(combos[combos.length - 1] as HTMLElement, "RECIEE");
    const valores = screen.getAllByLabelText("Valor unitário");
    fireEvent.change(valores[valores.length - 1], {
      target: { value: "500" },
    });

    expect(screen.getByText(/2 itens na venda/)).toBeTruthy();
    expect(totalDaVenda()).toBe("R$ 1.500,00");
  });

  it("6b — remover a linha funciona, mas não deixa ficar sem linha", async () => {
    await comModalAberto();

    // com 1 linha não existe botão de remover
    expect(screen.queryByLabelText(/Remover item/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Adicionar item/ }));
    expect(screen.getAllByLabelText("Valor unitário")).toHaveLength(2);
    expect(screen.getByLabelText("Remover item 2")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Remover item 2"));
    expect(screen.getAllByLabelText("Valor unitário")).toHaveLength(1);
    expect(screen.queryByLabelText(/Remover item/)).toBeNull();
  });
});

describe("ModalNovaVenda — envio", () => {
  it("7 — o POST leva cliente, data, valor e os itens válidos", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Padaria");
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Quantidade"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "750" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/vendas");
    expect(opts.method).toBe("POST");
    expect(opts.headers.Authorization).toContain("tok-teste");

    const body = JSON.parse(opts.body);
    expect(body.cliente_id).toBe("cli-1");
    expect(body.data_venda).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.valor_total).toBe(1500);
    expect(body.valor_final).toBe(1500); // sem desconto/frete no modal
    expect(body.status).toBe("confirmada");
    expect(body.itens).toEqual([
      { produto_id: "p-gd", quantidade: 2, valor_unitario: 750, valor_total: 1500 },
    ]);
  });

  it("10 — status, forma de pagamento e prazo são repassados", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Central");
    escolherOpcao(screen.getAllByRole("combobox")[1] as HTMLElement, "Faturada");
    fireEvent.change(screen.getByLabelText(/forma de pagamento/i), {
      target: { value: "PIX" },
    });
    fireEvent.change(screen.getByLabelText(/prazo/i), {
      target: { value: "45" },
    });
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "1000" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.cliente_id).toBe("cli-2");
    expect(body.status).toBe("faturada");
    expect(body.forma_pagamento).toBe("PIX");
    expect(body.prazo_pagamento).toBe(45);
  });

  it("8 — erro da API fica no modal, sem fechar nem chamar onSuccess", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'column "valor_final" does not exist' }),
    });
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Padaria");
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));

    await waitFor(() =>
      expect(
        screen.getByText(/column "valor_final" does not exist/),
      ).toBeTruthy(),
    );
    // modal continua aberto e nada de sucesso
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText(/column "valor_final" does not exist/)).toBeTruthy();
    expect(onSuccessMock).not.toHaveBeenCalled();
  });

  it("8b — rede fora: mensagem de erro genérica, modal aberto", async () => {
    fetchMock.mockRejectedValue(new Error("Failed to fetch"));
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Padaria");
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));

    await waitFor(() =>
      expect(screen.getByText("Failed to fetch")).toBeTruthy(),
    );
    expect(onSuccessMock).not.toHaveBeenCalled();
  });

  it("9 — sucesso fecha o modal e chama onSuccess", async () => {
    await comModalAberto();

    escolherOpcao(screen.getAllByRole("combobox")[0] as HTMLElement, "Padaria");
    escolherOpcao(screen.getAllByRole("combobox")[2] as HTMLElement, "GD");
    fireEvent.change(screen.getByLabelText("Valor unitário"), {
      target: { value: "880" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));

    await waitFor(() => expect(onSuccessMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByLabelText(/cliente/i)).toBeNull(),
    );
  });

  it("9b — Cancelar fecha sem chamar a API", async () => {
    await comModalAberto();
    fireEvent.click(screen.getByRole("button", { name: /^Cancelar$/ }));
    await waitFor(() =>
      expect(screen.queryByLabelText(/cliente/i)).toBeNull(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onSuccessMock).not.toHaveBeenCalled();
  });
});

/**
 * ─── Converter OPORTUNIDADE em VENDA (atalho do Atendimento) ──────────────
 * O João apontou que só dava para lançar venda pelo menu Vendas; a opção A
 * aprovada foi um botão "Converter em Venda" no modal da oportunidade, que
 * já vem com cliente/produto/valor da oportunidade. Aqui se testa o modo
 * controlado do ModalNovaVenda que esse atalho usa.
 */
describe("ModalNovaVenda — modo controlado (atalho do Atendimento)", () => {
  const PREVIA = {
    cliente_id: "cli-1",
    produto_id: "p-gd",
    valor_unitario: 4500,
  };

  it("11 — semGatilho: não renderiza o botão 'Nova Venda' e abre sozinho", async () => {
    render(
      <ModalNovaVenda
        aberto
        semGatilho
        titulo="Converter em Venda"
        onFechar={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Nova Venda/ })).toBeNull();
    // o portal do Radix monta num tick seguinte
    await waitFor(() => expect(screen.getByLabelText(/cliente/i)).toBeTruthy());
    // título contextual (o Atendimento não chama de "Nova Venda")
    expect(screen.getByRole("dialog").textContent).toContain("Converter em Venda");
  });

  it("12 — a prévia já chega com cliente, produto e valor (total bate)", async () => {
    render(<ModalNovaVenda aberto semGatilho onFechar={vi.fn()} previa={PREVIA} />);
    await waitFor(() => expect(mockSupabase.from).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText(/cliente/i)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 60));

    // total = valor da oportunidade (produto já na linha, qtd 1)
    expect(totalDaVenda()).toBe("R$ 4.500,00");
    // e o payload leva exatamente o que a oportunidade tinha
    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const corpo = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(corpo.cliente_id).toBe("cli-1");
    expect(corpo.itens).toHaveLength(1);
    expect(corpo.itens[0].produto_id).toBe("p-gd");
    expect(corpo.itens[0].valor_unitario).toBe(4500);
    expect(corpo.valor_total).toBe(4500);
  });

  it("13 — a prévia é aplicada UMA vez: re-render não zera o que o usuário digitou", async () => {
    function App() {
      // forçamos re-renders com NOVA referência de previa (caso real: o pai
      // do Atendimento re-renderiza a cada tecla/estado)
      const [n, setN] = useState(0);
      return (
        <div>
          <button onClick={() => setN((v) => v + 1)}>rerender {n}</button>
          <ModalNovaVenda
            aberto
            semGatilho
            onFechar={vi.fn()}
            previa={{ ...PREVIA }}
          />
        </div>
      );
    }
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText(/cliente/i)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 60));

    // usuário muda o valor depois da prévia
    const valor = screen.getByLabelText("Valor unitário");
    fireEvent.change(valor, { target: { value: "7000" } });
    await new Promise((r) => setTimeout(r, 20));
    expect(totalDaVenda()).toBe("R$ 7.000,00");

    // re-render do pai (nova referência de previa) não pode voltar a 4.500.
    // hidden: true porque o Radix marca o resto da página como aria-hidden.
    fireEvent.click(
      screen.getByRole("button", { name: /rerender/, hidden: true }),
    );
    await new Promise((r) => setTimeout(r, 40));
    expect(totalDaVenda()).toBe("R$ 7.000,00");
  });

  it("14 — sucesso fecha pelo pai (onFechar) e avisa onSuccess", async () => {
    const onFechar = vi.fn();
    render(
      <ModalNovaVenda aberto semGatilho onFechar={onFechar} onSuccess={onSuccess} previa={PREVIA} />,
    );
    await waitFor(() => expect(screen.getByLabelText(/cliente/i)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 60));

    fireEvent.click(screen.getByRole("button", { name: /Criar Venda/ }));
    await waitFor(() => expect(onSuccessMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onFechar).toHaveBeenCalledTimes(1));
  });

  it("15 — Cancelar no modo controlado também fecha pelo pai", async () => {
    const onFechar = vi.fn();
    render(<ModalNovaVenda aberto semGatilho onFechar={onFechar} />);
    await waitFor(() => expect(screen.getByLabelText(/cliente/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /^Cancelar$/ }));
    expect(onFechar).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
