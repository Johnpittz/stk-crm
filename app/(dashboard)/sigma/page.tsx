import { PainelSigma } from "@/components/features/sigma/painel-sigma";

/**
 * /sigma — painel do Projeto Sigma (28/12/2026, Fase 1.5).
 * Pedido do João: menu próprio na barra lateral, ao lado de Clientes,
 * com a visão da carteira inteira de usinas monitoradas pela Solzi —
 * e a aba Sigma SAI da ficha do cliente.
 * Dados: sigma_usinas/sigma_leituras (migration 117), sincronizados
 * da API da Solzi pela rota /api/sigma/sincronizar.
 */
export default function SigmaPage() {
  return <PainelSigma />;
}
