/**
 * Leitura PRÓPRIA de fatura do GFAT (correção do João, 13/12/2026).
 *
 * O GFAT é independente: tem prompt, parser e motor de regras próprios
 * (este arquivo + lib/gfat/analisar.ts), escritos a partir da BASE
 * GFAT — os campos abaixo são exatamente os que a base manda conferir
 * numa fatura. A chamada ao provedor de IA usa a infraestrutura
 * compartilhada (lib/ia-provider), como qualquer outra leitura do app.
 *
 * Puro e testável: a rota (app/api/clientes/[clienteId]/gfat) só junta
 * bytes + chamada do provedor; prompt e parser vivem aqui.
 */
import { chamarModelo, chamarModeloVision } from "../ia-provider";

/** Item de serviço/encargo lançado na fatura (linha a linha). */
export interface ItemServicoFatura {
  descricao: string;
  valor: number;
}

export type ModalidadeGfat = "verde" | "azul" | "branca" | "convencional" | null;

/**
 * Fatura lida pelo GFAT. Tudo que a fatura pode não trazer é nullable:
 * campo não encontrado NUNCA é inventado — vira null (ou lista vazia).
 */
export interface FaturaGfat {
  distribuidora: string | null;
  /** Número da Unidade Consumidora. */
  uc: string | null;
  titular: string | null;
  /** Mês de referência no formato "AAAA-MM" (ou o texto lido). */
  competencia: string | null;
  /** Classe/subclasse como impressa (ex.: "B2 — Rural", "A4 — Industrial"). */
  classe_subclasse: string | null;
  grupo: "A" | "B" | null;
  modalidade: ModalidadeGfat;
  cnae: string | null;
  /** Nº de dias do período de faturamento impresso na fatura. */
  dias_periodo: number | null;
  consumo_total_kwh: number | null;
  consumo_ponta_kwh: number | null;
  consumo_fora_ponta_kwh: number | null;
  demanda_contratada_kw: number | null;
  demanda_registrada_kw: number | null;
  /** Valor cobrado da demanda (R$). */
  valor_demanda_cobrado: number | null;
  /** Fator de potência (0–1), quando impresso. */
  fator_potencia: number | null;
  /** Valor cobrado de energia reativa excedente (R$). */
  valor_reativo_cobrado: number | null;
  /** Bandeira tarifária do mês como impressa (ex.: "Amarela", "Verde"). */
  bandeira_cobrada: string | null;
  valor_bandeira_cobrado: number | null;
  /** Alíquota de ICMS (%) impressa na fatura. */
  aliquota_icms: number | null;
  valor_icms: number | null;
  /** PIS + COFINS somados (R$), quando a fatura os detalha. */
  valor_pis_cofins: number | null;
  /** Contribuição de iluminação pública / CIP / COSIP (R$). */
  valor_iluminacao_publica: number | null;
  /** Serviços e encargos acessórios lançados na fatura. */
  itens_servicos: ItemServicoFatura[];
  energia_injetada_kwh: number | null;
  energia_compensada_kwh: number | null;
  /** Valor cobrado de TUSD Fio B sobre a energia compensada (R$). */
  valor_fio_b: number | null;
  /** Valor total a pagar da fatura (R$). */
  valor_total: number | null;
}

export const FATURA_GFAT_VAZIA: FaturaGfat = {
  distribuidora: null,
  uc: null,
  titular: null,
  competencia: null,
  classe_subclasse: null,
  grupo: null,
  modalidade: null,
  cnae: null,
  dias_periodo: null,
  consumo_total_kwh: null,
  consumo_ponta_kwh: null,
  consumo_fora_ponta_kwh: null,
  demanda_contratada_kw: null,
  demanda_registrada_kw: null,
  valor_demanda_cobrado: null,
  fator_potencia: null,
  valor_reativo_cobrado: null,
  bandeira_cobrada: null,
  valor_bandeira_cobrado: null,
  aliquota_icms: null,
  valor_icms: null,
  valor_pis_cofins: null,
  valor_iluminacao_publica: null,
  itens_servicos: [],
  energia_injetada_kwh: null,
  energia_compensada_kwh: null,
  valor_fio_b: null,
  valor_total: null,
};

export function montarPromptGfat(): string {
  return [
    "Você lê UMA conta de energia elétrica brasileira (foto ou print).",
    "Extraia APENAS o que estiver escrito, sem inventar nada.",
    "Responda somente com um JSON (sem markdown) no formato:",
    '{"distribuidora":"","uc":"","titular":"","competencia":"","classe_subclasse":"","grupo":"","modalidade":"","cnae":"","dias_periodo":0,"consumo_total_kwh":0,"consumo_ponta_kwh":0,"consumo_fora_ponta_kwh":0,"demanda_contratada_kw":0,"demanda_registrada_kw":0,"valor_demanda_cobrado":0,"fator_potencia":0,"valor_reativo_cobrado":0,"bandeira_cobrada":"","valor_bandeira_cobrado":0,"aliquota_icms":0,"valor_icms":0,"valor_pis_cofins":0,"valor_iluminacao_publica":0,"itens_servicos":[{"descricao":"","valor":0}],"energia_injetada_kwh":0,"energia_compensada_kwh":0,"valor_fio_b":0,"valor_total":0}',
    "Onde: distribuidora = nome da distribuidora; uc = número da Unidade Consumidora",
    "SOMENTE quando estiver rotulado como Unidade Consumidora, UC ou código da",
    "unidade/cliente — NUNCA o número do medidor/equipamento; se a UC rotulada",
    "não estiver no documento, uc = null (não substitua por outro número);",
    "titular = nome do titular; competencia = mês de referência no formato AAAA-MM;",
    "classe_subclasse = classe e subclasse tarifária EXATAMENTE como impressas",
    "(ex.: 'B2 — Rural', 'A4 — Industrial', 'B3 — Comercial'); grupo = só a letra",
    "('A' ou 'B'); modalidade = 'verde', 'azul', 'branca' ou 'convencional' quando a",
    "conta indicar a modalidade tarifária; cnae = CNAE do titular (se houver);",
    "dias_periodo = número de dias do período de faturamento; consumo_total_kwh =",
    "consumo total em kWh; consumo_ponta_kwh / consumo_fora_ponta_kwh = consumo em",
    "kWh em cada posto (null se a conta não medir postos); demanda_contratada_kw e",
    "demanda_registrada_kw em kW (Grupo A); valor_demanda_cobrado = valor em R$ da",
    "demanda; fator_potencia = fator de potência (número entre 0 e 1, ex.: 0.89);",
    "valor_reativo_cobrado = valor em R$ de energia reativa excedente/UFER;",
    "bandeira_cobrada = bandeira tarifária do mês (ex.: 'Amarela', 'Vermelha 1',",
    "'Verde'); valor_bandeira_cobrado = adicional de bandeira em R$; aliquota_icms",
    "= alíquota do ICMS em % (ex.: 17); valor_icms = ICMS em R$; valor_pis_cofins =",
    "PIS + COFINS somados em R$; valor_iluminacao_publica = contribuição de",
    "iluminação pública (CIP/COSIP) em R$; itens_servicos = lista de serviços e",
    "encargos acessórios cobrados (religação, serviços diversos, taxas), cada um",
    "com descricao e valor em R$ (lista vazia se não houver); energia_injetada_kwh",
    "e energia_compensada_kwh = energia de geração distribuída em kWh;",
    "valor_fio_b = valor em R$ cobrado de TUSD Fio B sobre a energia compensada;",
    "valor_total = valor total a pagar em R$.",
    "Campo não encontrado = null (itens_servicos = []).",
    "Números: SEM separador de milhar e com PONTO decimal (5571.22, 4548.0)",
    "— mesmo que a conta escreva 5.571,22.",
  ].join(" ");
}

function campo(json: Record<string, unknown>, chave: string): string | null {
  const v = json[chave];
  if (v == null) return null;
  const t = String(v).trim();
  return t === "" || t.toLowerCase() === "null" ? null : t;
}

/** Número da resposta da IA (ponto decimal) ou brasileiro → number|null. */
function paraNumero(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let t = String(v).replace(/[^\d.,-]/g, "");
  if (!t) return null;
  const virgula = t.lastIndexOf(",");
  const ponto = t.lastIndexOf(".");
  if (virgula >= 0 && ponto >= 0) {
    t = virgula > ponto ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (virgula >= 0) {
    t = /^-?\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  } else if (ponto >= 0 && /^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, "");
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Classe A/B a partir de "A4", "Grupo B3", "B" — mesma régua das contas reais. */
export function paraGrupoGfat(v: unknown): "A" | "B" | null {
  const m = String(v ?? "").toUpperCase().match(/(?:^|\s)([AB])(?=\d|\s|$)/);
  return m ? (m[1] as "A" | "B") : null;
}

function paraModalidade(v: unknown): ModalidadeGfat {
  const t = String(v ?? "").trim().toLowerCase();
  if (!t || t === "null") return null;
  if (t.includes("verde")) return "verde";
  if (t.includes("azul")) return "azul";
  if (t.includes("branca")) return "branca";
  if (t.includes("convencional")) return "convencional";
  return null;
}

/** "10/2026" / "OUT/2026" → mantém texto; "2026-10" fica como está. */
function paraCompetencia(v: unknown): string | null {
  const t = campo({ c: v }, "c");
  if (!t) return null;
  const m = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  return t;
}

function paraItensServicos(v: unknown): ItemServicoFatura[] {
  if (!Array.isArray(v)) return [];
  const itens: ItemServicoFatura[] = [];
  for (const bruto of v) {
    if (!bruto || typeof bruto !== "object") continue;
    const item = bruto as Record<string, unknown>;
    const descricao = campo(item, "descricao");
    const valor = paraNumero(item.valor);
    if (descricao && valor !== null) itens.push({ descricao, valor });
  }
  return itens;
}

/**
 * Diagnóstico do caminho da leitura GFAT: guarda a mensagem da última
 * falha de IA pra rota devolver no 422 (sem segredos — só o erro).
 */
export const diagGfat: { erro: string | null } = { erro: null };

/** Lê a resposta da IA (tolerante a ```json e texto em volta) e normaliza. */
export function parseRespostaGfat(resposta: string): FaturaGfat {
  const bruto = resposta || "";
  const inicio = bruto.indexOf("{");
  const fim = bruto.lastIndexOf("}");
  if (inicio < 0 || fim <= inicio) return { ...FATURA_GFAT_VAZIA };
  try {
    const json = JSON.parse(bruto.slice(inicio, fim + 1)) as Record<string, unknown>;
    const classe = campo(json, "classe_subclasse");
    return {
      distribuidora: campo(json, "distribuidora"),
      uc: campo(json, "uc"),
      titular: campo(json, "titular"),
      competencia: paraCompetencia(json.competencia),
      classe_subclasse: classe,
      grupo: paraGrupoGfat(json.grupo) ?? paraGrupoGfat(classe),
      modalidade: paraModalidade(json.modalidade),
      cnae: campo(json, "cnae"),
      dias_periodo: paraNumero(json.dias_periodo),
      consumo_total_kwh: paraNumero(json.consumo_total_kwh),
      consumo_ponta_kwh: paraNumero(json.consumo_ponta_kwh),
      consumo_fora_ponta_kwh: paraNumero(json.consumo_fora_ponta_kwh),
      demanda_contratada_kw: paraNumero(json.demanda_contratada_kw),
      demanda_registrada_kw: paraNumero(json.demanda_registrada_kw),
      valor_demanda_cobrado: paraNumero(json.valor_demanda_cobrado),
      fator_potencia: paraNumero(json.fator_potencia),
      valor_reativo_cobrado: paraNumero(json.valor_reativo_cobrado),
      bandeira_cobrada: campo(json, "bandeira_cobrada"),
      valor_bandeira_cobrado: paraNumero(json.valor_bandeira_cobrado),
      aliquota_icms: paraNumero(json.aliquota_icms),
      valor_icms: paraNumero(json.valor_icms),
      valor_pis_cofins: paraNumero(json.valor_pis_cofins),
      valor_iluminacao_publica: paraNumero(json.valor_iluminacao_publica),
      itens_servicos: paraItensServicos(json.itens_servicos),
      energia_injetada_kwh: paraNumero(json.energia_injetada_kwh),
      energia_compensada_kwh: paraNumero(json.energia_compensada_kwh),
      valor_fio_b: paraNumero(json.valor_fio_b),
      valor_total: paraNumero(json.valor_total),
    };
  } catch {
    return { ...FATURA_GFAT_VAZIA };
  }
}

/** A leitura trouxe o mínimo pra ser uma fatura (distribuidora, UC ou valor)? */
export function faturaGfatVazia(f: FaturaGfat): boolean {
  return !f.distribuidora && !f.uc && f.valor_total === null;
}

/** Caminho de TEXTO (PDF da fatura já convertido em texto pela rota). */
export async function analisarFaturaGfatTexto(textoExtraido: string): Promise<FaturaGfat> {
  diagGfat.erro = null;
  try {
    const resposta = await chamarModelo(
      `${montarPromptGfat()}\n\nTexto da conta:\n${(textoExtraido || "").slice(0, 6000)}`
    );
    const fatura = parseRespostaGfat(resposta);
    if (faturaGfatVazia(fatura)) {
      diagGfat.erro = `resposta_sem_json: ${String(resposta).slice(0, 150)}`;
    }
    return fatura;
  } catch (erro) {
    const msg = (erro as Error)?.message ?? String(erro);
    diagGfat.erro = msg.slice(0, 200);
    console.error("[analisarFaturaGfatTexto]", msg);
    return { ...FATURA_GFAT_VAZIA };
  }
}

/**
 * Caminho de IMAGEM (foto/print da fatura) — visão do provedor.
 * Nunca lança: resposta ilegível vira campos null.
 */
export async function analisarFaturaGfatImagem(entrada: {
  mimeTipo: string;
  base64: string;
}): Promise<FaturaGfat> {
  diagGfat.erro = null;
  try {
    const dataUrl = `data:${entrada.mimeTipo};base64,${entrada.base64}`;
    const resposta = await chamarModeloVision(montarPromptGfat(), dataUrl);
    return parseRespostaGfat(resposta);
  } catch (erro) {
    diagGfat.erro = String((erro as Error)?.message || erro).slice(0, 200);
    return { ...FATURA_GFAT_VAZIA };
  }
}
