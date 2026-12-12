// @vitest-environment jsdom
/**
 * PASSOS DE ÁUDIO E VÍDEO NO DISPARO (12/12) — funções puras da tela:
 * - `mapearRascunhoParaFormulario`: rascunho com áudio/vídeo volta pro
 *   formulário com o passo preservado (url → prévia pela url; base64 →
 *   prévia em data URL), na ordem do fluxo.
 * - `montarResumoRevisao`: a revisão nomeia os passos novos
 *   (tipo 'audio'/'video' + nome do arquivo).
 */
import { describe, it, expect, vi } from "vitest";
import {
  mapearRascunhoParaFormulario,
  montarResumoRevisao,
} from "./campanhas-conteudo";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("mapearRascunhoParaFormulario — áudio e vídeo no fluxo retomado", () => {
  it("passo de áudio com url é preservado (prévia = url, nome = filename)", () => {
    const f = mapearRascunhoParaFormulario({
      id: "rasc-midia",
      name: "Com mídia",
      numbers: [{ nome: "Ana", telefone: "556299190117" }],
      tipo: "avulso",
      fluxo_mensagens: [
        { type: "text", content: "Oi!" },
        {
          type: "audio",
          url: "https://cdn/disparos/recado.mp3",
          mimetype: "audio/mpeg",
          filename: "recado.mp3",
        },
        {
          type: "video",
          url: "https://cdn/disparos/oferta.mp4",
          mimetype: "video/mp4",
          filename: "oferta.mp4",
        },
      ],
    });
    expect(f.fluxoSteps.map((s) => s.type)).toEqual(["text", "audio", "video"]);
    const audio = f.fluxoSteps[1];
    expect(audio.url).toBe("https://cdn/disparos/recado.mp3");
    expect(audio.preview).toBe("https://cdn/disparos/recado.mp3");
    expect(audio.name).toBe("recado.mp3");
    expect(audio.mimetype).toBe("audio/mpeg");
    const video = f.fluxoSteps[2];
    expect(video.url).toBe("https://cdn/disparos/oferta.mp4");
    expect(video.preview).toBe("https://cdn/disparos/oferta.mp4");
    expect(video.name).toBe("oferta.mp4");
  });

  it("passo de vídeo com base64 vira prévia em data URL e limpa o prefixo", () => {
    const f = mapearRascunhoParaFormulario({
      id: "rasc-b64",
      name: "Base64",
      numbers: [{ nome: "Ana", telefone: "556299190117" }],
      tipo: "avulso",
      fluxo_mensagens: [
        {
          type: "video",
          base64: "data:video/mp4;base64,AAAAIGZ0eXBpc29t",
          mimetype: "video/mp4",
          filename: "v.mp4",
        },
        {
          type: "audio",
          base64: "SUQzBAAAAAAA",
          mimetype: "audio/mpeg",
        },
      ],
    });
    const video = f.fluxoSteps[0];
    expect(video.base64).toBe("AAAAIGZ0eXBpc29t");
    expect(video.preview).toBe("data:video/mp4;base64,AAAAIGZ0eXBpc29t");
    expect(video.name).toBe("v.mp4");
    const audio = f.fluxoSteps[1];
    expect(audio.preview).toBe("data:audio/mpeg;base64,SUQzBAAAAAAA");
    expect(audio.name).toBe("Áudio");
  });

  it("passo de mídia sem url e sem base64 é descartado (como a imagem)", () => {
    const f = mapearRascunhoParaFormulario({
      id: "rasc-vazio",
      name: "Vazio",
      numbers: [{ nome: "Ana", telefone: "556299190117" }],
      tipo: "avulso",
      fluxo_mensagens: [{ type: "audio", mimetype: "audio/mpeg" }],
    });
    expect(f.fluxoSteps).toEqual([]);
  });
});

describe("montarResumoRevisao — áudio e vídeo nomeados na revisão", () => {
  const base = {
    nome: "Envio mídia",
    tipoEnvio: "avulso" as const,
    instanceName: "STK-3",
    mapaNumeros: { "STK-3": "556299190117" },
    telefoneAvulso: "556299190117",
    contatosImportados: [] as Array<{ nome?: string; telefone?: string }>,
    publicoRemarketing: null,
    mensagem: "",
    disparoImage: null as { name?: string } | null,
    intervalo: 5,
    intervaloPassos: 2,
    delayInicial: 0,
    campanhaNome: null as string | null,
  };

  it("passos de áudio/vídeo ganham tipo e resumo próprios", () => {
    const r = montarResumoRevisao({
      ...base,
      fluxoSteps: [
        { type: "text", content: "Oi!" },
        { type: "audio", name: "recado.mp3" },
        { type: "video", name: "oferta.mp4" },
        { type: "image", name: "arte.png" },
      ],
    });
    expect(r.passos).toEqual([
      { tipo: "texto", resumo: "Oi!" },
      { tipo: "audio", resumo: "recado.mp3" },
      { tipo: "video", resumo: "oferta.mp4" },
      { tipo: "imagem", resumo: "arte.png" },
    ]);
  });

  it("sem nome do arquivo, o resumo usa o rótulo do tipo", () => {
    const r = montarResumoRevisao({
      ...base,
      fluxoSteps: [{ type: "audio" }, { type: "video" }],
    });
    expect(r.passos).toEqual([
      { tipo: "audio", resumo: "Áudio" },
      { tipo: "video", resumo: "Vídeo" },
    ]);
  });
});
