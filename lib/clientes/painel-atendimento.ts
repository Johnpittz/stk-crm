/**
 * Painel lateral do atendimento — ATENDIMENTO AUTOMÁTICO, Fase 2 (13/12).
 *
 * Funções puras que montam a COLUNA DE CONTEXTO do painel: de onde vêm
 * as linhas do cliente, qual a etapa atual do funil e quais campanhas
 * já dispararam para aquele telefone. Tudo derivado de dados que a
 * ficha já carrega (oportunidades, propostas AXS, pasta de linhas) e
 * das próprias mensagens do fio (origem='disparo' + campaign_id, o
 * selo da Fase 1) — nenhuma fonte nova.
 */
import { LINHAS_PASTA } from "./linhas";

/** Recorte mínimo de uma mensagem do fio para montar "disparos recebidos". */
export interface MensagemDisparo {
  origem?: string | null;
  campaign_id?: string | null;
  created_at: string;
}

export interface DisparoRecebido {
  campaign_id: string | null;
  /** Nome da campanha (bulk_campaigns) ou o rótulo genérico do selo. */
  nome: string;
  /** created_at do passo mais recente daquela campanha neste fio. */
  data: string;
  /** Quantos passos da campanha estão neste fio. */
  passos: number;
}

/**
 * Disparos recebidos por este telefone, a partir das mensagens do
 * próprio fio: agrupa os passos com origem='disparo' por campanha,
 * conta os passos e fica com a data do passo mais recente. Ordena do
 * disparo mais recente para o mais antigo.
 */
export function agruparDisparosRecebidos(
  mensagens: MensagemDisparo[],
  campanhas: Record<string, string>
): DisparoRecebido[] {
  const grupos = new Map<string, DisparoRecebido>();
  for (const m of mensagens || []) {
    if (!m || m.origem !== "disparo") continue;
    const chave = m.campaign_id || "__sem_campanha";
    const atual = grupos.get(chave);
    if (atual) {
      atual.passos += 1;
      if (m.created_at > atual.data) atual.data = m.created_at;
    } else {
      grupos.set(chave, {
        campaign_id: m.campaign_id || null,
        nome:
          (m.campaign_id && campanhas[m.campaign_id]) || "Disparo em massa",
        data: m.created_at,
        passos: 1,
      });
    }
  }
  return Array.from(grupos.values()).sort((a, b) =>
    b.data.localeCompare(a.data)
  );
}

export interface OportunidadeResumo {
  etapa?: string | null;
  created_at?: string | null;
}

/**
 * Etapa atual do funil = a etapa da oportunidade mais recente do
 * cliente (as oportunidades da ficha já vêm ordenadas por created_at
 * desc, mas a função não confia na ordem — compara as datas).
 */
export function etapaFunilAtual(
  oportunidades: OportunidadeResumo[]
): string | null {
  let melhor: OportunidadeResumo | null = null;
  for (const o of oportunidades || []) {
    if (!o?.etapa) continue;
    if (
      !melhor ||
      String(o.created_at || "") > String(melhor.created_at || "")
    ) {
      melhor = o;
    }
  }
  return melhor?.etapa ?? null;
}

/**
 * Rótulos das linhas do cliente para a coluna de contexto: "GD" quando
 * há rastro de GD (cartão AXS, proposta AXS ou oportunidade gd) e o
 * label de cada linha da pasta (lib/clientes/linhas) que tem ao menos
 * um registro — ex.: "Usina Própria", "Sigma Solar".
 */
export function rotulosLinhasCliente(args: {
  temGd: boolean;
  registrosPorLinha: Partial<Record<string, readonly unknown[] | undefined>>;
}): string[] {
  const rotulos: string[] = [];
  if (args.temGd) rotulos.push("GD");
  for (const linha of LINHAS_PASTA) {
    const registros = args.registrosPorLinha?.[linha.id];
    if (registros && registros.length > 0 && !rotulos.includes(linha.label)) {
      rotulos.push(linha.label);
    }
  }
  return rotulos;
}
