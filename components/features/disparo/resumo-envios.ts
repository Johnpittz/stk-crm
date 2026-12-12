/**
 * 19/10 (pedido do João) — o card "Campanhas" da tela de Disparo vira um
 * PAINEL DE ENVIOS: agregado com os números certos (enviados, falhas,
 * taxa, em andamento) no formato de dashboard. Puro e testável.
 *
 * 12/12/2026 — CORREÇÃO DOS NÚMEROS (auditoria contra o banco real):
 * o painel somava fielmente as colunas, mas três definições estavam
 * erradas. Definições oficiais de cada indicador a partir daqui:
 *
 * - enviadas ("Mensagens enviadas") = Σ bulk_campaigns.sent — contatos
 *   que receberam TODOS os passos (o worker conta por contato).
 * - falhas (brutas) = Σ bulk_campaigns.failed — contatos que NÃO
 *   receberam, por qualquer motivo (sem WhatsApp, erro de passo,
 *   entrada inválida na lista). Mantida no retorno para reconciliação.
 * - semWhatsApp = nº de pares (campanha, telefone) com log em
 *   disparo_logs de status='err' e step_type='check' — o worker grava
 *   esse log quando o número não existe no WhatsApp, ANTES de qualquer
 *   passo de envio. É problema da LISTA, não do envio. (Os logs antigos
 *   com status='falha', vocabulário de uma versão anterior do worker,
 *   não têm nenhuma linha 'check' — nada se perde nesta definição.)
 * - falhasEnvio ("Falhas de envio") = falhas brutas − semWhatsApp.
 * - taxa ("Taxa de sucesso") = enviadas / (enviadas + falhasEnvio) —
 *   mede o ENVIO; número sem WhatsApp não entra mais na conta (antes a
 *   taxa era 35% punindo a operação pela qualidade das listas).
 * - contatos ("contatos na fila") = Σ numbers.length SÓ das campanhas
 *   ativas (running/processing/agendada/pending). Antes somava TODAS
 *   as campanhas (5.019 nas 153 existentes; a fila real era 0).
 * - contatosPausadas = Σ numbers.length das campanhas 'paused' —
 *   exibido à parte ("em campanhas pausadas"), porque pausada não é
 *   fila: só anda quando alguém retoma.
 *
 * Reconciliação com o banco em 12/12/2026 (153 campanhas):
 * enviadas 1.687 · falhas brutas 3.071 · semWhatsApp 1.545 (1.553
 * linhas de log 'check', 1.545 pares distintos) · falhasEnvio 1.526 ·
 * taxa 35% → 53% · contatos na fila 5.019 → 0 · pausadas 191.
 */

export interface CampanhaEnvio {
  id?: string;
  name?: string;
  status?: string | null;
  sent?: number | null;
  failed?: number | null;
  numbers?: string[] | null;
  createdAt?: string | null;
}

export interface ResumoEnvios {
  /** mensagens entregues com sucesso (soma de todos os envios) */
  enviadas: number;
  /** falhas brutas: Σ failed das campanhas (qualquer motivo) */
  falhas: number;
  /** contatos cujo número não existe no WhatsApp (logs 'check') */
  semWhatsApp: number;
  /** falhas de envio de verdade: falhas brutas − semWhatsApp */
  falhasEnvio: number;
  /** enviadas + falhasEnvio = tentativas de envio reais */
  tentativas: number;
  /** % de sucesso do envio arredondada (0 quando ainda não tentou nada) */
  taxa: number;
  emAndamento: number;
  concluidas: number;
  falharamCampanha: number;
  pendentes: number;
  totalCampanhas: number;
  /** contatos na fila: só campanhas ativas (ver cabeçalho) */
  contatos: number;
  /** contatos parados em campanhas pausadas (exibido à parte) */
  contatosPausadas: number;
}

/** Status em que a campanha ainda pode enviar: a "fila" de verdade. */
const STATUS_ATIVOS = ["running", "processing", "agendada", "pending"];

export function resumoEnvios(
  campanhas: CampanhaEnvio[],
  semWhatsAppTotal = 0,
): ResumoEnvios {
  const num = (v: unknown): number => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  let enviadas = 0;
  let falhas = 0;
  let emAndamento = 0;
  let concluidas = 0;
  let falharamCampanha = 0;
  let pendentes = 0;
  let contatos = 0;
  let contatosPausadas = 0;

  for (const c of campanhas) {
    enviadas += num(c.sent);
    falhas += num(c.failed);
    const qtd = Array.isArray(c.numbers) ? c.numbers.length : 0;
    if (c.status && STATUS_ATIVOS.includes(c.status)) contatos += qtd;
    if (c.status === "paused") contatosPausadas += qtd;
    if (c.status === "running" || c.status === "processing") emAndamento++;
    else if (c.status === "completed") concluidas++;
    else if (c.status === "failed") falharamCampanha++;
    else if (c.status === "pending") pendentes++;
  }

  // Nunca deixar o "sem WhatsApp" passar das falhas brutas (logs e
  // contadores podem divergir na margem; a separação não pode negativar).
  const semWhatsApp = Math.min(num(semWhatsAppTotal), falhas);
  const falhasEnvio = falhas - semWhatsApp;

  const tentativas = enviadas + falhasEnvio;
  const taxa = tentativas > 0 ? Math.round((enviadas / tentativas) * 100) : 0;

  return {
    enviadas,
    falhas,
    semWhatsApp,
    falhasEnvio,
    tentativas,
    taxa,
    emAndamento,
    concluidas,
    falharamCampanha,
    pendentes,
    totalCampanhas: campanhas.length,
    contatos,
    contatosPausadas,
  };
}
