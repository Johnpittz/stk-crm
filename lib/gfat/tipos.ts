/**
 * Tipos do GFAT — Gestão de Fatura (base BASE_GFat.docx, 13/12/2026).
 *
 * O GFAT é um módulo/serviço INDEPENDENTE (correção do João,
 * 13/12/2026): ele lê a fatura, identifica os problemas e quantifica
 * "quanto isso muda em R$" usando SOMENTE as regras da sua própria
 * base — os 7 grupos de ajustes, os segmentos e as fórmulas deste
 * pacote (lib/gfat). Ele consolida o RETROATIVO (a recuperar, até 60
 * meses — REN 1.000) e o PROJETADO (economia futura após as correções).
 *
 * Uma ANÁLISE GFAT pode consolidar várias faturas/competências e mora
 * num registro da linha `gestao_fatura` da pasta do cliente
 * (cliente_pasta_linhas.dados, JSON livre), distinguida das faturas
 * base legadas por `dados.formato === "gfat"`.
 */

/** Ids dos 7 grupos de ajustes da base (1–7). */
export type GrupoGfatId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Grupo do ajuste. `null` = NÃO CLASSIFICADO: o ajuste foi lançado sem
 * grupo definido — fica exibido à parte, para classificação manual
 * num dos 7 grupos. Nunca chutamos o grupo.
 */
export type GrupoAjuste = GrupoGfatId | null;

export interface AjusteGfat {
  grupo: GrupoAjuste;
  descricao: string;
  /** Tipo de erro (ex.: "Tarifa incorreta", "Medição errada"). */
  tipo_erro?: string;
  /** Valor que a distribuidora cobrou (R$). */
  valor_cobrado: number;
  /** Valor que deveria ter sido cobrado (R$). */
  valor_correto: number;
  /** Correção monetária/juros sobre a diferença (R$), quando aplicável. */
  correcao_juros?: number;
  observacoes?: string;
}

export const STATUS_PROTOCOLO = [
  "Não protocolado",
  "Protocolado",
  "Aguardando distribuidora",
  "Deferido",
  "Indeferido",
  "Concluído",
] as const;

export type StatusProtocolo = (typeof STATUS_PROTOCOLO)[number];

export interface GfatProtocolo {
  numero?: string;
  status: StatusProtocolo;
  /** Data de abertura do protocolo (AAAA-MM-DD). */
  aberto_em?: string;
  observacoes?: string;
}

export type SegmentoGfat =
  | "industrial"
  | "comercial"
  | "condominio"
  | "rural"
  | "poder_publico"
  | "residencial"
  | "filantropico"
  | "data_center";

export interface GfatAnalise {
  titulo: string;
  segmento: SegmentoGfat;
  distribuidora?: string;
  /** Número da Unidade Consumidora. */
  uc?: string;
  /** Competências consolidadas nesta análise ("2026-10", "2026-11"...). */
  competencias: string[];
  /** Custo atual médio mensal (R$) — base da projeção. */
  custo_atual_medio: number;
  /** Custo mensal após as correções (R$) — base da projeção. */
  custo_corrigido: number;
  ajustes: AjusteGfat[];
  protocolo: GfatProtocolo;
  observacoes?: string;
  /**
   * Leitura completa da fatura (fase Relatório, 2026-12-13): presente
   * quando a análise nasceu do "Ler fatura (GFAT)". É o que alimenta o
   * relatório de gestão em PDF (botão Baixar relatório no card).
   * Import dinâmico evitado: tipo estrutural via import type.
   */
  leitura?: import("./fatura").FaturaGfat;
}
