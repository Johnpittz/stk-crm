/**
 * Atendimentos na ficha do cliente — ATENDIMENTO AUTOMÁTICO, Fase 1 (12/12).
 *
 * A conversa é da PESSOA, não do cadastro: o webhook e (a partir da
 * Fase 1) o worker de disparo nascem atendimentos pelo TELEFONE, e o
 * vínculo `cliente_id` cobre uma minoria (18 de 1.220 na investigação
 * de 12/12). Para a aba Atendimentos da ficha não mentir "vazio", ela
 * busca TAMBÉM pelos telefones do cliente — com a mesma regra de
 * casamento do webhook (lib/waha-webhook / buscarClientePorTelefone):
 * exato, ou sufixo com >= 10 dígitos (trecho menor casa com estranhos —
 * bug da Michele, 12/11).
 */
import { telefoneInternacional } from "@/lib/telefone";

export interface AtendimentoBusca {
  id: string;
  cliente_id?: string | null;
  telefone_cliente?: string | null;
  ultima_mensagem_data?: string | null;
  created_at?: string | null;
}

/** Telefones do cliente normalizados (com DDI), únicos, na ordem cadastro. */
export function telefonesDoCliente(cliente: {
  telefone?: string | null;
  celular?: string | null;
}): string[] {
  const out: string[] = [];
  for (const bruto of [cliente?.telefone, cliente?.celular]) {
    const norm = telefoneInternacional(bruto || "");
    if (norm && !out.includes(norm)) out.push(norm);
  }
  return out;
}

/**
 * Dois telefones são da mesma pessoa? Normaliza os dois lados pela
 * regra do comprimento e compara: exato, ou um é sufixo do outro com
 * >= 10 dígitos no trecho comum.
 */
export function telefonesCasam(a: string, b: string): boolean {
  const na = telefoneInternacional(a || "");
  const nb = telefoneInternacional(b || "");
  if (!na || !nb) return false;
  if (na === nb) return true;
  const [maior, menor] = na.length >= nb.length ? [na, nb] : [nb, na];
  return menor.length >= 10 && maior.endsWith(menor);
}

/** O atendimento pertence à ficha? Pelo vínculo OU pelo telefone. */
export function atendimentoDoCliente(
  atendimento: AtendimentoBusca,
  clienteId: string,
  telefonesCliente: string[]
): boolean {
  if (atendimento?.cliente_id && atendimento.cliente_id === clienteId) {
    return true;
  }
  const tel = atendimento?.telefone_cliente || "";
  return telefonesCliente.some((t) => telefonesCasam(tel, t));
}

/**
 * Junta as listas (cadastro + telefone) sem duplicar e ordena pelo
 * movimento mais recente (ultima_mensagem_data; created_at de reserva).
 */
export function mesclarAtendimentos<T extends AtendimentoBusca>(
  ...listas: T[][]
): T[] {
  const porId = new Map<string, T>();
  for (const lista of listas) {
    for (const a of lista || []) {
      if (a?.id && !porId.has(a.id)) porId.set(a.id, a);
    }
  }
  const chave = (a: T) => a.ultima_mensagem_data || a.created_at || "";
  return Array.from(porId.values()).sort((x, y) => chave(y).localeCompare(chave(x)));
}
