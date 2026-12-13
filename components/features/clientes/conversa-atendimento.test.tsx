// @vitest-environment jsdom
/**
 * ConversaAtendimento — a conversa DENTRO da ficha do cliente
 * (Atendimento automático, Fase 1). Cobre: carga das mensagens pela
 * rota existente, bolhas por remetente, mídia por referência (Storage),
 * o SELO da campanha nas mensagens de disparo e os checks de ack.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";

vi.mock("@/lib/supabase/client", () => {
  const campanhas = [{ id: "camp-1", name: "GD – 30%" }];
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "tok-teste", user: { id: "v1" } } },
      }),
    },
    from: (t: string) => ({
      select: () => ({
        in: async () => ({ data: t === "bulk_campaigns" ? campanhas : [] }),
      }),
    }),
  };
  return { createClient: () => client };
});

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

import { ConversaAtendimento } from "./conversa-atendimento";

const MENSAGENS = [
  {
    id: "m1",
    remetente: "cliente",
    conteudo: "Bom dia, quero uma proposta de GD",
    created_at: "2026-12-12T13:00:00.000Z",
    media_url: null,
    media_type: null,
    ack_status: null,
    origem: "webhook",
    campaign_id: null,
  },
  {
    id: "m2",
    remetente: "vendedor",
    conteudo: "Olá Maria, temos 30% de desconto esta semana",
    created_at: "2026-12-12T13:01:00.000Z",
    media_url: null,
    media_type: null,
    ack_status: "read",
    origem: "disparo",
    campaign_id: "camp-1",
  },
  {
    id: "m3",
    remetente: "vendedor",
    conteudo: "[image]",
    created_at: "2026-12-12T13:02:00.000Z",
    media_url: "https://nizreygwaqqojwrorpqo.supabase.co/storage/v1/object/public/media/disparos/foto.jpg",
    media_type: "image",
    file_name: "foto.jpg",
    ack_status: "server",
    origem: "disparo",
    campaign_id: "camp-1",
  },
  {
    id: "m4",
    remetente: "vendedor",
    conteudo: "[audio]",
    created_at: "2026-12-12T13:03:00.000Z",
    media_url: "https://nizreygwaqqojwrorpqo.supabase.co/storage/v1/object/public/media/disparos/audio.mp3",
    media_type: "audio",
    file_name: "audio.mp3",
    ack_status: "device",
    origem: "disparo",
    campaign_id: "camp-1",
  },
  {
    id: "m5",
    remetente: "vendedor",
    conteudo: "[video]",
    created_at: "2026-12-12T13:04:00.000Z",
    media_url: "https://nizreygwaqqojwrorpqo.supabase.co/storage/v1/object/public/media/disparos/video.mp4",
    media_type: "video",
    file_name: "video.mp4",
    ack_status: null,
    origem: "disparo",
    campaign_id: "camp-1",
  },
];

function stubMensagens(mensagens: unknown[]) {
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/api/atendimentos/mensagens")) {
      return { ok: true, json: async () => ({ mensagens }) };
    }
    return { ok: true, json: async () => ({}) };
  });
}

describe("ConversaAtendimento (ficha do cliente)", () => {
  it("mostra a conversa em ordem, com o selo da campanha nas vindas de disparo", async () => {
    stubMensagens(MENSAGENS);
    render(<ConversaAtendimento atendimentoId="at-1" instancia="STK-1" />);

    expect(await screen.findByText("Bom dia, quero uma proposta de GD")).toBeTruthy();
    expect(screen.getByText("Olá Maria, temos 30% de desconto esta semana")).toBeTruthy();
    expect(screen.getByText(/Conversa via STK-1/i)).toBeTruthy();

    // 4 mensagens de disparo (m2..m5) ganham o selo com o nome da campanha
    const selos = await screen.findAllByText(/Campanha GD – 30%/);
    expect(selos.length).toBe(4);

    // a mensagem orgânica do cliente NÃO tem selo
    expect(screen.queryByText(/Disparo em massa/)).toBeNull();
  });

  it("mídia entra por referência: imagem, áudio e vídeo com a URL do Storage", async () => {
    stubMensagens(MENSAGENS);
    const { container } = render(<ConversaAtendimento atendimentoId="at-1" />);

    await screen.findAllByText(/Campanha GD – 30%/);

    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toContain("supabase.co/storage");
    expect(img?.getAttribute("src")).toContain("foto.jpg");

    const audio = container.querySelector("audio");
    expect(audio).toBeTruthy();
    expect(audio?.querySelector("source")?.getAttribute("src")).toContain("audio.mp3");

    const video = container.querySelector("video");
    expect(video?.getAttribute("src")).toContain("video.mp4");

    // o placeholder [image]/[audio]/[video] não vira texto duplicado
    expect(screen.queryByText("[image]")).toBeNull();
    expect(screen.queryByText("[audio]")).toBeNull();
    expect(screen.queryByText("[video]")).toBeNull();
  });

  it("checks refletem o ack_status (lida/entregue)", async () => {
    stubMensagens(MENSAGENS);
    render(<ConversaAtendimento atendimentoId="at-1" />);

    await screen.findAllByText(/Campanha GD – 30%/);
    expect(screen.getByLabelText("Lida")).toBeTruthy();
    expect(screen.getAllByLabelText("Entregue").length).toBeGreaterThan(0);
  });

  it("avisa o pai (painel da Fase 2) com as mensagens e os nomes das campanhas", async () => {
    stubMensagens(MENSAGENS);
    const onMensagensCarregadas = vi.fn();
    render(
      <ConversaAtendimento
        atendimentoId="at-1"
        onMensagensCarregadas={onMensagensCarregadas}
      />
    );

    await screen.findAllByText(/Campanha GD – 30%/);
    expect(onMensagensCarregadas).toHaveBeenCalledTimes(1);
    const [msgs, camps] = onMensagensCarregadas.mock.calls[0];
    expect(msgs).toHaveLength(5);
    expect(camps).toEqual({ "camp-1": "GD – 30%" });
  });

  it("sem mensagens, mostra o estado vazio da conversa", async () => {
    stubMensagens([]);
    render(<ConversaAtendimento atendimentoId="at-1" />);
    expect(await screen.findByText(/Nenhuma mensagem registrada/i)).toBeTruthy();
  });

  it("falha na carga mostra aviso, sem quebrar a ficha", async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, json: async () => ({}) }));
    render(<ConversaAtendimento atendimentoId="at-1" />);
    expect(await screen.findByText(/Não foi possível carregar a conversa/i)).toBeTruthy();
  });
});
