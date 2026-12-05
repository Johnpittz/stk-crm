/**
 * 04/12 — pedido do João: o WhatsApp é o primeiro campo do novo disparo,
 * mas o aviso de validação era genérico ("Preencha todos os campos
 * obrigatórios") e não dizia QUAL faltava. Quem preenche o nome e a meta
 * primeiro não percebe que pulou a sessão.
 */
import { describe, it, expect } from "vitest";
import { campoObrigatorioFaltando } from "./campanhas-conteudo";

describe("campoObrigatorioFaltando — avisa QUAL campo falta", () => {
  it("aponta o WhatsApp primeiro, mesmo sem nada preenchido", () => {
    expect(campoObrigatorioFaltando({ nome: "", instanceName: "" })).toBe(
      "Selecione o WhatsApp que fará o disparo"
    );
  });

  it("mesmo com o nome preenchido, o WhatsApp tem prioridade no aviso", () => {
    expect(
      campoObrigatorioFaltando({ nome: "Envio 1", instanceName: "" })
    ).toBe("Selecione o WhatsApp que fará o disparo");
  });

  it("se o WhatsApp está escolhido mas o nome falta, aponta o nome", () => {
    expect(
      campoObrigatorioFaltando({ nome: "", instanceName: "STK-1" })
    ).toBe("Dê um nome ao disparo");
  });

  it("nada falta quando os dois obrigatórios estão preenchidos", () => {
    expect(
      campoObrigatorioFaltando({ nome: "Envio 1", instanceName: "STK-1" })
    ).toBeNull();
  });

  it("trata undefined como vazio (campo nunca tocado)", () => {
    expect(campoObrigatorioFaltando({})).toBe(
      "Selecione o WhatsApp que fará o disparo"
    );
  });
});
