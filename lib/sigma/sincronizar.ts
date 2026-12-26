/**
 * Projeto Sigma × Solzi — sincronização (26/12/2026), SOMENTE SERVIDOR.
 *
 * Puxa as usinas e os últimos 30 dias de leituras da API da Solzi e
 * espelha em sigma_usinas / sigma_leituras (migration 117) com o cliente
 * admin (service role). Idempotente: roda quantas vezes for, o resultado
 * é o mesmo. NUNCA escreve cliente_id nem observacoes das usinas — o
 * vínculo e as anotações são do CRM, não da Solzi.
 *
 * Chamado pela rota /api/sigma/sincronizar (cron diário da Vercel e
 * botão "Sincronizar agora" da aba Sigma).
 */
import { createAdminClient } from "@/lib/supabase/admin-server";
import { buscarLeiturasSolzi, buscarUsinasSolzi } from "./solzi";
import { janelaLeituras, linhaUsinaDaApi, linhasLeiturasDaApi } from "./mapear";

export interface ResumoSincronizacao {
  usinas: number;
  leituras: number;
  em: string;
}

const DIAS_LEITURAS = 30;

export async function executarSincronizacaoSigma(
  agora: Date = new Date()
): Promise<ResumoSincronizacao> {
  const supabase = createAdminClient();
  const em = agora.toISOString();

  const usinas = await buscarUsinasSolzi();
  if (usinas.length > 0) {
    const linhas = usinas.map((u) => linhaUsinaDaApi(u, em));
    const { error } = await supabase
      .from("sigma_usinas")
      .upsert(linhas, { onConflict: "solzi_usina_id" });
    if (error) throw new Error(`Falha ao gravar sigma_usinas: ${error.message}`);
  }

  const { de, ate } = janelaLeituras(agora, DIAS_LEITURAS);
  let totalLeituras = 0;
  for (const u of usinas) {
    const leituras = await buscarLeiturasSolzi(u.id, de, ate);
    const linhas = linhasLeiturasDaApi(u.id, leituras);
    if (linhas.length === 0) continue;
    const { error } = await supabase
      .from("sigma_leituras")
      .upsert(linhas, { onConflict: "solzi_usina_id,data" });
    if (error) throw new Error(`Falha ao gravar sigma_leituras: ${error.message}`);
    totalLeituras += linhas.length;
  }

  return { usinas: usinas.length, leituras: totalLeituras, em };
}
