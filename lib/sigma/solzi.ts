/**
 * Projeto Sigma × Solzi — cliente da API da Solzi (26/12/2026).
 *
 * SOMENTE SERVIDOR: lê SOLZI_API_KEY do ambiente (a chave nunca vai ao
 * navegador). API só de leitura, documentada em
 * https://solzi.ai/api/v1/openapi.json — Bearer, 60 req/min por chave.
 */
import type { LeituraSolzi, UsinaSolzi } from "./tipos";

const BASE = "https://solzi.ai/api/v1";

function chave(): string {
  const k = (process.env.SOLZI_API_KEY || "").trim();
  if (!k) throw new Error("SOLZI_API_KEY não configurada no servidor");
  return k;
}

async function getSolzi<T>(caminho: string): Promise<T> {
  const res = await fetch(`${BASE}${caminho}`, {
    headers: { Authorization: `Bearer ${chave()}` },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Solzi respondeu HTTP ${res.status} em ${caminho}`);
  }
  return (await res.json()) as T;
}

/** GET /usinas — usinas ativas da carteira. */
export async function buscarUsinasSolzi(): Promise<UsinaSolzi[]> {
  const r = await getSolzi<{ dados: UsinaSolzi[] }>("/usinas");
  return r.dados ?? [];
}

/** GET /usinas/{id}/leituras?de&ate — energia por dia (dia sem leitura não vem). */
export async function buscarLeiturasSolzi(
  usinaId: string,
  de: string,
  ate: string
): Promise<LeituraSolzi[]> {
  const r = await getSolzi<{ dados: LeituraSolzi[] }>(
    `/usinas/${encodeURIComponent(usinaId)}/leituras?de=${de}&ate=${ate}`
  );
  return r.dados ?? [];
}
