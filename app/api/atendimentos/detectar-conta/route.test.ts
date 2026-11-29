/**
 * POST /api/atendimentos/detectar-conta — heurística simplificada de sugestão
 * de oportunidade: qualquer imagem/PDF de cliente sugere criar oportunidade
 * (o vendedor decide). Cobre os 5 formatos que a rota reconhece, o caminho
 * "não é arquivo" e o catch de body inválido.
 */
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { POST } from "./route";

function req(body: any): NextRequest {
  return new NextRequest("http://test/api/atendimentos/detectar-conta", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/atendimentos/detectar-conta", () => {
  it('tipo "image" sugere conta com confiança 0.7 e o nome do arquivo no motivo', async () => {
    const res = await POST(req({ nome_arquivo: "fatura-novembro.jpg", tipo_arquivo: "image" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.detectou).toBe(true);
    expect(json.confianca).toBe(0.7);
    expect(json.tipo).toBe("arquivo");
    expect(json.dados_extraidos).toEqual({});
    expect(json.sugestao).toBe("Arquivo recebido — pode ser conta de energia");
    expect(json.motivos).toEqual(["Arquivo: fatura-novembro.jpg"]);
  });

  it('tipo "document" (PDF do app) também sugere', async () => {
    const res = await POST(req({ nome_arquivo: "conta.pdf", tipo_arquivo: "document" }));
    const json = await res.json();
    expect(json.detectou).toBe(true);
    expect(json.motivos).toEqual(["Arquivo: conta.pdf"]);
  });

  it('mime "image/png" (qualquer image/*) sugere', async () => {
    const json = await (await POST(req({ nome_arquivo: "foto.png", tipo_arquivo: "image/png" }))).json();
    expect(json.detectou).toBe(true);
  });

  it('mime "application/pdf" sugere', async () => {
    const json = await (await POST(req({ nome_arquivo: "x", tipo_arquivo: "application/pdf" }))).json();
    expect(json.detectou).toBe(true);
  });

  it('sem tipo mas com nome terminado em .pdf sugere (fallback do nome)', async () => {
    const json = await (await POST(req({ nome_arquivo: "Fatura Energia.pdf" }))).json();
    expect(json.detectou).toBe(true);
    expect(json.motivos).toEqual(["Arquivo: Fatura Energia.pdf"]);
  });

  it("arquivo sem nome usa o motivo 'desconhecido'", async () => {
    const json = await (await POST(req({ tipo_arquivo: "image" }))).json();
    expect(json.detectou).toBe(true);
    expect(json.motivos).toEqual(["Arquivo: desconhecido"]);
  });

  it("texto puro NÃO sugere: detectou false, confiança 0 e sem motivos", async () => {
    const res = await POST(req({ nome_arquivo: "mensagem.txt", tipo_arquivo: "text" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.detectou).toBe(false);
    expect(json.confianca).toBe(0);
    expect(json.tipo).toBe("nenhum");
    expect(json.sugestao).toBe("Arquivo não detectado");
    expect(json.motivos).toEqual([]);
  });

  it("body vazio (sem campos) também cai no 'não detectado'", async () => {
    const json = await (await POST(req({}))).json();
    expect(json.detectou).toBe(false);
  });

  it("JSON malformado vira 500 com a mensagem do erro (catch do request.json)", async () => {
    const res = await POST(req("{ isso nao é json"));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(typeof json.error).toBe("string");
    expect(json.error.length).toBeGreaterThan(0);
  });
});
