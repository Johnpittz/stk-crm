/**
 * Projeto Sigma × Solzi — tipos (26/12/2026).
 *
 * A Solzi é o sistema do parceiro de monitoramento de usinas; no STK CRM
 * ela se chama Projeto Sigma. A API dela é SOMENTE LEITURA
 * (https://solzi.ai/api/v1, OpenAPI público) e estes tipos espelham o
 * que a API realmente devolve (provado em 26/12/2026 com a conta real).
 */

/** Usina como a API da Solzi devolve em GET /usinas. */
export interface UsinaSolzi {
  id: string;
  nome: string;
  cidade: string | null;
  estado: string | null;
  potencia_kwp: number | null;
  cliente_id: string | null;
  inicio_operacao: string | null;
  situacao: string | null;
  ultima_leitura: { data: string; energia_kwh: number | null } | null;
}

/** Um dia de geração em GET /usinas/{id}/leituras. Dia sem leitura não aparece. */
export interface LeituraSolzi {
  data: string;
  energia_kwh: number;
}

/** Linha de public.sigma_usinas (espelho + vínculo com o CRM). */
export interface SigmaUsina {
  id: string;
  solzi_usina_id: string;
  solzi_cliente_id: string | null;
  nome: string;
  cidade: string | null;
  estado: string | null;
  potencia_kwp: number | null;
  inicio_operacao: string | null;
  situacao: string | null;
  ultima_leitura_data: string | null;
  ultima_leitura_kwh: number | null;
  cliente_id: string | null;
  observacoes: string | null;
  sincronizado_em: string;
}

/** Linha de public.sigma_leituras. */
export interface SigmaLeitura {
  solzi_usina_id: string;
  data: string;
  energia_kwh: number;
}
