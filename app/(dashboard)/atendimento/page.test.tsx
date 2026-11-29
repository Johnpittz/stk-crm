// @vitest-environment jsdom
/**
 * REGRESSÃO (28/11/2026) — a tela de Atendimento abria com "Todas (0)" e
 * "Carregando..." para SEMPRE, mesmo com /api/atendimentos/page-data
 * devolvendo 200 conversas (sonda4: API 200 / n=200 na tela "Todas (0)").
 *
 * Causa raiz: `mountedRef` só tinha o cleanup (`current = false`) e nada
 * o rearmava. O Next 14 liga o React StrictMode por padrão, e o React 18
 * roda montar → desmontar → montar SEM reexecutar o corpo do componente —
 * o `useRef(true)` inicial não roda de novo, o ref ficava `false` para
 * sempre, e TODO `fetchPageData` era descartado no
 * `if (!mountedRef.current) return;` (o loader também não saía, porque
 * `setLoadingAtendimentos(false)` tem a mesma guarda).
 *
 * Por isso o teste renderiza DENTRO de <StrictMode>: é exatamente esse
 * ciclo que reproduz o bug.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { StrictMode } from "react";

const BASE_ATENDIMENTO = {
  telefone_cliente: "5511999990001",
  nome_cliente: "João Barbosa",
  assunto: "",
  ultima_mensagem: "Bom dia",
  ultima_mensagem_data: "2026-11-28T10:00:00Z",
  status: "aberto",
  transbordado: false,
  nao_lido: true,
  vendedor_interagiu: false,
  ultima_mensagem_remetente: "cliente",
  clientes: null,
};

const ATENDIMENTOS = ["a1", "a2", "a3"].map((id, i) => ({
  ...BASE_ATENDIMENTO,
  id,
  nome_cliente: ["João Barbosa", "Tadeu Lopes", "Selma e Fernando"][i],
}));

// (o objeto-base existe para os 3 registros saírem idênticos em estrutura)

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: vi.fn(async () => ({ data: { session: { access_token: "tok-teste" } } })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  }),
}));

vi.mock("@/lib/user-profile-context", () => ({
  useUserProfile: () => ({ cargo: "admin", whatsapp_instance: null }),
}));

// Os filhos pesados ficam de fora: quem renderiza os chips "Todas (N)" é a
// PRÓPRIA página, então o teste pode ser enxuto e rápido.
vi.mock("@/components/features/atendimento/performance-realtime", () => ({ PerformanceRealTime: () => null }));
vi.mock("@/components/features/atendimento/lista-atendimentos-lateral", () => ({ ListaAtendimentosLateral: () => null }));
vi.mock("@/components/features/atendimento/chat-inline", () => ({ ChatInline: () => null }));
vi.mock("@/components/features/atendimento/toggle-presenca", () => ({ TogglePresenca: () => null }));
vi.mock("@/components/features/atendimento/toggle-ia", () => ({ ToggleIA: () => null }));
vi.mock("@/components/features/atendimento/painel-contato", () => ({ PainelContato: () => null }));
vi.mock("@/components/features/atendimento/filtro-etiquetas", () => ({ FiltroEtiquetas: () => null }));
vi.mock("@/components/features/atendimento/simular-whatsapp-modal", () => ({ SimularWhatsAppModal: () => null }));
vi.mock("@/components/features/atendimento/buscar-contatos-whatsapp", () => ({ BuscarContatosWhatsApp: () => null }));

import AtendimentoPage from "./page";

const fetchMock = vi.fn(async (url: unknown) => {
  const u = String(url);
  if (u.includes("/api/atendimentos/page-data")) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        atendimentos: ATENDIMENTOS,
        mensagens: [],
        etiquetas: {},
        instancias: [],
        notificacoes: [],
        naoLidas: 0,
        tarefasResumo: null,
        perfil: {},
        tempo_ms: 12,
      }),
    };
  }
  // qualquer outra chamada da tela (notificações, ia-toggle, tarefas...)
  return { ok: true, status: 200, json: async () => ({}) };
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockClear();
});

describe("AtendimentoPage — carga da lista (regressão StrictMode)", () => {
  it("chega a mostrar a contagem real das conversas mesmo remontando em StrictMode", async () => {
    render(
      <StrictMode>
        <AtendimentoPage />
      </StrictMode>
    );

    // RED: ficava "Todas (0)" + "Carregando..." para sempre.
    expect(await screen.findByText("Todas (3)", {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText("Todas (0)")).toBeNull();
  });

  it("a página para de carregar depois de receber os dados (sai de Carregando...)", async () => {
    render(
      <StrictMode>
        <AtendimentoPage />
      </StrictMode>
    );

    await screen.findByText("Todas (3)", {}, { timeout: 8000 });
    await waitFor(
      () => {
        expect(screen.queryByText(/Carregando/i)).toBeNull();
      },
      { timeout: 8000 }
    );
  });

  it("pede o page-data ao montar (uma carga inicial)", async () => {
    render(
      <StrictMode>
        <AtendimentoPage />
      </StrictMode>
    );
    await screen.findByText("Todas (3)", {}, { timeout: 8000 });

    const pedidos = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/api/atendimentos/page-data"));
    // o StrictMode monta 2× em dev; o importante é ter havido carga de verdade
    expect(pedidos.length).toBeGreaterThanOrEqual(1);
  });
});
