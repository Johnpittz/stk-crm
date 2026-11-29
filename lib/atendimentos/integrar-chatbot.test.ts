/**
 * lib/atendimentos/integrar-chatbot.ts — decisão ÚNICA de ativação do
 * chatbot (M2), compartilhada pelos webhooks WAHA/Evolution.
 *
 * Cobre as 4 regras do contrato + fallback de instância:
 *  - sessão ativa (só com verificarSessaoAtiva) → processa → "chatbot"
 *  - sessão concluída/encaminhada → "already_completed" (nunca reativa)
 *  - sessão cancelada nas últimas 24h → "blocked_cancelled"
 *  - fluxo ativo + gatilho (todos | disparo) → "chatbot_started" /
 *    "chatbot_fora_horario"; fora do gatilho ou sem fluxo → null
 */
import { vi, describe, it, expect, beforeEach } from "vitest";

const { processarMock } = vi.hoisted(() => ({
  processarMock: vi.fn(),
}));

vi.mock("../chatbot/engine", () => ({
  processarMensagemChatbot: (...args: any[]) => processarMock(...(args as [])),
}));

import { cenario } from "@/lib/testes/supabase-fake";
import { integrarChatbot } from "./integrar-chatbot";

const TELEFONE = "5562999990000";
const FLUXO_ID = "flow-1";

function supabaseFake() {
  return { from: (t: string) => cenario.builder(t) };
}

function base(params: any = {}) {
  return {
    supabase: supabaseFake(),
    telefone: TELEFONE,
    mensagem: "oi, quero falar com vocês",
    instancia: "STK-1",
    nomeCliente: "João",
    verificarSessaoAtiva: true,
    ...params,
  };
}

function seedFluxo(extra: any = {}) {
  cenario.tabelas.chatbot_flows = [
    {
      id: FLUXO_ID,
      nome: "Geral",
      ativo: true,
      gatilho: "todos",
      instancia: "STK-3",
      created_at: "2026-01-01T00:00:00.000Z",
      ...extra,
    },
  ];
}

function seedSessao(extra: any = {}) {
  cenario.tabelas.chatbot_sessions = [
    {
      id: "sess-1",
      telefone: TELEFONE,
      flow_id: FLUXO_ID,
      status: "ativa",
      updated_at: new Date().toISOString(),
      ...extra,
    },
  ];
}

beforeEach(() => {
  cenario.limpar();
  processarMock.mockReset();
  processarMock.mockResolvedValue({ action: "bot_responde", mensagem: "tudo bem?" });
});

describe("integrarChatbot", () => {
  it("sessão ativa + verificarSessaoAtiva → processa e responde 'chatbot'", async () => {
    seedSessao();
    seedFluxo();

    const action = await integrarChatbot(base());

    expect(action).toBe("chatbot");
    expect(processarMock).toHaveBeenCalledTimes(1);
    expect(processarMock).toHaveBeenCalledWith(TELEFONE, "oi, quero falar com vocês", "STK-1", "João");
  });

  it("sem verificarSessaoAtiva NÃO consulta a sessão ativa (segue para as outras regras)", async () => {
    seedSessao({ status: "ativa" }); // só ativa: não pode virar already_completed
    seedFluxo();

    const action = await integrarChatbot(base({ verificarSessaoAtiva: false }));

    expect(action).toBe("chatbot_started");
    expect(processarMock).toHaveBeenCalledTimes(1);
  });

  it("sessão CONCLUÍDA → 'already_completed', sem reativar", async () => {
    seedSessao({ status: "concluida" });
    seedFluxo();

    const action = await integrarChatbot(base());

    expect(action).toBe("already_completed");
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("sessão ENCAMINHADA → 'already_completed'", async () => {
    seedSessao({ status: "encaminhada" });
    seedFluxo();

    expect(await integrarChatbot(base())).toBe("already_completed");
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("sessão CANCELADA há 2h → 'blocked_cancelled' (não reativa)", async () => {
    seedSessao({ status: "cancelada", updated_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() });
    seedFluxo();

    const action = await integrarChatbot(base());

    expect(action).toBe("blocked_cancelled");
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("sessão cancelada há 3 DIAS → passa do bloqueio e ativa normalmente", async () => {
    seedSessao({ status: "cancelada", updated_at: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString() });
    seedFluxo();

    const action = await integrarChatbot(base());

    expect(action).toBe("chatbot_started");
    expect(processarMock).toHaveBeenCalledTimes(1);
  });

  it("sem fluxo ativo → null (não chama o engine)", async () => {
    cenario.tabelas.chatbot_flows = [];

    expect(await integrarChatbot(base())).toBeNull();
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("fluxo inativo não conta como fluxo ativo → null", async () => {
    seedFluxo({ ativo: false });

    expect(await integrarChatbot(base())).toBeNull();
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("gatilho 'todos' → ativa para qualquer número", async () => {
    seedFluxo({ gatilho: "todos" });

    expect(await integrarChatbot(base())).toBe("chatbot_started");
    expect(processarMock).toHaveBeenCalledTimes(1);
  });

  it("gatilho 'disparo' com o número NA tabela → ativa", async () => {
    seedFluxo({ gatilho: "disparo" });
    cenario.tabelas.chatbot_gatilho_numeros = [
      { id: "g1", flow_id: FLUXO_ID, telefone: TELEFONE },
      { id: "g2", flow_id: FLUXO_ID, telefone: "5562888887777" },
    ];

    expect(await integrarChatbot(base())).toBe("chatbot_started");
    expect(processarMock).toHaveBeenCalledTimes(1);
  });

  it("gatilho 'disparo' com o número FORA da tabela → null, sem engine", async () => {
    seedFluxo({ gatilho: "disparo" });
    cenario.tabelas.chatbot_gatilho_numeros = [
      { id: "g2", flow_id: FLUXO_ID, telefone: "5562888887777" },
    ];

    expect(await integrarChatbot(base())).toBeNull();
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("gatilho 'disparo' com tabela vazia → null", async () => {
    seedFluxo({ gatilho: "disparo" });
    cenario.tabelas.chatbot_gatilho_numeros = [];

    expect(await integrarChatbot(base())).toBeNull();
    expect(processarMock).not.toHaveBeenCalled();
  });

  it("engine fora de horário → 'chatbot_fora_horario'", async () => {
    seedFluxo();
    processarMock.mockResolvedValue({ action: "fora_horario", mensagem: "fora!" });

    expect(await integrarChatbot(base())).toBe("chatbot_fora_horario");
    expect(processarMock).toHaveBeenCalledTimes(1);
  });

  it("fallback de instância: params vazio usa a do fluxo", async () => {
    seedFluxo({ instancia: "ROMA_2" });

    await integrarChatbot(base({ instancia: "" }));

    expect(processarMock).toHaveBeenLastCalledWith(
      TELEFONE,
      "oi, quero falar com vocês",
      "ROMA_2",
      "João"
    );
  });

  it("fallback de instância: sem a do fluxo usa instanciaPadrao", async () => {
    seedFluxo({ instancia: null });

    await integrarChatbot(base({ instancia: "", instanciaPadrao: "ROMA_1" }));

    expect(processarMock).toHaveBeenLastCalledWith(
      TELEFONE,
      "oi, quero falar com vocês",
      "ROMA_1",
      "João"
    );
  });

  it("fallback de instância: sem nada cai em 'STK-3'", async () => {
    seedFluxo({ instancia: null });

    await integrarChatbot(base({ instancia: "" }));

    expect(processarMock).toHaveBeenLastCalledWith(
      TELEFONE,
      "oi, quero falar com vocês",
      "STK-3",
      "João"
    );
  });

  it("nomeCliente ausente repassa undefined (o engine trata como null)", async () => {
    seedFluxo();

    await integrarChatbot(base({ nomeCliente: undefined }));

    expect(processarMock).toHaveBeenLastCalledWith(TELEFONE, "oi, quero falar com vocês", "STK-1", undefined);
  });

  it("sessão ativa tem precedência sobre a concluída (ativa vence)", async () => {
    // telefone com ativa E concluída: a ativa é a que manda
    cenario.tabelas.chatbot_sessions = [
      { id: "s-ativa", telefone: TELEFONE, status: "ativa", updated_at: new Date().toISOString() },
      { id: "s-concl", telefone: TELEFONE, status: "concluida", updated_at: "2026-01-01T00:00:00.000Z" },
    ];
    seedFluxo();

    expect(await integrarChatbot(base())).toBe("chatbot");
    expect(processarMock).toHaveBeenCalledTimes(1);
  });

  it("erro do engine propaga (webhook decide o que fazer)", async () => {
    seedFluxo();
    processarMock.mockRejectedValue(new Error("engine quebrou"));

    await expect(integrarChatbot(base())).rejects.toThrow("engine quebrou");
  });
});
