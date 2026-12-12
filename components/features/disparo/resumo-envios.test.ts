import { describe, it, expect } from "vitest";
import { resumoEnvios } from "./resumo-envios";

// 19/10 (pedido do João) — o card "Campanhas" virou PAINEL DE ENVIOS:
// agregado com os números certos dos disparos, no formato de dashboard.
// 12/12/2026 — correção das definições (ver cabeçalho de resumo-envios.ts):
// fila só de campanhas ativas, pausadas à parte, e "sem WhatsApp"
// separado das falhas de envio na taxa.
describe("resumoEnvios — agregado do painel de disparos", () => {
  const base = {
    id: "c1",
    name: "30%-14",
    message: "oi",
    numbers: ["1", "2", "3"],
    status: "completed",
    sent: 0,
    failed: 0,
    instancia: null,
    delay_min: null,
    intervalo: null,
    imagem_url: null,
    createdAt: "2026-10-20T12:00:00",
  };

  it("soma enviados e falhas de todas as campanhas", () => {
    const r = resumoEnvios([
      { ...base, sent: 16, failed: 36 },
      { ...base, id: "c2", sent: 52, failed: 4 },
    ]);
    expect(r.enviadas).toBe(68);
    expect(r.falhas).toBe(40);
  });

  it("taxa de sucesso em % (108 tentativas, 68 ok = 62,96%)", () => {
    const r = resumoEnvios([
      { ...base, sent: 68, failed: 40 },
    ]);
    expect(r.tentativas).toBe(108);
    expect(r.taxa).toBe(63);
  });

  it("sem tentativas, taxa é 0 (nunca NaN)", () => {
    expect(resumoEnvios([{ ...base, sent: 0, failed: 0 }]).taxa).toBe(0);
  });

  it("conta campanhas em andamento, concluídas e pendentes", () => {
    const r = resumoEnvios([
      { ...base, id: "a", status: "running" },
      { ...base, id: "b", status: "running" },
      { ...base, id: "c", status: "completed" },
      { ...base, id: "d", status: "pending" },
      { ...base, id: "e", status: "failed" },
    ]);
    expect(r.emAndamento).toBe(2);
    expect(r.concluidas).toBe(1);
    expect(r.pendentes).toBe(1);
    expect(r.totalCampanhas).toBe(5);
  });

  it("contatos na fila = soma da lista SÓ das campanhas ativas", () => {
    const r = resumoEnvios([
      { ...base, id: "a", status: "running", numbers: ["1", "2", "3"] },
      { ...base, id: "b", status: "pending", numbers: ["1", "2"] },
      { ...base, id: "c", status: "agendada", numbers: ["1"] },
      { ...base, id: "d", status: "completed", numbers: ["1", "2", "3", "4"] },
      { ...base, id: "e", status: "failed", numbers: ["1", "2", "3", "4", "5"] },
    ]);
    // 3 + 2 + 1 das ativas; concluída e falhada NÃO entram na fila
    expect(r.contatos).toBe(6);
  });

  it("contatos de campanhas pausadas contam à parte, não na fila", () => {
    const r = resumoEnvios([
      { ...base, id: "a", status: "paused", numbers: ["1", "2", "3", "4"] },
      { ...base, id: "b", status: "running", numbers: ["1"] },
    ]);
    expect(r.contatos).toBe(1);
    expect(r.contatosPausadas).toBe(4);
  });

  it("sem WhatsApp sai das falhas de envio e fora da taxa", () => {
    // 50 enviadas, 50 falhas brutas — mas 40 eram número inexistente:
    // a taxa mede o envio: 50 / (50 + 10) = 83%
    const r = resumoEnvios([{ ...base, sent: 50, failed: 50 }], 40);
    expect(r.semWhatsApp).toBe(40);
    expect(r.falhasEnvio).toBe(10);
    expect(r.tentativas).toBe(60);
    expect(r.taxa).toBe(83);
  });

  it("sem o total de logs, semWhatsApp é 0 e a taxa é a antiga", () => {
    const r = resumoEnvios([{ ...base, sent: 30, failed: 70 }]);
    expect(r.semWhatsApp).toBe(0);
    expect(r.falhasEnvio).toBe(70);
    expect(r.taxa).toBe(30);
  });

  it("semWhatsApp maior que as falhas brutas é cortado (nunca negativar)", () => {
    const r = resumoEnvios([{ ...base, sent: 10, failed: 5 }], 99);
    expect(r.semWhatsApp).toBe(5);
    expect(r.falhasEnvio).toBe(0);
    expect(r.taxa).toBe(100);
  });

  it("reconciliação 12/12/2026: os números reais do banco", () => {
    // 153 campanhas: Σsent 1.687, Σfailed 3.071, 1.545 pares sem WhatsApp
    const r = resumoEnvios(
      [
        { ...base, id: "a", status: "completed", sent: 1687, failed: 3071, numbers: [] },
        { ...base, id: "b", status: "paused", sent: 0, failed: 0, numbers: Array(191).fill("x") },
      ],
      1545,
    );
    expect(r.enviadas).toBe(1687);
    expect(r.falhasEnvio).toBe(1526);
    expect(r.taxa).toBe(53);
    expect(r.contatos).toBe(0);
    expect(r.contatosPausadas).toBe(191);
  });

  it("sem campanha nenhuma → zeros", () => {
    expect(resumoEnvios([])).toMatchObject({
      enviadas: 0,
      falhas: 0,
      semWhatsApp: 0,
      falhasEnvio: 0,
      taxa: 0,
      emAndamento: 0,
      contatos: 0,
      contatosPausadas: 0,
    });
  });
});
