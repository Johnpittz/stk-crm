// @vitest-environment jsdom
/**
 * PainelAtendimento — o painel ACOPLADO do atendimento ao lado da
 * ficha (Atendimento automático, Fase 2 + ajuste de formato de
 * 13/12): a tela se DIVIDE (ficha à esquerda, painel à direita), sem
 * fundo escuro, sem sobreposição e sem trava de rolagem. A conversa é
 * mockada: aqui o foco é o PAINEL — conversa + coluna de contexto
 * (linhas, funil, propostas, disparos recebidos derivados das
 * mensagens), as formas de fechar (X e Esc) e o comportamento
 * responsivo (tela cheia em tela estreita, sticky no desktop).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

const conversa = vi.hoisted(() => ({
  mensagens: [] as unknown[],
  campanhas: {} as Record<string, string>,
}));

vi.mock("./conversa-atendimento", async () => {
  const React = await import("react");
  return {
    ConversaAtendimento: (props: {
      atendimentoId: string;
      onMensagensCarregadas?: (
        mensagens: unknown[],
        campanhas: Record<string, string>
      ) => void;
    }) => {
      React.useEffect(() => {
        props.onMensagensCarregadas?.(conversa.mensagens, conversa.campanhas);
        // uma vez na montagem, como a conversa real (que só avisa ao carregar)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div>conversa-do-fio-{props.atendimentoId}</div>;
    },
  };
});

import { PainelAtendimento } from "./painel-atendimento";

const MENSAGENS = [
  {
    id: "m1", remetente: "vendedor", conteudo: "Olá Maria, 30% de desconto",
    created_at: "2026-12-10T13:00:00.000Z", origem: "disparo", campaign_id: "camp-1",
  },
  {
    id: "m2", remetente: "vendedor", conteudo: "[image]",
    created_at: "2026-12-10T13:01:00.000Z", origem: "disparo", campaign_id: "camp-1",
  },
  {
    id: "m3", remetente: "cliente", conteudo: "Quero saber mais",
    created_at: "2026-12-10T14:00:00.000Z", origem: "webhook", campaign_id: null,
  },
];

function renderPainel(extra: Partial<ComponentProps<typeof PainelAtendimento>> = {}) {
  const onFechar = vi.fn();
  const utils = render(
    <PainelAtendimento
      atendimentoId="at-1"
      instancia="STK-1"
      telefone="5562999990000"
      nomeCliente="Maria Silva"
      status="aberto"
      linhas={["GD", "Usina Própria"]}
      etapaFunil="proposta_feita"
      propostas={[
        { id: "o1", titulo: "GD Maria", etapa: "proposta_feita", valor: 1200, data: "2026-12-09T10:00:00Z" },
      ]}
      axsPropostas={[
        { id: "ax1", status: "criada", mensalidade: 767.88, data: "2026-12-09T11:00:00Z" },
      ]}
      onFechar={onFechar}
      {...extra}
    />
  );
  return { onFechar, ...utils };
}

afterEach(() => cleanup());

describe("PainelAtendimento (Fase 2)", () => {
  it("abre com a conversa no centro e o contexto à direita", async () => {
    conversa.mensagens = MENSAGENS;
    conversa.campanhas = { "camp-1": "GD – 30%" };
    renderPainel();

    expect(screen.getByTestId("painel-atendimento")).toBeTruthy();
    expect(screen.getByText("conversa-do-fio-at-1")).toBeTruthy();
    expect(screen.getByText("Maria Silva")).toBeTruthy();
    expect(screen.getByText("5562999990000")).toBeTruthy();

    // contexto: linhas, etapa do funil e propostas
    expect(screen.getByText("GD")).toBeTruthy();
    expect(screen.getByText("Usina Própria")).toBeTruthy();
    expect(screen.getAllByText("proposta_feita").length).toBeGreaterThan(0);
    expect(screen.getByText("GD Maria")).toBeTruthy();
    expect(screen.getByText("Proposta GD (AXS)")).toBeTruthy();
    expect(screen.getByText(/767,88/)).toBeTruthy();

    // disparos recebidos: derivados das mensagens do fio (2 passos da camp-1)
    expect(await screen.findByText(/GD – 30%/)).toBeTruthy();
    expect(screen.getByText(/2 mensagens/)).toBeTruthy();
  });

  it("fecha pelo botão X", () => {
    conversa.mensagens = [];
    const { onFechar } = renderPainel();
    fireEvent.click(screen.getByRole("button", { name: /Fechar painel/i }));
    expect(onFechar).toHaveBeenCalledTimes(1);
  });

  it("é ACOPLADO: sem fundo escuro, sem modal e sem travar a rolagem do corpo", () => {
    conversa.mensagens = [];
    renderPainel();
    const painel = screen.getByTestId("painel-atendimento");

    // nada de camada escura clicável sobre a ficha (a antiga gaveta)
    expect(screen.queryByTestId("painel-fundo")).toBeNull();
    // não é modal: a ficha ao lado segue utilizável
    expect(painel.getAttribute("aria-modal")).toBeNull();
    // a rolagem da página NÃO é travada
    expect(document.body.style.overflow).toBe("");
    // no desktop ele faz parte do layout (sticky), não uma camada fixed
    expect(painel.className).toContain("lg:sticky");
    expect(painel.className).toContain("lg:w-[clamp(540px,60%,1060px)]");
  });

  it("em tela estreita ocupa a tela toda (fixed); no desktop divide a tela", () => {
    conversa.mensagens = [];
    renderPainel();
    const painel = screen.getByTestId("painel-atendimento");

    // base (mobile): tela cheia por cima de tudo, como uma tela própria
    expect(painel.className).toContain("fixed");
    expect(painel.className).toContain("inset-0");
    // a partir de lg: sai do fixed e entra no fluxo, ao lado da ficha
    expect(painel.className).toContain("lg:inset-auto");
    expect(painel.className).toContain("lg:h-[calc(100dvh-7.5rem)]");
  });

  it("fecha com Esc", () => {
    conversa.mensagens = [];
    const { onFechar } = renderPainel();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onFechar).toHaveBeenCalledTimes(1);
  });

  it("contexto vazio não quebra: mostra os estados vazios", async () => {
    conversa.mensagens = [
      { id: "m1", remetente: "cliente", conteudo: "Oi", created_at: "2026-12-10T10:00:00Z", origem: "webhook", campaign_id: null },
    ];
    conversa.campanhas = {};
    renderPainel({
      linhas: [],
      etapaFunil: null,
      propostas: [],
      axsPropostas: [],
    });

    expect(screen.getByText(/Nenhum contexto registrado/i)).toBeTruthy();
    expect(await screen.findByText(/Nenhum disparo registrado neste fio/i)).toBeTruthy();
    // a conversa segue de pé
    expect(screen.getByText("conversa-do-fio-at-1")).toBeTruthy();
  });
});
