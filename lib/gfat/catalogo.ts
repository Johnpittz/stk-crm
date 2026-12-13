/**
 * Catálogo GFAT — os 7 grupos de ajustes e os segmentos da base
 * (BASE_GFat.docx). Nomes, descrições e impactos típicos vêm da base;
 * a complementação do curso Energês (itens [FALTA]/[CONFIRMAR]) NÃO
 * entra aqui: item [CONFIRMAR] não vira regra sem conferência na norma.
 */
import type { GrupoGfatId, SegmentoGfat } from "./tipos";

export interface GrupoGfat {
  id: GrupoGfatId;
  nome: string;
  descricao: string;
  /** Impacto típico estimado sobre a fatura, conforme a base. */
  impacto: string;
}

export const GRUPOS_GFAT: GrupoGfat[] = [
  {
    id: 1,
    nome: "Consumo de Energia (kWh)",
    descricao:
      "Diferenças de energia ativa e reativa medida, faturada e contratada: leitura incorreta/estimada, classificação ponta/fora-ponta, energia reativa excedente.",
    impacto: "1% a 2%",
  },
  {
    id: 2,
    nome: "Demanda (kW/kVA)",
    descricao:
      "Diferenças entre demanda contratada, registrada e faturada: demanda faturável incorreta, excedente mal calculado, reenquadramento da demanda contratada.",
    impacto: "5% a 10%",
  },
  {
    id: 3,
    nome: "Tarifário e Tributário",
    descricao:
      "Tarifa de subgrupo errado, TUSD/TE invertidas ou duplicadas, bandeira tarifária indevida, ICMS/PIS/COFINS sobre base incorreta, enquadramento CNAE/classe divergente.",
    impacto: "1% a 3%",
  },
  {
    id: 4,
    nome: "Unidades de Medição (TC/TP)",
    descricao:
      "Erros em transformadores de corrente/tensão (TC/TP), constante/multiplicador do medidor (K) incorreto ou parametrização do sistema de medição desatualizada.",
    impacto: "1% a 2%",
  },
  {
    id: 5,
    nome: "Período de Faturamento",
    descricao:
      "Períodos fora do padrão de 30 dias, leitura estimada seguida de leitura real com cobrança duplicada, faturas canceladas ou refaturadas.",
    impacto: "1% a 2%",
  },
  {
    id: 6,
    nome: "Financeiro",
    descricao:
      "Efeitos monetários dos erros técnicos: correção monetária (IPCA-E/IGP-M), juros compensatórios, multas indevidas, glosas e restituições.",
    impacto: "—",
  },
  {
    id: 7,
    nome: "Serviços e Encargos",
    descricao:
      "Cobranças acessórias não contratadas: serviços de religação não realizados, taxas técnicas duplicadas, “serviços diversos” sem solicitação do cliente, iluminação pública indevida.",
    impacto: "1% a 3%",
  },
];

export function buscarGrupo(id: GrupoGfatId): GrupoGfat {
  const grupo = GRUPOS_GFAT.find((g) => g.id === id);
  if (!grupo) throw new Error(`Grupo GFAT desconhecido: ${id}`);
  return grupo;
}

export interface SegmentoGfatInfo {
  id: SegmentoGfat;
  rotulo: string;
  /** Economia típica do segmento, conforme a base (null = base não informa). */
  economiaTipica: string | null;
}

export const SEGMENTOS_GFAT: SegmentoGfatInfo[] = [
  { id: "industrial", rotulo: "Industrial (Grupo A)", economiaTipica: "6% a 12%" },
  { id: "comercial", rotulo: "Comercial (B3 e A4)", economiaTipica: "2% a 8%" },
  { id: "condominio", rotulo: "Condomínio", economiaTipica: "3% a 7%" },
  { id: "rural", rotulo: "Rural / Agronegócio", economiaTipica: "4% a 12%" },
  { id: "poder_publico", rotulo: "Poder Público", economiaTipica: "3% a 10%" },
  { id: "residencial", rotulo: "Residencial (B1)", economiaTipica: "2% a 5%" },
  { id: "filantropico", rotulo: "Filantrópico", economiaTipica: null },
  { id: "data_center", rotulo: "Data Center / Grandes Complexos (A1/A2)", economiaTipica: "8% a 12%" },
];

export function buscarSegmento(id: SegmentoGfat): SegmentoGfatInfo {
  const segmento = SEGMENTOS_GFAT.find((s) => s.id === id);
  if (!segmento) throw new Error(`Segmento GFAT desconhecido: ${id}`);
  return segmento;
}

export function ehSegmentoGfat(valor: unknown): valor is SegmentoGfat {
  return SEGMENTOS_GFAT.some((s) => s.id === valor);
}
