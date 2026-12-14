// @vitest-environment jsdom
/**
 * GFAT (13/12/2026) — aba Gestão de Fatura virou o painel GFAT.
 * Cobre: análise gravada aparece com os cartões Retroativo × Projetado;
 * faturas base legadas seguem listadas (somente leitura); criar análise
 * salva com formato "gfat" e o custo atual médio vem sugerido da média
 * das faturas base; validação de título em pt-BR; e o "Ler fatura
 * (GFAT)" — leitura PRÓPRIA do GFAT, que abre o formulário
 * pré-preenchido sem salvar nada sozinha.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste" } },
      }),
    },
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

import { GfatTab } from "./gfat-tab";
import type { LinhaRegistro } from "@/lib/clientes/linhas";

const ANALISE: LinhaRegistro = {
  id: "g1",
  linha: "gestao_fatura",
  dados: {
    formato: "gfat",
    titulo: "GFAT 2026 — Fazenda Boa Vista",
    segmento: "rural",
    distribuidora: "Equatorial GO",
    uc: "123456",
    competencias: ["2026-09", "2026-10"],
    custo_atual_medio: 5000,
    custo_corrigido: 4500,
    ajustes: [
      {
        grupo: 3,
        descricao: "Enquadramento tarifário incorreto (CNAE divergente)",
        tipo_erro: "Enquadramento",
        valor_cobrado: 12540,
        valor_correto: 9880,
        correcao_juros: 120,
      },
    ],
    protocolo: { numero: "2026/001", status: "Protocolado" },
  },
};

const FATURA_BASE: LinhaRegistro = {
  id: "f1",
  linha: "gestao_fatura",
  dados: { competencia: "2026-10", valor: 5000, consumo_kwh: 3200, situacao: "Pendente" },
};

describe("GfatTab", () => {
  it("mostra a análise com cartões de retroativo e projetado", () => {
    render(<GfatTab registros={[ANALISE]} onSalvar={vi.fn()} onExcluir={vi.fn()} />);
    expect(screen.getByText(/GFAT 2026 — Fazenda Boa Vista/)).toBeTruthy();
    expect(screen.getByText(/Rural \/ Agronegócio/)).toBeTruthy();
    // retroativo a recuperar = diferença 2.660 + correção 120
    expect(screen.getByText(/R\$ 2\.780,00/)).toBeTruthy();
    // projetado: 500/mês e 6.000/ano
    expect(screen.getByText(/R\$ 500,00/)).toBeTruthy();
    expect(screen.getByText(/R\$ 6\.000,00/)).toBeTruthy();
  });

  it("expande os ajustes agrupados pelo grupo da base", () => {
    render(<GfatTab registros={[ANALISE]} onSalvar={vi.fn()} onExcluir={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /ajustes/i }));
    expect(screen.getByText(/3 — Tarifário e Tributário/)).toBeTruthy();
    expect(screen.getByText(/Enquadramento tarifário incorreto/)).toBeTruthy();
  });

  it("faturas base legadas aparecem somente para leitura, sem virar análise", () => {
    render(<GfatTab registros={[FATURA_BASE]} onSalvar={vi.fn()} onExcluir={vi.fn()} />);
    expect(screen.getByText(/Faturas base/)).toBeTruthy();
    expect(screen.getByText(/Out\/2026/)).toBeTruthy();
    expect(screen.getByText(/Nenhuma análise GFAT ainda/)).toBeTruthy();
    // a fatura base não ganha botões de editar/excluir nesta fase
    expect(screen.queryByRole("button", { name: /excluir/i })).toBeNull();
  });

  it("criar análise: custo atual sugerido da média das faturas base e salva formato gfat", () => {
    const onSalvar = vi.fn();
    render(<GfatTab registros={[FATURA_BASE]} onSalvar={onSalvar} onExcluir={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /nova análise/i }));
    const custoAtual = screen.getByLabelText(/Custo atual médio/i) as HTMLInputElement;
    expect(custoAtual.value).toBe("5000"); // média da fatura base
    // corrigido nasce igual ao atual (economia zero) — editável
    expect(
      (screen.getByLabelText(/Custo corrigido/i) as HTMLInputElement).value
    ).toBe("5000");
    fireEvent.change(screen.getByLabelText(/Título da análise/i), {
      target: { value: "GFAT — Fazenda" },
    });
    fireEvent.change(screen.getByLabelText(/Custo corrigido/i), {
      target: { value: "4500" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^salvar$/i }));
    expect(onSalvar).toHaveBeenCalledTimes(1);
    const [dados] = onSalvar.mock.calls[0];
    expect(dados.formato).toBe("gfat");
    expect(dados.titulo).toBe("GFAT — Fazenda");
    expect(dados.custo_atual_medio).toBe(5000);
    expect(dados.custo_corrigido).toBe(4500);
    expect(dados.segmento).toBe("comercial");
  });

  it("valida título obrigatório ao salvar análise vazia", () => {
    render(<GfatTab registros={[]} onSalvar={vi.fn()} onExcluir={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /nova análise/i }));
    fireEvent.click(screen.getByRole("button", { name: /^salvar$/i }));
    expect(screen.getByText(/Título da análise é obrigatório/i)).toBeTruthy();
  });

  it("sem clienteId, o botão Ler fatura (GFAT) não aparece", () => {
    render(<GfatTab registros={[]} onSalvar={vi.fn()} onExcluir={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /ler fatura/i })).toBeNull();
  });

  it("Ler fatura (GFAT): chama a rota própria e abre o formulário pré-preenchido, sem salvar", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        fatura: {
          distribuidora: "Equatorial GO",
          uc: "123456",
          titular: "Fazenda Boa Vista",
          competencia: "2026-10",
          classe_subclasse: "B2 — Rural",
          grupo: "B",
          valor_iluminacao_publica: 38.5,
          valor_total: 2900,
        },
        ajustes: [
          {
            grupo: 7,
            descricao: "Iluminação pública cobrada de UC que não deveria pagar IP",
            tipo_erro: "Iluminação pública indevida",
            valor_cobrado: 38.5,
            valor_correto: 0,
          },
        ],
        sinais: [
          {
            grupo: 3,
            titulo: "Bandeira tarifária — conferir a vigente no mês",
            descricao: "Conferir com a bandeira oficialmente vigente.",
          },
        ],
      }),
    });
    const onSalvar = vi.fn();
    render(
      <GfatTab registros={[]} onSalvar={onSalvar} onExcluir={vi.fn()} clienteId="cli-1" />
    );
    const input = screen.getByLabelText(/Arquivo da fatura/i) as HTMLInputElement;
    const arquivo = new File(["conta"], "conta.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [arquivo] } });

    // chamou a rota PRÓPRIA do GFAT, com o arquivo no form-data
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("/api/clientes/cli-1/gfat");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);

    // formulário abriu pré-preenchido: cabeçalho, ajuste quantificado e sinal
    expect(
      (screen.getByLabelText(/Título da análise/i) as HTMLInputElement).value
    ).toBe("GFAT — fatura 2026-10");
    expect((screen.getByLabelText(/Distribuidora/i) as HTMLInputElement).value).toBe(
      "Equatorial GO"
    );
    // custo corrigido pré-preenchido igual ao total lido (economia
    // zero por padrão): salvar não esbarra em campo obrigatório
    expect(
      (screen.getByLabelText(/Custo atual médio/i) as HTMLInputElement).value
    ).toBe("2900");
    expect(
      (screen.getByLabelText(/Custo corrigido/i) as HTMLInputElement).value
    ).toBe("2900");
    expect(screen.getByDisplayValue(/Iluminação pública cobrada de UC/)).toBeTruthy();
    expect(screen.getByText(/Conferências sugeridas pela leitura/)).toBeTruthy();
    expect(screen.getByText(/Bandeira tarifária — conferir/)).toBeTruthy();
    // nada foi salvo: quem salva é o usuário, no botão Salvar
    expect(onSalvar).not.toHaveBeenCalled();
  });

  it("Ler fatura (GFAT) com erro da rota mostra a mensagem e mantém o manual disponível", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Este PDF não tem texto legível." }),
    });
    render(
      <GfatTab registros={[]} onSalvar={vi.fn()} onExcluir={vi.fn()} clienteId="cli-1" />
    );
    const input = screen.getByLabelText(/Arquivo da fatura/i) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "conta.pdf", { type: "application/pdf" })] },
    });
    expect(await screen.findByText(/Este PDF não tem texto legível/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /nova análise/i })).toBeTruthy();
  });

  it("sinal da leitura vira ajuste ao clicar em Adicionar como ajuste", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        fatura: { distribuidora: "Equatorial GO", uc: "1", valor_total: 100 },
        ajustes: [],
        sinais: [
          { grupo: 5, titulo: "Período de 40 dias", descricao: "Conferir o ciclo." },
        ],
      }),
    });
    render(
      <GfatTab registros={[]} onSalvar={vi.fn()} onExcluir={vi.fn()} clienteId="cli-1" />
    );
    const input = screen.getByLabelText(/Arquivo da fatura/i) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "conta.pdf", { type: "application/pdf" })] },
    });
    const botao = await screen.findByRole("button", { name: /adicionar como ajuste/i });
    fireEvent.click(botao);
    // o sinal saiu da lista de conferências e virou um ajuste editável
    expect(screen.queryByText(/Conferências sugeridas pela leitura/)).toBeNull();
    expect(screen.getByDisplayValue(/Período de 40 dias/)).toBeTruthy();
  });
});
