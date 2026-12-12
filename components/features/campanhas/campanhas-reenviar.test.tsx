/**
 * O botão de REENVIAR sumia para campanhas pausadas (pedido do João
 * 03/12: "teria que ter um botão para REENVIAR"). O status `paused`
 * entrou no vocabulário do sistema quando passamos a cortar a campanha
 * antes do limite do WhatsApp, mas a condição do botão não foi junto.
 */
import { describe, it, expect } from "vitest";
import {
  podeReenviar,
  mensagemReenvio,
  contarFalhasReenviaveis,
} from "./campanhas-conteudo";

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

  it("some quando todas as falhas são 'sem WhatsApp' (falhas_reenviaveis = 0)", () => {
    expect(
      podeReenviar({ status: "completed", failed: 4, falhas_reenviaveis: 0 })
    ).toBe(false);
    expect(
      podeReenviar({ status: "failed", failed: 1, falhas_reenviaveis: 0 })
    ).toBe(false);
  });

  it("aparece quando há ao menos uma falha transitória", () => {
    expect(
      podeReenviar({ status: "completed", failed: 4, falhas_reenviaveis: 1 })
    ).toBe(true);
  });

  it("sem a contagem (disparo antigo), mantém a regra antiga", () => {
    expect(podeReenviar(disparo("completed", 4))).toBe(true);
    expect(
      podeReenviar({ status: "completed", failed: 4, falhas_reenviaveis: undefined })
    ).toBe(true);
  });
});

describe("contarFalhasReenviaveis — só as falhas que o reenvio aceita (10/12)", () => {
  const err = (phone: string, extra: Record<string, unknown> = {}) => ({
    contact_phone: phone,
    status: "err",
    ...extra,
  });
  const ok = (phone: string) => ({ contact_phone: phone, status: "ok" });

  it("todas definitivas: 0 — o caso real de 09/12 (4 campanhas falharam inteiras)", () => {
    expect(
      contarFalhasReenviaveis([
        err("5562991111111", { step_type: "check" }),
        err("5562992222222", { detail: "Sem WhatsApp: o número não existe na plataforma" }),
      ])
    ).toBe(0);
  });

  it("step_type 'check' conta como definitiva mesmo sem detail", () => {
    expect(
      contarFalhasReenviaveis([err("5562991111111", { step_type: "check" })])
    ).toBe(0);
  });

  it("mistas: só as transitórias contam", () => {
    expect(
      contarFalhasReenviaveis([
        err("5562991111111", { step_type: "check" }),
        err("5562992222222", { detail: "timeout na sessão" }),
        err("5562993333333", { detail: "Sessão caiu" }),
      ])
    ).toBe(2);
  });

  it("telefone com falha definitiva E transitória não volta (a definitiva manda)", () => {
    expect(
      contarFalhasReenviaveis([
        err("5562991111111", { step_type: "check" }),
        err("5562991111111", { detail: "timeout na sessão" }),
      ])
    ).toBe(0);
  });

  it("quem também tem 'ok' não conta (recebeu, não é falha)", () => {
    expect(
      contarFalhasReenviaveis([
        err("5562991111111", { detail: "timeout" }),
        ok("5562991111111"),
      ])
    ).toBe(0);
  });

  it("mesmo telefone com erro duas vezes conta uma só", () => {
    expect(
      contarFalhasReenviaveis([
        err("5562991111111", { detail: "timeout" }),
        err("5562991111111", { detail: "timeout de novo" }),
      ])
    ).toBe(1);
  });

  it("sem logs: 0", () => {
    expect(contarFalhasReenviaveis([])).toBe(0);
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
