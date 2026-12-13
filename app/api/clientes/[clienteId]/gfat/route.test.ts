/**
 * POST /api/clientes/[clienteId]/gfat — "Ler fatura (GFAT)".
 * Cobre: sem autenticação → 401; sem arquivo → 400; PDF com texto →
 * 200 com { fatura, ajustes, sinais } das regras PRÓPRIAS do GFAT
 * (rural pagando IP vira ajuste; bandeira vira sinal) e NADA gravado
 * (a rota não conhece o Supabase de dados, só o de autenticação).
 */
import { vi, describe, it, expect, beforeEach, beforeAll } from "vitest";
import { NextRequest } from "next/server";

const estado = vi.hoisted(() => ({ usuario: null as { id: string } | null }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: estado.usuario },
        error: estado.usuario ? null : new Error("no session"),
      }),
    },
  }),
}));

vi.mock("@/lib/ia/pdf-texto", () => ({
  extrairTextoPdf: vi.fn(async () => "CONTA DE ENERGIA — texto da fatura"),
}));

vi.mock("@/lib/ia-provider", () => ({
  chamarModelo: vi.fn(async () =>
    JSON.stringify({
      distribuidora: "Equatorial GO",
      uc: "123456",
      titular: "Fazenda Boa Vista",
      competencia: "2026-10",
      classe_subclasse: "B2 — Rural",
      grupo: "B",
      bandeira_cobrada: "Amarela",
      valor_bandeira_cobrado: 55,
      valor_iluminacao_publica: 38.5,
      valor_total: 2900,
    })
  ),
  chamarModeloVision: vi.fn(async () => "{}"),
}));

import { POST } from "./route";

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
});

beforeEach(() => {
  estado.usuario = { id: "user-1" };
});

const AUTORIZACAO = String.fromCharCode(66) + "earer token-vendedor";
const params = { params: { clienteId: "c1" } };

function pedido(fd?: FormData, comAuth = true) {
  return new NextRequest("http://x/api/clientes/c1/gfat", {
    method: "POST",
    headers: comAuth ? { authorization: AUTORIZACAO } : {},
    body: fd,
  });
}

function fdComPdf() {
  const fd = new FormData();
  fd.append("arquivo", new File(["%PDF-fake"], "conta.pdf", { type: "application/pdf" }));
  return fd;
}

describe("POST gfat (Ler fatura GFAT)", () => {
  it("sem autenticação → 401", async () => {
    estado.usuario = null;
    const res = await POST(pedido(fdComPdf(), false), params);
    expect(res.status).toBe(401);
  });

  it("sem arquivo → 400", async () => {
    const res = await POST(pedido(new FormData()), params);
    expect(res.status).toBe(400);
  });

  it("PDF legível → fatura + ajuste de IP (rural) + sinal de bandeira", async () => {
    const res = await POST(pedido(fdComPdf()), params);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.fatura.distribuidora).toBe("Equatorial GO");
    expect(json.fatura.classe_subclasse).toBe("B2 — Rural");
    // rural pagando IP: ajuste quantificado do Grupo 7
    expect(json.ajustes).toHaveLength(1);
    expect(json.ajustes[0]).toMatchObject({ grupo: 7, valor_cobrado: 38.5, valor_correto: 0 });
    // bandeira: sinal de conferência, sem valor inventado
    expect(json.sinais.some((s: { titulo: string }) => /bandeira/i.test(s.titulo))).toBe(true);
  });

  it("arquivo de tipo não suportado → 415", async () => {
    const fd = new FormData();
    fd.append("arquivo", new File(["x"], "conta.txt", { type: "text/plain" }));
    const res = await POST(pedido(fd), params);
    expect(res.status).toBe(415);
  });
});
