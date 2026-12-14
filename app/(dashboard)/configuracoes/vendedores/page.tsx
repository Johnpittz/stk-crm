"use client";

/**
 * A gestão de equipe mora na aba "Equipe" das Configurações
 * (components/features/configuracoes/equipe-gestao.tsx) — decisão do
 * João em 14/12/2026, depois que a Fase 1 nasceu nesta página separada
 * e ele apontou que o lugar certo era a aba. Esta rota antiga só
 * redireciona para não quebrar links salvos.
 */

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

export default function VendedoresRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/configuracoes");
  }, [router]);
  return (
    <div className="flex items-center justify-center h-[50vh] gap-2 text-slate-400">
      <Loader2 className="h-5 w-5 animate-spin" />
      <span className="text-sm">A gestão de equipe fica em Configurações → aba Equipe…</span>
    </div>
  );
}
