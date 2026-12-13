import { describe, it, expect } from "vitest";
import {
  telefonesDoCliente,
  telefonesCasam,
  atendimentoDoCliente,
  mesclarAtendimentos,
} from "./atendimentos-cliente";

describe("telefonesDoCliente", () => {
  it("normaliza com DDI e junta telefone e celular sem duplicar", () => {
    expect(
      telefonesDoCliente({ telefone: "(62) 99999-0000", celular: "62 99999-0000" })
    ).toEqual(["5562999990000"]);
  });

  it("mantém os dois quando são números diferentes", () => {
    expect(
      telefonesDoCliente({ telefone: "62 3333-0000", celular: "62 99999-0000" })
    ).toEqual(["556233330000", "5562999990000"]);
  });

  it("ignora vazios", () => {
    expect(telefonesDoCliente({ telefone: null, celular: "" })).toEqual([]);
    expect(telefonesDoCliente({})).toEqual([]);
  });
});

describe("telefonesCasam", () => {
  it("casa o mesmo número em formatos diferentes", () => {
    expect(telefonesCasam("5562999990000", "62999990000")).toBe(true);
    expect(telefonesCasam("(62) 99999-0000", "5562999990000")).toBe(true);
  });

  it("casa por sufixo com 10+ dígitos (com e sem o 55)", () => {
    expect(telefonesCasam("5562999990000", "62999990000")).toBe(true);
  });

  it("NÃO casa por trecho curto (guarda do bug da Michele)", () => {
    // últimos 8 iguais, mas o trecho comum é curto demais para afirmar
    expect(telefonesCasam("5511999990000", "5562999990000")).toBe(false);
    expect(telefonesCasam("99990000", "5562999990000")).toBe(false);
  });

  it("não casa números diferentes nem vazios", () => {
    expect(telefonesCasam("5562999990000", "5562988880000")).toBe(false);
    expect(telefonesCasam("", "5562999990000")).toBe(false);
    expect(telefonesCasam("5562999990000", "")).toBe(false);
  });
});

describe("atendimentoDoCliente", () => {
  const telefones = ["5562999990000"];

  it("casa pelo vínculo de cadastro", () => {
    expect(
      atendimentoDoCliente(
        { id: "a1", cliente_id: "c1", telefone_cliente: "5511000000000" },
        "c1",
        telefones
      )
    ).toBe(true);
  });

  it("casa pelo telefone mesmo sem vínculo (o caso do disparo)", () => {
    expect(
      atendimentoDoCliente(
        { id: "a2", cliente_id: null, telefone_cliente: "62999990000" },
        "c1",
        telefones
      )
    ).toBe(true);
  });

  it("não casa telefone de outra pessoa", () => {
    expect(
      atendimentoDoCliente(
        { id: "a3", cliente_id: null, telefone_cliente: "5562977770000" },
        "c1",
        telefones
      )
    ).toBe(false);
  });
});

describe("mesclarAtendimentos", () => {
  it("deduplica por id e ordena pelo movimento mais recente", () => {
    const a = { id: "a1", ultima_mensagem_data: "2026-12-10T10:00:00Z", created_at: "2026-12-01T10:00:00Z" };
    const b = { id: "a2", ultima_mensagem_data: "2026-12-12T10:00:00Z", created_at: "2026-12-02T10:00:00Z" };
    const merged = mesclarAtendimentos([a], [b, a]);
    expect(merged.map((x) => x.id)).toEqual(["a2", "a1"]);
  });

  it("usa created_at quando não há ultima_mensagem_data", () => {
    const a = { id: "a1", ultima_mensagem_data: null, created_at: "2026-12-11T10:00:00Z" };
    const b = { id: "a2", ultima_mensagem_data: null, created_at: "2026-12-09T10:00:00Z" };
    expect(mesclarAtendimentos([b, a]).map((x) => x.id)).toEqual(["a1", "a2"]);
  });

  it("tolera listas vazias/nulas", () => {
    expect(mesclarAtendimentos([], [])).toEqual([]);
  });
});
