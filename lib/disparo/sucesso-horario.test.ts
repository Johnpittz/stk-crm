/**
 * SUCESSO POR HORÁRIO (13/12/2026) — agregação pura da métrica
 * "em qual horário do dia os disparos rendem mais".
 *
 * Cobre: agrupamento por hora em America/Sao_Paulo, a unidade CONTATO
 * (todos os passos ok), a exclusão dos sem-WhatsApp do denominador,
 * lidos por ack, a atribuição de resposta em até 24h (e fora dela) e
 * o critério do melhor horário com volume mínimo.
 */
import { describe, it, expect } from "vitest";
import {
  agregarSucessoPorHorario,
  atribuirRespostas,
  chaveTelefone,
  horaEmSaoPaulo,
  volumeMinimoMelhorHora,
  type LogDisparoHorario,
  type MensagemFioHorario,
} from "./sucesso-horario";

// 13:00Z = 10h em SP (UTC-3); 14:00Z = 11h; 18:00Z = 15h; 02:30Z = 23h30 do dia anterior.
const log = (over: Partial<LogDisparoHorario> = {}): LogDisparoHorario => ({
  campaign_id: "c1",
  contact_phone: "5562999990001",
  status: "ok",
  step_type: "text",
  detail: null,
  ack_status: null,
  created_at: "2026-12-10T13:00:00.000Z",
  ...over,
});

const msg = (over: Partial<MensagemFioHorario> = {}): MensagemFioHorario => ({
  telefone: "tel-a",
  remetente: "vendedor",
  origem: "disparo",
  created_at: "2026-12-12T13:00:00.000Z", // 10h SP
  ...over,
});

describe("horaEmSaoPaulo", () => {
  it("converte UTC para a hora de São Paulo", () => {
    expect(horaEmSaoPaulo("2026-12-10T13:30:00.000Z")).toBe(10);
    expect(horaEmSaoPaulo("2026-12-10T02:30:00.000Z")).toBe(23);
    expect(horaEmSaoPaulo("2026-12-10T03:00:00.000Z")).toBe(0);
  });
  it("inválido ou ausente vira null", () => {
    expect(horaEmSaoPaulo(null)).toBeNull();
    expect(horaEmSaoPaulo("não é data")).toBeNull();
  });
});

describe("chaveTelefone — junta os formatos da mesma linha", () => {
  it("9 dígitos e 8 dígitos (pré-migração) viram a mesma chave", () => {
    expect(chaveTelefone("5562982735286")).toBe(chaveTelefone("556282735286"));
    expect(chaveTelefone("(62) 98273-5286")).toBe(chaveTelefone("556282735286"));
  });
  it("DDDs diferentes não se juntam; vazio vira ''", () => {
    expect(chaveTelefone("5511982735286")).not.toBe(chaveTelefone("5562982735286"));
    expect(chaveTelefone("")).toBe("");
    expect(chaveTelefone(null)).toBe("");
  });
});

describe("agregarSucessoPorHorario — unidade contato", () => {
  it("contato com todos os passos ok conta UMA vez, na hora do primeiro passo", () => {
    const r = agregarSucessoPorHorario(
      [
        log({ step_type: "text", created_at: "2026-12-10T13:00:00.000Z" }),
        log({ step_type: "image", created_at: "2026-12-10T13:01:00.000Z" }),
      ],
      [],
    );
    expect(r.totalEnviados).toBe(1);
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0]).toMatchObject({ hora: 10, enviados: 1, falhasEnvio: 0, taxaSucesso: 100 });
    expect(r.baseDesde).toBe("2026-12-10T13:00:00.000Z");
  });

  it("um passo com erro no meio quebra a sequência: vira falha de envio", () => {
    const r = agregarSucessoPorHorario(
      [
        log({ step_type: "text", status: "ok" }),
        log({ step_type: "image", status: "err", detail: "timeout" }),
      ],
      [],
    );
    expect(r.totalEnviados).toBe(0);
    expect(r.linhas[0]).toMatchObject({ hora: 10, enviados: 0, falhasEnvio: 1, taxaSucesso: 0 });
  });

  it("sem WhatsApp (check) sai da conta inteira — nem enviado, nem falha", () => {
    const r = agregarSucessoPorHorario(
      [
        log({ contact_phone: "5562999990002", status: "err", step_type: "check", detail: "Sem WhatsApp" }),
        log({ contact_phone: "5562999990003", status: "ok" }),
      ],
      [],
    );
    expect(r.totalEnviados).toBe(1);
    expect(r.linhas[0]).toMatchObject({ enviados: 1, falhasEnvio: 0, taxaSucesso: 100 });
  });

  it("erro definitivo pelo detail ('Sem WhatsApp') também exclui o par", () => {
    const r = agregarSucessoPorHorario(
      [log({ status: "err", step_type: "text", detail: "Sem WhatsApp: número não existe" })],
      [],
    );
    expect(r.linhas).toHaveLength(0);
    expect(r.totalEnviados).toBe(0);
  });

  it("par com erro definitivo E passos ok é excluído (sem-WhatsApp vence)", () => {
    const r = agregarSucessoPorHorario(
      [
        log({ status: "ok", step_type: "text" }),
        log({ status: "err", step_type: "check" }),
      ],
      [],
    );
    expect(r.linhas).toHaveLength(0);
  });

  it("status legado 'falha' conta como erro; step_type ausente conta como passo", () => {
    const r = agregarSucessoPorHorario(
      [
        log({ contact_phone: "5562999990002", status: "falha", step_type: null }),
        log({ contact_phone: "5562999990003", status: "ok", step_type: null }),
      ],
      [],
    );
    expect(r.linhas[0]).toMatchObject({ enviados: 1, falhasEnvio: 1, taxaSucesso: 50 });
  });

  it("taxa de sucesso exclui os sem-WhatsApp do denominador", () => {
    const logs: LogDisparoHorario[] = [];
    // 3 enviados + 1 falha de envio + 4 sem WhatsApp → taxa 75% (não 37,5%)
    for (let i = 0; i < 3; i++) logs.push(log({ contact_phone: `556299999001${i}` }));
    logs.push(log({ contact_phone: "5562999990020", status: "err", detail: "rede caiu" }));
    for (let i = 0; i < 4; i++) {
      logs.push(log({ contact_phone: `556299999003${i}`, status: "err", step_type: "check" }));
    }
    const r = agregarSucessoPorHorario(logs, []);
    expect(r.linhas[0]).toMatchObject({ enviados: 3, falhasEnvio: 1, tentativas: 4, taxaSucesso: 75 });
  });

  it("lidos: só contato enviado e com algum passo com ack >= read", () => {
    const r = agregarSucessoPorHorario(
      [
        log({ contact_phone: "5562999990002", ack_status: "read" }),
        log({ contact_phone: "5562999990003", ack_status: "played" }),
        log({ contact_phone: "5562999990004", ack_status: "device" }),
        log({ contact_phone: "5562999990005", ack_status: null }),
        // falhou mas "leu" — não conta (lido é de quem foi enviado)
        log({ contact_phone: "5562999990006", status: "err", detail: "x", ack_status: "read" }),
      ],
      [],
    );
    expect(r.linhas[0]).toMatchObject({ enviados: 4, lidos: 2 });
  });

  it("sem logs: sem linhas, sem melhor horário", () => {
    const r = agregarSucessoPorHorario([], []);
    expect(r.linhas).toEqual([]);
    expect(r.melhorHora).toBeNull();
    expect(r.baseDesde).toBeNull();
  });
});

describe("atribuirRespostas — janela de 24h após o disparo", () => {
  it("resposta em até 24h conta na hora do ENVIO âncora", () => {
    const { porHora, total } = atribuirRespostas([
      msg({ origem: "disparo", remetente: "vendedor", created_at: "2026-12-12T13:00:00.000Z" }), // 10h SP
      msg({ origem: "webhook", remetente: "cliente", created_at: "2026-12-12T15:30:00.000Z" }),
    ]);
    expect(total).toBe(1);
    expect(porHora.get(10)).toBe(1);
  });

  it("exatamente 24h conta; 24h01 não conta", () => {
    const dentro = atribuirRespostas([
      msg({ created_at: "2026-12-12T13:00:00.000Z" }),
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-13T13:00:00.000Z" }),
    ]);
    expect(dentro.total).toBe(1);
    const fora = atribuirRespostas([
      msg({ created_at: "2026-12-12T13:00:00.000Z" }),
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-13T13:01:00.000Z" }),
    ]);
    expect(fora.total).toBe(0);
  });

  it("resposta ANTES de qualquer disparo não conta; vendedor não conta", () => {
    const { total } = atribuirRespostas([
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-12T12:00:00.000Z" }),
      msg({ created_at: "2026-12-12T13:00:00.000Z" }),
      msg({ remetente: "vendedor", origem: "webhook", created_at: "2026-12-12T14:00:00.000Z" }),
    ]);
    expect(total).toBe(0);
  });

  it("cliente falando duas vezes seguidas conta UMA; novo disparo reabre a contagem", () => {
    const { total } = atribuirRespostas([
      msg({ created_at: "2026-12-12T13:00:00.000Z" }),
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-12T14:00:00.000Z" }),
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-12T14:05:00.000Z" }),
      msg({ created_at: "2026-12-12T18:00:00.000Z" }),
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-12T19:00:00.000Z" }),
    ]);
    expect(total).toBe(2);
  });

  it("telefones diferentes não se misturam", () => {
    const { total } = atribuirRespostas([
      msg({ telefone: "tel-a", created_at: "2026-12-12T13:00:00.000Z" }),
      msg({ telefone: "tel-b", remetente: "cliente", origem: "webhook", created_at: "2026-12-12T14:00:00.000Z" }),
    ]);
    expect(total).toBe(0);
  });

  it("mensagem orgânica (webhook) do vendedor NÃO é âncora", () => {
    const { total } = atribuirRespostas([
      msg({ origem: "webhook", remetente: "vendedor", created_at: "2026-12-12T13:00:00.000Z" }),
      msg({ remetente: "cliente", origem: "webhook", created_at: "2026-12-12T14:00:00.000Z" }),
    ]);
    expect(total).toBe(0);
  });
});

describe("melhor horário — taxa de resposta com volume mínimo", () => {
  /** n contatos enviados na hora UTC `horaUtc` (telefones distintos). */
  function enviadosNaHora(horaUtc: number, n: number, base: number): LogDisparoHorario[] {
    const out: LogDisparoHorario[] = [];
    for (let i = 0; i < n; i++) {
      out.push(
        log({
          contact_phone: `5562${base}${String(i).padStart(4, "0")}`,
          created_at: `2026-12-10T${String(horaUtc).padStart(2, "0")}:00:00.000Z`,
        }),
      );
    }
    return out;
  }
  /** respostas atribuídas a disparos da hora UTC dada (1 por telefone). */
  function respostasNaHora(horaUtc: number, n: number, base: number): MensagemFioHorario[] {
    const out: MensagemFioHorario[] = [];
    for (let i = 0; i < n; i++) {
      const tel = `tel-${base}-${i}`;
      out.push(msg({ telefone: tel, created_at: `2026-12-12T${String(horaUtc).padStart(2, "0")}:00:00.000Z` }));
      out.push(
        msg({
          telefone: tel,
          remetente: "cliente",
          origem: "webhook",
          created_at: `2026-12-12T${String(horaUtc).padStart(2, "0")}:30:00.000Z`,
        }),
      );
    }
    return out;
  }

  it("volumeMinimoMelhorHora: 5% do total, nunca menos que 10", () => {
    expect(volumeMinimoMelhorHora(100)).toBe(10);
    expect(volumeMinimoMelhorHora(1000)).toBe(50);
    expect(volumeMinimoMelhorHora(0)).toBe(10);
  });

  it("hora pequena com taxa alta NÃO vence hora grande acima do piso", () => {
    // 10h SP (13Z): 100 envios, 5 respostas (5%). 15h SP (18Z): 4 envios, 1 resposta (25%) — abaixo do piso.
    const logs = [...enviadosNaHora(13, 100, 1000), ...enviadosNaHora(18, 4, 2000)];
    const msgs = [...respostasNaHora(13, 5, 3000), ...respostasNaHora(18, 1, 4000)];
    const r = agregarSucessoPorHorario(logs, msgs);
    expect(r.melhorHora).toBe(10);
  });

  it("entre horas acima do piso, vence a maior taxa de resposta", () => {
    // 10h SP: 100 envios, 5 respostas (5%). 11h SP (14Z): 20 envios, 4 respostas (20%).
    const logs = [...enviadosNaHora(13, 100, 1000), ...enviadosNaHora(14, 20, 2000)];
    const msgs = [...respostasNaHora(13, 5, 3000), ...respostasNaHora(14, 4, 4000)];
    const r = agregarSucessoPorHorario(logs, msgs);
    expect(r.melhorHora).toBe(11);
  });

  it("base pequena (ninguém acima do piso): vence a hora com mais envios", () => {
    const logs = [...enviadosNaHora(13, 3, 1000), ...enviadosNaHora(14, 6, 2000)];
    const r = agregarSucessoPorHorario(logs, []);
    expect(r.melhorHora).toBe(11);
  });
});
