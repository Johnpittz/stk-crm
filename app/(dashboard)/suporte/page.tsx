import { PainelSuporte } from "@/components/features/suporte/painel-suporte";

/**
 * /suporte — painel de quem atende o suporte interno (admin/diretor).
 * Tela separada, feita para ficar aberta: avisa com som e título
 * piscando quando chega mensagem nova (ver migration 116).
 * A permissão de verdade é conferida na rota /api/suporte/painel.
 */
export default function SuportePage() {
  return <PainelSuporte />;
}
