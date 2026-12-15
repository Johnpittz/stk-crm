/**
 * Rota de upload da fatura p/ a proposta AXS via portal.
 *
 * Cobre: autenticação, validações (arquivo ausente, tipo, tamanho),
 * cliente inexistente, falha ao guardar e o caminho feliz.
 * Supabase e o helper de storage são mockados — sem rede.
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const cenario = vi.hoisted(() => ({
  usuario: null as { id: string } | null,
  clienteExiste: true,
  caminhoGuardado: "cliente-1/123-fatura.pdf" as string | null,
  faturaLida: { titular: "José Alves", uc: "123456" } as {
    titular: string | null;
    uc: string | null;
  } | null,
  textoPdf: "texto extraído da fatura",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: {
      getUser: async () =>
        cenario.usuario
          ? { data: { user: cenario.usuario }, error: null }
          : { data: { user: null }, error: new Error("sem sessão") },
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: cenario.clienteExiste ? { id: "cliente-1" } : null,
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/clientes/arquivo-fatura", () => ({
  guardarArquivoFatura: async () => cenario.caminhoGuardado,
}));

vi.mock("@/lib/gfat/fatura", () => ({
  analisarFaturaGfatImagem: async () => cenario.faturaLida,
  analisarFaturaGfatTexto: async () => cenario.faturaLida,
  faturaGfatVazia: (f: any) => !f || (!f.titular && !f.uc),
}));

vi.mock("@/lib/ia/pdf-texto", () => ({
  extrairTextoPdf: async () => cenario.textoPdf,
}));

import { POST } from "./route";

function requisicao(arquivo: File | null, clienteId = "cliente-1") {
  const form = new FormData();
  if (clienteId) form.set("cliente_id", clienteId);
  if (arquivo) form.set("arquivo", arquivo);
  return new NextRequest("http://localhost/api/axs/fatura", {
    method: "POST",
    body: form,
  });
}

function arquivoPdf(tamanho = 1024) {
  return new File([new Uint8Array(tamanho)], "fatura.pdf", {
    type: "application/pdf",
  });
}

beforeEach(() => {
  cenario.usuario = { id: "user-1" };
  cenario.clienteExiste = true;
  cenario.caminhoGuardado = "cliente-1/123-fatura.pdf";
  cenario.faturaLida = { titular: "José Alves", uc: "123456" };
  cenario.textoPdf = "texto extraído da fatura";
});

describe("POST /api/axs/fatura", () => {
  it("guarda a fatura e devolve o caminho", async () => {
    const res = await POST(requisicao(arquivoPdf()));
    expect(res.status).toBe(201);
    const corpo = await res.json();
    expect(corpo.caminho).toBe("cliente-1/123-fatura.pdf");
    expect(corpo.nome).toBe("fatura.pdf");
  });

  it("devolve a leitura para a conferência prévia (PDF e foto)", async () => {
    const res = await POST(requisicao(arquivoPdf()));
    expect(res.status).toBe(201);
    expect((await res.json()).leitura).toEqual({
      titular: "José Alves",
      uc: "123456",
    });

    const foto = new File([new Uint8Array(10)], "fatura.jpg", {
      type: "image/jpeg",
    });
    const resFoto = await POST(requisicao(foto));
    expect(resFoto.status).toBe(201);
    expect((await resFoto.json()).leitura?.titular).toBe("José Alves");
  });

  it("PDF sem texto legível: guarda mesmo assim, leitura null (não bloqueia)", async () => {
    cenario.textoPdf = "   ";
    const res = await POST(requisicao(arquivoPdf()));
    expect(res.status).toBe(201);
    expect((await res.json()).leitura).toBeNull();
  });

  it("aceita foto JPG", async () => {
    const foto = new File([new Uint8Array(10)], "fatura.jpg", {
      type: "image/jpeg",
    });
    const res = await POST(requisicao(foto));
    expect(res.status).toBe(201);
  });

  it("exige autenticação", async () => {
    cenario.usuario = null;
    const res = await POST(requisicao(arquivoPdf()));
    expect(res.status).toBe(401);
  });

  it("rejeita sem arquivo e com tipo não aceito", async () => {
    expect((await POST(requisicao(null))).status).toBe(400);

    const txt = new File(["oi"], "fatura.txt", { type: "text/plain" });
    const res = await POST(requisicao(txt));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("PDF ou foto");
  });

  it("rejeita arquivo acima de 5 MB", async () => {
    const res = await POST(requisicao(arquivoPdf(5 * 1024 * 1024 + 1)));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("5 MB");
  });

  it("404 quando o cliente não existe e 500 quando não guarda", async () => {
    cenario.clienteExiste = false;
    expect((await POST(requisicao(arquivoPdf()))).status).toBe(404);

    cenario.clienteExiste = true;
    cenario.caminhoGuardado = null;
    expect((await POST(requisicao(arquivoPdf()))).status).toBe(500);
  });
});
