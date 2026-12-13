/**
 * SUCESSO POR HORÁRIO (13/12/2026, pedido do João) — "em qual horário
 * do dia os disparos rendem mais?". Agregação PURA e testável; a rota
 * /api/disparo/sucesso-horario busca as linhas e o componente só exibe.
 *
 * DEFINIÇÕES (a unidade é o CONTATO, a mesma do Painel de Envios e da
 * cota diária do worker — `contar_contatos_enviados`):
 *
 * - Fonte dos envios: `disparo_logs`. Um contato é um par
 *   (campaign_id, contact_phone). Passo de envio = linha com
 *   step_type != 'check' (o passo 'check' é a checagem de existência do
 *   número, não envio; step_type ausente, dos logs antigos, conta como
 *   passo). Status 'ok' = sucesso; 'err' e o legado 'falha' = erro.
 * - SEM WHATSAPP: par com erro definitivo — linha 'err' com
 *   step_type='check' OU detail começando com "Sem WhatsApp" (a MESMA
 *   regra de `ehFalhaDefinitivaLog`/rota de reenvio). O par sai da
 *   conta inteira: não é enviado nem falha de envio — é problema da
 *   lista, não do horário (definição do Painel de Envios).
 * - ENVIADO: par com pelo menos um passo ok e NENHUM passo com erro
 *   (um passo que falhou no meio quebra a sequência — o contato contou
 *   como `failed` na campanha). FALHA DE ENVIO: par com pelo menos um
 *   passo com erro (e sem erro definitivo).
 * - HORA do contato: a hora (America/Sao_Paulo) do PRIMEIRO passo dele
 *   — os passos de um contato saem em sequência, a segundos de
 *   distância; a hora do primeiro é a hora do disparo para ele.
 * - TAXA DE SUCESSO da hora = enviados / (enviados + falhas de envio).
 * - LIDO: contato ENVIADO com pelo menos um passo com ack >= read
 *   (read|played — ranks de lib/waha-webhook.ts; o ack chega pelo
 *   webhook na própria linha do log, migration 110; logs anteriores a
 *   ela não têm ack e nunca contam como lidos).
 * - RESPOSTA atribuída: nas conversas do atendimento
 *   (atendimento_mensagens), uma mensagem de DISPARO (origem='disparo',
 *   gravada pelo worker desde a Fase 1 do Atendimento) é a âncora; a
 *   PRIMEIRA mensagem do cliente (remetente='cliente') do mesmo
 *   telefone em até 24h depois da âncora conta UMA resposta, na hora
 *   (SP) da âncora — a hora do ENVIO que a gerou. Resposta fora da
 *   janela, sem âncora antes, ou a segunda resposta à mesma âncora não
 *   contam. O agrupamento é pelo TELEFONE (não pelo atendimento): a
 *   rota resolve cada mensagem para a chave canônica do telefone
 *   (`chaveTelefone`), juntando os fios da mesma pessoa.
 *
 * MELHOR HORÁRIO: entre as horas com volume mínimo de envios —
 * max(10, 5% do total de enviados), para uma hora com 2 envios e 1
 * resposta não vencer horas com centenas de envios — vence a MAIOR
 * TAXA DE RESPOSTA (respostas/enviados); desempate pela taxa de
 * sucesso, depois pelo volume de enviados. Se nenhuma hora alcança o
 * volume mínimo (base pequena), vence a hora com mais enviados
 * (desempate: taxa de sucesso). Sem envios, não há melhor horário.
 */
import { telefoneInternacional } from "@/lib/telefone";

export interface LogDisparoHorario {
  campaign_id?: string | null;
  contact_phone?: string | null;
  status?: string | null;
  step_type?: string | null;
  detail?: string | null;
  ack_status?: string | null;
  created_at?: string | null;
}

export interface MensagemFioHorario {
  /** chave canônica do telefone (ver `chaveTelefone`) */
  telefone: string;
  remetente?: string | null;
  origem?: string | null;
  created_at?: string | null;
  /** campanha do disparo âncora (migration 113) — usado pelo recorte
   *  da Visão Geral para só contar respostas dos disparos filtrados */
  campaign_id?: string | null;
}

export interface LinhaHorario {
  hora: number;
  enviados: number;
  falhasEnvio: number;
  /** enviados + falhasEnvio (o denominador da taxa) */
  tentativas: number;
  /** % inteira, como no Painel de Envios */
  taxaSucesso: number;
  lidos: number;
  respostas: number;
  /** % com 1 casa (resposta é rara; inteiro mostraria 0% quase sempre) */
  taxaResposta: number;
}

export interface ResultadoSucessoHorario {
  /** só as horas com movimento (tentativas > 0 ou respostas > 0), por hora */
  linhas: LinhaHorario[];
  melhorHora: number | null;
  totalEnviados: number;
  totalRespostas: number;
  /** created_at mais antigo entre os logs considerados (a base da métrica) */
  baseDesde: string | null;
}

const FUSO = "America/Sao_Paulo";
const JANELA_RESPOSTA_MS = 24 * 60 * 60 * 1000;

const fmtHora = new Intl.DateTimeFormat("en-US", {
  timeZone: FUSO,
  hour: "numeric",
  hourCycle: "h23",
});

/** Hora do dia (0–23) de um instante, no fuso de America/Sao_Paulo. */
export function horaEmSaoPaulo(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const h = Number(fmtHora.format(d));
  return Number.isFinite(h) ? h % 24 : null;
}

/**
 * Chave canônica do telefone para juntar os fios da mesma pessoa:
 * DDD + os 8 últimos dígitos do número nacional. O formato antigo de
 * 8 dígitos (62 8273-5286) e o atual de 9 (62 98273-5286) viram a
 * mesma chave — no plano brasileiro os 8 últimos dígitos SÃO o número
 * do assinante; o 9 é prefixo uniforme da migração. Telefones curtos
 * demais (sem DDD+número) usam os dígitos normalizados como estão.
 */
export function chaveTelefone(telefone?: string | null): string {
  const intl = telefoneInternacional(telefone || "");
  if (!intl) return "";
  const nacional =
    intl.startsWith("55") && (intl.length === 12 || intl.length === 13)
      ? intl.slice(2)
      : intl;
  if (nacional.length < 10) return nacional;
  return nacional.slice(0, 2) + nacional.slice(-8);
}

/** Ranks do ack do WAHA — espelham `rankAck` de lib/waha-webhook.ts. */
const RANK_ACK: Record<string, number> = {
  error: -1,
  pending: 0,
  server: 1,
  device: 2,
  read: 3,
  played: 4,
};

function ackLido(ack?: string | null): boolean {
  if (!ack) return false;
  return (RANK_ACK[String(ack).toLowerCase()] ?? -2) >= RANK_ACK.read;
}

/**
 * Erro definitivo de existência ("sem WhatsApp")? MESMA regra de
 * `ehFalhaDefinitivaLog` (campanhas-conteudo) e da rota de reenvio:
 * step_type='check' ou o detail começando com "Sem WhatsApp".
 */
function ehSemWhatsApp(log: LogDisparoHorario): boolean {
  if (log?.step_type === "check") return true;
  const detail = String(log?.detail || "").trim().toLowerCase();
  return detail.startsWith("sem whatsapp");
}

const ehOk = (s?: string | null) => s === "ok";
const ehErro = (s?: string | null) => s === "err" || s === "falha";

interface ParContato {
  semWhatsApp: boolean;
  temOk: boolean;
  temErro: boolean;
  lido: boolean;
  primeiroPassoEm: string | null;
}

/** Agrupa os logs por contato e classifica cada par (ver cabeçalho). */
function classificarPares(logs: LogDisparoHorario[]): Map<string, ParContato> {
  const pares = new Map<string, ParContato>();
  for (const log of logs || []) {
    if (!ehOk(log?.status) && !ehErro(log?.status)) continue;
    const tel = String(log.contact_phone || "").replace(/\D/g, "");
    const chave = `${log.campaign_id || ""}|${tel}`;
    const par =
      pares.get(chave) ||
      ({ semWhatsApp: false, temOk: false, temErro: false, lido: false, primeiroPassoEm: null } as ParContato);
    if (ehErro(log.status) && ehSemWhatsApp(log)) par.semWhatsApp = true;
    if (log.step_type !== "check") {
      if (ehOk(log.status)) par.temOk = true;
      if (ehErro(log.status)) par.temErro = true;
      if (ackLido(log.ack_status)) par.lido = true;
      if (
        log.created_at &&
        (!par.primeiroPassoEm || log.created_at < par.primeiroPassoEm)
      ) {
        par.primeiroPassoEm = log.created_at;
      }
    }
    pares.set(chave, par);
  }
  return pares;
}

/**
 * Respostas atribuídas por hora do envio âncora (ver cabeçalho):
 * devolve o mapa hora → nº de respostas e o total.
 *
 * RECORTE (complemento 13/12): com `campanhasPermitidas`, só conta a
 * resposta cuja ÂNCORA pertence ao conjunto — mas a âncora de fora do
 * conjunto continua OCUPANDO o lugar de âncora: a resposta do cliente
 * foi para aquele disparo, não para um disparo anterior do conjunto
 * (sem o conjunto, toda âncora conta — comportamento original).
 */
export function atribuirRespostas(
  mensagens: MensagemFioHorario[],
  campanhasPermitidas?: ReadonlySet<string>,
): { porHora: Map<number, number>; total: number } {
  const porTelefone = new Map<string, MensagemFioHorario[]>();
  for (const m of mensagens || []) {
    if (!m?.telefone || !m?.created_at) continue;
    const lista = porTelefone.get(m.telefone) || [];
    lista.push(m);
    porTelefone.set(m.telefone, lista);
  }
  const porHora = new Map<number, number>();
  let total = 0;
  for (const lista of Array.from(porTelefone.values())) {
    const ordenadas = [...lista].sort((a, b) =>
      String(a.created_at).localeCompare(String(b.created_at)),
    );
    let ancora: MensagemFioHorario | null = null;
    let ancoraConta = false;
    for (const m of ordenadas) {
      if (m.origem === "disparo") {
        ancora = m;
        ancoraConta =
          !campanhasPermitidas ||
          (m.campaign_id != null && campanhasPermitidas.has(m.campaign_id));
        continue;
      }
      if (m.remetente !== "cliente" || !ancora) continue;
      const delta =
        new Date(m.created_at!).getTime() - new Date(ancora.created_at!).getTime();
      if (ancoraConta && delta >= 0 && delta <= JANELA_RESPOSTA_MS) {
        const hora = horaEmSaoPaulo(ancora.created_at);
        if (hora !== null) {
          porHora.set(hora, (porHora.get(hora) || 0) + 1);
          total++;
        }
      }
      // Consumida ou vencida: a próxima resposta precisa de uma nova
      // âncora (um cliente falando duas vezes seguidas conta uma).
      ancora = null;
      ancoraConta = false;
    }
  }
  return { porHora, total };
}

/** Volume mínimo de envios para uma hora disputar "melhor horário". */
export function volumeMinimoMelhorHora(totalEnviados: number): number {
  return Math.max(10, Math.ceil(totalEnviados * 0.05));
}

/**
 * CONTROLES DE EXIBIÇÃO DO BLOCO (13/12/2026, complemento pedido pelo
 * João às 11:19: "ordenar as horas e filtrar por taxa de sucesso,
 * quantidades e etc"). ORDENAÇÃO e CORTE abaixo são SÓ de exibição:
 * operam sobre as linhas já agregadas e NÃO mudam o `melhorHora` —
 * a estrela continua vindo do critério documentado no cabeçalho
 * deste arquivo, calculado sobre o conjunto inteiro que a rota
 * devolveu (já recortado pela barra de filtros da Visão Geral).
 */
export type OrdenacaoHorario = "hora" | "sucesso" | "enviados" | "respostas";

export interface CorteHorario {
  /** taxa de sucesso mínima (%), 0 = sem corte */
  sucessoMin: number;
  /** enviados mínimos, 0 = sem corte */
  enviosMin: number;
}

export const CORTE_HORARIO_INICIAL: CorteHorario = { sucessoMin: 0, enviosMin: 0 };

/**
 * Ordena as linhas para exibição. 'hora' (padrão) é a ordem cronológica
 * que a agregação já devolve. Nos demais critérios o maior vem primeiro
 * e o desempate é pela hora (estável e previsível). Não muta a entrada.
 */
export function ordenarLinhasHorario(
  linhas: LinhaHorario[],
  ordenacao: OrdenacaoHorario,
): LinhaHorario[] {
  const copia = [...(linhas || [])];
  if (ordenacao === "sucesso") {
    copia.sort((a, b) => b.taxaSucesso - a.taxaSucesso || a.hora - b.hora);
  } else if (ordenacao === "enviados") {
    copia.sort((a, b) => b.enviados - a.enviados || a.hora - b.hora);
  } else if (ordenacao === "respostas") {
    copia.sort((a, b) => b.respostas - a.respostas || a.hora - b.hora);
  } else {
    copia.sort((a, b) => a.hora - b.hora);
  }
  return copia;
}

/**
 * Corte de exibição: esconde as horas abaixo do sucesso mínimo OU
 * abaixo do mínimo de enviados (os dois cortes combinam em AND).
 * Devolve também quantas ficaram escondidas, para a tela avisar.
 * NÃO mexe no melhorHora (ver cabeçalho da seção).
 */
export function aplicarCorteHorario(
  linhas: LinhaHorario[],
  corte: CorteHorario,
): { visiveis: LinhaHorario[]; escondidas: number } {
  const lista = linhas || [];
  const visiveis = lista.filter(
    (l) => l.taxaSucesso >= corte.sucessoMin && l.enviados >= corte.enviosMin,
  );
  return { visiveis, escondidas: lista.length - visiveis.length };
}

export function agregarSucessoPorHorario(
  logs: LogDisparoHorario[],
  mensagens: MensagemFioHorario[],
  opcoes?: { campanhasPermitidas?: ReadonlySet<string> },
): ResultadoSucessoHorario {
  const pares = classificarPares(logs || []);
  const porHora = new Map<
    number,
    { enviados: number; falhasEnvio: number; lidos: number }
  >();
  let totalEnviados = 0;
  let baseDesde: string | null = null;
  for (const log of logs || []) {
    if (
      log?.created_at &&
      (ehOk(log.status) || ehErro(log.status)) &&
      (!baseDesde || log.created_at < baseDesde)
    ) {
      baseDesde = log.created_at;
    }
  }
  for (const par of Array.from(pares.values())) {
    if (par.semWhatsApp) continue;
    const hora = horaEmSaoPaulo(par.primeiroPassoEm);
    if (hora === null) continue;
    const acc = porHora.get(hora) || { enviados: 0, falhasEnvio: 0, lidos: 0 };
    if (par.temOk && !par.temErro) {
      acc.enviados++;
      totalEnviados++;
      if (par.lido) acc.lidos++;
    } else if (par.temErro) {
      acc.falhasEnvio++;
    }
    porHora.set(hora, acc);
  }

  const resp = atribuirRespostas(mensagens || [], opcoes?.campanhasPermitidas);
  const horas = new Set<number>([...Array.from(porHora.keys()), ...Array.from(resp.porHora.keys())]);
  const linhas: LinhaHorario[] = Array.from(horas)
    .sort((a, b) => a - b)
    .map((hora) => {
      const acc = porHora.get(hora) || { enviados: 0, falhasEnvio: 0, lidos: 0 };
      const respostas = resp.porHora.get(hora) || 0;
      const tentativas = acc.enviados + acc.falhasEnvio;
      return {
        hora,
        enviados: acc.enviados,
        falhasEnvio: acc.falhasEnvio,
        tentativas,
        taxaSucesso:
          tentativas > 0 ? Math.round((acc.enviados / tentativas) * 100) : 0,
        lidos: acc.lidos,
        respostas,
        taxaResposta:
          acc.enviados > 0
            ? Math.round((respostas / acc.enviados) * 1000) / 10
            : 0,
      };
    });

  // Melhor horário (critério no cabeçalho).
  let melhorHora: number | null = null;
  if (totalEnviados > 0) {
    const piso = volumeMinimoMelhorHora(totalEnviados);
    const candidatas = linhas.filter((l) => l.enviados >= piso);
    const pool = candidatas.length > 0 ? candidatas : linhas;
    const chave = (l: LinhaHorario) =>
      candidatas.length > 0
        ? [l.taxaResposta, l.taxaSucesso, l.enviados]
        : [l.enviados, l.taxaSucesso, l.taxaResposta];
    let melhor: LinhaHorario | null = null;
    for (const l of pool) {
      if (l.enviados === 0) continue;
      if (!melhor) {
        melhor = l;
        continue;
      }
      const a = chave(l);
      const b = chave(melhor);
      if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) || (a[0] === b[0] && a[1] === b[1] && a[2] > b[2])) {
        melhor = l;
      }
    }
    melhorHora = melhor ? melhor.hora : null;
  }

  return {
    linhas,
    melhorHora,
    totalEnviados,
    totalRespostas: resp.total,
    baseDesde,
  };
}
