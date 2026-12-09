/**
 * O botão de REENVIAR sumia para campanhas pausadas (pedido do João
 * 03/12: "teria que ter um botão para REENVIAR"). O status `paused`
 * entrou no vocabulário do sistema quando passamos a cortar a campanha
 * antes do limite do WhatsApp, mas a condição do botão não foi junto.
 */
import { describe, it, expect } from "vitest";
import { podeReenviar, mensagemReenvio } from "./campanhas-conteudo";

const disparo = (status: string, failed = 0) => ({ status, failed });

describe("podeReenviar — botão só quando há o que reenviar", () => {
  it("aparece em completed com falhas", () => {
    expect(podeReenviar(disparo("completed", 12))).toBe(true);
  });

  it("aparece em failed e cancelled com falhas", () => {
    expect(podeReenviar(disparo("failed", 5))).toBe(true);
    expect(podeReenviar(disparo("cancelled", 5))).toBe(true);
  });

  it("aparece em paused com falhas — é o status que o corte automático usa", () => {
    expect(podeReenviar(disparo("paused", 49))).toBe(true);
  });

  it("não aparece quando ninguém falhou", () => {
    expect(podeReenviar(disparo("completed", 0))).toBe(false);
    expect(podeReenviar(disparo("paused", 0))).toBe(false);
    expect(podeReenviar({ status: "completed" })).toBe(false);
  });

  it("não aparece em andamento (daria para duplicar o envio)", () => {
    expect(podeReenviar(disparo("running", 10))).toBe(false);
    expect(podeReenviar(disparo("processing", 10))).toBe(false);
  });

  it("não aparece em rascunho (ainda não enviou)", () => {
    expect(podeReenviar(disparo("rascunho", 0))).toBe(false);
  });
});

describe("mensagemReenvio — toast do reenvio com filtro 'Sem WhatsApp' (09/12)", () => {
  it("sem excluídos: mensagem original, sem menção ao filtro", () => {
    expect(mensagemReenvio({ reenviando: 3, excluidos_sem_whatsapp: 0 })).toBe(
      "Reenvio na fila: 3 contato(s) com falha."
    );
    expect(mensagemReenvio({ reenviando: 3 })).toBe(
      "Reenvio na fila: 3 contato(s) com falha."
    );
  });

  it("com excluídos: avisa quantos números sem WhatsApp ficaram de fora", () => {
    const msg = mensagemReenvio({ reenviando: 2, excluidos_sem_whatsapp: 5 });
    expect(msg).toContain("Reenvio na fila: 2 contato(s) com falha.");
    expect(msg).toContain("5 número(s) sem WhatsApp foram excluídos");
  });
});
