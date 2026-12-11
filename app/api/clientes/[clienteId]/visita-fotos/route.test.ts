/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 4: rota de fotos da visita
 * técnica. POST sobe pro bucket privado com service role e devolve o
 * caminho; GET devolve URL assinada só para caminho da visita do
 * próprio cliente. Sem login → 401; item sem foto → 400.
 */
import { vi, describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

const storageMock = {
  uploads: [] as { caminho: string }[],
  falharUpload: false,
};

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) => ({
        data: { user: token === "token-bom" ? { id: "user-1" } : null },
      }),
    },
    storage: {
      createBucket: async () => ({}),
      from: () => ({
        upload: async (caminho: string) => {
          storageMock.uploads.push({ caminho });
          return { error: storageMock.falharUpload ? { message: "boom" } : null };
        },
        createSignedUrl: async () => ({
          data: { signedUrl: "https://storage.exemplo/assinada" },
          error: null,
        }),
      }),
    },
  }),
}));

import { POST, GET } from "./route";

const params = { params: { clienteId: "cli-1" } };

function reqPost(item: string, token = "token-bom") {
  const fd = new FormData();
  fd.append("arquivo", new File(["bytes"], "telhado.jpg", { type: "image/jpeg" }));
  fd.append("item", item);
  return new NextRequest("http://localhost/api/clientes/cli-1/visita-fotos", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: fd,
  });
}

describe("POST /visita-fotos", () => {
  it("sobe a foto sob <cliente>/visita/<item>/ e devolve caminho+nome", async () => {
    storageMock.uploads = [];
    const res = await POST(reqPost("fotos_telhado"), params);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.nome).toBe("telhado.jpg");
    expect(json.caminho).toMatch(/^cli-1\/visita\/fotos_telhado\/\d+-telhado\.jpg$/);
    expect(storageMock.uploads).toHaveLength(1);
  });

  it("sem login devolve 401 e não sobe nada", async () => {
    storageMock.uploads = [];
    const res = await POST(reqPost("fotos_telhado", "token-ruim"), params);
    expect(res.status).toBe(401);
    expect(storageMock.uploads).toHaveLength(0);
  });

  it("item que não aceita foto (medida) devolve 400", async () => {
    const res = await POST(reqPost("medida_telhado"), params);
    expect(res.status).toBe(400);
  });
});

describe("GET /visita-fotos (URL assinada)", () => {
  it("devolve a URL para caminho da visita do cliente", async () => {
    const req = new NextRequest(
      "http://localhost/api/clientes/cli-1/visita-fotos?caminho=cli-1%2Fvisita%2Ffotos_telhado%2F1-a.jpg",
      { headers: { authorization: "Bearer token-bom" } }
    );
    const res = await GET(req, params);
    expect(res.status).toBe(200);
    expect((await res.json()).url).toContain("assinada");
  });

  it("caminho de OUTRO cliente (ou fora da visita) devolve 400", async () => {
    const req = new NextRequest(
      "http://localhost/api/clientes/cli-1/visita-fotos?caminho=cli-2%2Fvisita%2Ffotos_telhado%2F1-a.jpg",
      { headers: { authorization: "Bearer token-bom" } }
    );
    const res = await GET(req, params);
    expect(res.status).toBe(400);
  });
});
