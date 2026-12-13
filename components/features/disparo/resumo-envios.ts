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

import {
  disparoCorrespondeFiltros,
  filtrosDisparosAtivos,
  type FiltrosDisparos,
} from "@/lib/disparo/filtros-disparos";

export interface CampanhaEnvio {
  id?: string;
  name?: string;
  status?: string | null;
  sent?: number | null;
  failed?: number | null;
  numbers?: string[] | null;
  createdAt?: string | null;
  /** campos do filtro da Visão Geral (barra de filtros, 13/12) */
  tipo?: string | null;
  instancia?: string | null;
  created_at?: string | null;
  /** nome do grupo/campanha-mãe, para a busca casar pelo grupo também */
  nomeGrupo?: string | null;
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

/**
 * RECORTE DA BARRA DE FILTROS DA VISÃO GERAL (13/12/2026, complemento
 * pedido pelo João às 11:19) — quais campanhas do Painel entram nos
 * números com a barra ativa. A regra é a MESMA da aba Disparos
 * (`disparoCorrespondeFiltros`, de lib/disparo/filtros-disparos): tipo,
 * status normalizado, sessão, período e busca, em AND. Aqui cada linha
 * de bulk_campaigns É um disparo (na aba Disparos ela aparece agrupada;
 * no Painel ela é plana), então o "grupo" da busca é o nome da
 * campanha-mãe (campanha.nome), quando existe.
 *
 * REGRA DE OURO: sem filtro ativo, devolve a lista INTACTA (a mesma
 * referência) — os números do painel são exatamente os de sempre.
 */
export function campanhasDoRecorte<T extends CampanhaEnvio>(
  campanhas: T[],
  filtros: FiltrosDisparos,
  agora: Date = new Date(),
): T[] {
  const lista = campanhas || [];
  if (!filtrosDisparosAtivos(filtros)) return lista;
  return lista.filter((c) =>
    disparoCorrespondeFiltros(
      {
        tipo: c.tipo,
        status: c.status,
        instancia: c.instancia,
        created_at: c.created_at ?? c.createdAt,
        name: c.name,
      },
      c.nomeGrupo || "",
      filtros,
      agora,
    ),
  );
}

/**
 * Pares (campanha, telefone) "sem WhatsApp" DENTRO do recorte: a
 * consulta de pares do Painel já traz o campaign_id embutido na chave
 * "campaign_id|telefone" — basta contar os pares cuja campanha está
 * no conjunto. `idsRecorte === null` = sem recorte (conta todos, o
 * comportamento de sempre).
 */
export function contarSemWhatsApp(
  pares: ReadonlySet<string>,
  idsRecorte: ReadonlySet<string> | null,
): number {
  if (!idsRecorte) return pares.size;
  let total = 0;
  pares.forEach((chave) => {
    const sep = chave.indexOf("|");
    const campaignId = sep === -1 ? chave : chave.slice(0, sep);
    if (idsRecorte.has(campaignId)) total++;
  });
  return total;
}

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
