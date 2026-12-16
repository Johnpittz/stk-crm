/**
 * Upload direto de mídia (2026-12-16): o arquivo vai do navegador
 * DIRETO para o Storage (o servidor só assina), porque a rota antiga
 * recebia o base64 em JSON e a Vercel corta o corpo em 4,5 MB.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { base64ParaBlob, uploadMidiaDireto } from "./upload-midia";

// "aGVsbG8=" = "hello" (5 bytes)
const B64 = "aGVsbG8=";

function supabaseFalso(uploadError: any = null) {
  const uploadToSignedUrl = vi.fn(async () => ({ data: {}, error: uploadError }));
  const from = vi.fn(() => ({ uploadToSignedUrl }));
  return {
    cliente: { storage: { from } } as any,
    uploadToSignedUrl,
    from,
  };
}

function fetchFalso(resposta: any, ok = true) {
  return vi.fn(async () => ({
    ok,
    json: async () => resposta,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("base64ParaBlob", () => {
  it("converte sem prefixo e com o mimetype dado", async () => {
    const blob = base64ParaBlob(B64, "video/mp4");
    expect(blob.size).toBe(5);
    expect(blob.type).toBe("video/mp4");
    expect(await blob.text()).toBe("hello");
  });

  it("aceita o prefixo data: do FileReader", async () => {
    const blob = base64ParaBlob(`data:audio/mpeg;base64,${B64}`, "audio/mpeg");
    expect(blob.size).toBe(5);
    expect(await blob.text()).toBe("hello");
  });
});

describe("uploadMidiaDireto", () => {
  it("assina, sobe pelo URL assinado e devolve a URL pública", async () => {
    const sb = supabaseFalso();
    const fetchMock = fetchFalso({
      signedUrl: "https://storage/assinada",
      token: "tok-1",
      path: "disparos/123-abc.mp4",
      publicUrl: "https://storage/disparos/123-abc.mp4",
    });
    vi.stubGlobal("fetch", fetchMock);

    const url = await uploadMidiaDireto(B64, "video/mp4", "disparos", sb.cliente);

    expect(url).toBe("https://storage/disparos/123-abc.mp4");
    // a assinatura foi pedida com o tamanho real do arquivo
    const [, init] = fetchMock.mock.calls[0] as any[];
    expect(JSON.parse(init.body)).toEqual({
      mimetype: "video/mp4",
      prefix: "disparos",
      tamanho: 5,
    });
    // e o arquivo subiu pelo caminho/token assinados, como Blob
    expect(sb.from).toHaveBeenCalledWith("media");
    const [path, token, blob] = sb.uploadToSignedUrl.mock.calls[0] as any[];
    expect(path).toBe("disparos/123-abc.mp4");
    expect(token).toBe("tok-1");
    expect(blob.size).toBe(5);
  });

  it("assinatura recusada (resposta não-ok) → null, sem tentar subir", async () => {
    const sb = supabaseFalso();
    vi.stubGlobal("fetch", fetchFalso({ error: "muito grande" }, false));

    const url = await uploadMidiaDireto(B64, "video/mp4", "disparos", sb.cliente);

    expect(url).toBeNull();
    expect(sb.uploadToSignedUrl).not.toHaveBeenCalled();
  });

  it("erro do Storage no upload assinado → null", async () => {
    const sb = supabaseFalso({ message: "falhou" });
    vi.stubGlobal(
      "fetch",
      fetchFalso({
        token: "tok",
        path: "disparos/x.mp4",
        publicUrl: "https://storage/disparos/x.mp4",
      }),
    );

    const url = await uploadMidiaDireto(B64, "video/mp4", "disparos", sb.cliente);

    expect(url).toBeNull();
  });

  it("base64 vazio → null sem chamar nada", async () => {
    const sb = supabaseFalso();
    const fetchMock = fetchFalso({});
    vi.stubGlobal("fetch", fetchMock);

    expect(await uploadMidiaDireto("", "video/mp4", "disparos", sb.cliente)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
