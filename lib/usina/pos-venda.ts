/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 5: ETAPAS PÓS-VENDA DA USINA.
 *
 * Fluxo manual do projeto depois da venda, gravado nos `dados` do
 * registro da linha "usina" em `cliente_pasta_linhas` (sem migration):
 *   dados.etapa_pos_venda     → etapa atual (select da aba Usina Própria)
 *   dados.etapa_pos_venda_em  → data (aaaa-mm-dd) da última mudança
 *   dados.historico_etapas    → [{ etapa, em }] de todas as mudanças
 *
 * Os NOMES das etapas são o padrão aprovado no desenho; se o João
 * confirmar outros nomes/ordem, muda só a lista abaixo.
 * Sem portal do cliente e sem automação de mensagens (fora do mínimo).
 */

export const ETAPAS_POS_VENDA_USINA = [
  "Vendido",
  "Homologação",
  "Aguardando instalação",
  "Instalação agendada",
  "Instalada/Ligada",
] as const;

export type EtapaPosVendaUsina = (typeof ETAPAS_POS_VENDA_USINA)[number];

/** posição da etapa no fluxo (0..4); -1 quando vazia/desconhecida. */
export function indiceEtapaPosVenda(etapa: unknown): number {
  return ETAPAS_POS_VENDA_USINA.indexOf(etapa as EtapaPosVendaUsina);
}

export interface MarcoEtapa {
  etapa: string;
  /** ISO completo do momento da mudança. */
  em: string;
}

function historicoDe(dados: Record<string, unknown> | null | undefined): MarcoEtapa[] {
  const bruto = dados?.["historico_etapas"];
  if (!Array.isArray(bruto)) return [];
  return bruto.filter(
    (m): m is MarcoEtapa =>
      !!m &&
      typeof m === "object" &&
      typeof (m as MarcoEtapa).etapa === "string" &&
      typeof (m as MarcoEtapa).em === "string"
  );
}

/**
 * Aplica a regra da data da mudança sobre os dados que vão ser salvos:
 * - etapa nova/diferente → carimba `etapa_pos_venda_em` com o dia de
 *   `agora` e acrescenta o marco ao histórico;
 * - etapa limpa → remove o carimbo;
 * - histórico já gravado é preservado mesmo quando o formulário da aba
 *   (que não conhece o histórico) salva o registro de novo.
 */
export function aplicarEtapaPosVenda(
  dadosAnteriores: Record<string, unknown> | null | undefined,
  dadosNovos: Record<string, unknown>,
  agora: Date = new Date()
): Record<string, unknown> {
  const etapaNova = String(dadosNovos["etapa_pos_venda"] ?? "").trim();
  const etapaAntiga = String(dadosAnteriores?.["etapa_pos_venda"] ?? "").trim();
  const historico = historicoDe(dadosAnteriores);
  const saida: Record<string, unknown> = { ...dadosNovos };

  if (!etapaNova) {
    delete saida["etapa_pos_venda_em"];
  } else if (etapaNova !== etapaAntiga) {
    saida["etapa_pos_venda_em"] = agora.toISOString().slice(0, 10);
    historico.push({ etapa: etapaNova, em: agora.toISOString() });
  } else if (dadosAnteriores?.["etapa_pos_venda_em"]) {
    // etapa não mudou e o formulário não trouxe o carimbo: preserva
    saida["etapa_pos_venda_em"] = dadosAnteriores["etapa_pos_venda_em"];
  }

  if (historico.length > 0) saida["historico_etapas"] = historico;
  else delete saida["historico_etapas"];
  return saida;
}
