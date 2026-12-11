"use client";
/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 5: trilho das ETAPAS
 * PÓS-VENDA na aba "Usina Própria" da pasta do cliente.
 *
 * Componente só de exibição: lê etapa_pos_venda/etapa_pos_venda_em dos
 * dados do registro da linha "usina" e mostra o progresso
 * (concluída/atual/pendente). A troca de etapa é manual, no formulário
 * da própria aba (select "Etapa pós-venda"), e a data da mudança é
 * carimbada ao salvar por lib/usina/pos-venda (aplicarEtapaPosVenda).
 * Sem portal do cliente e sem automação de mensagens (fora do mínimo).
 */
import { CheckCircle2, Circle, Loader } from "lucide-react";
import {
  ETAPAS_POS_VENDA_USINA,
  indiceEtapaPosVenda,
} from "@/lib/usina/pos-venda";

export interface PosVendaUsinaProps {
  /** etapa atual (dados.etapa_pos_venda do registro da linha usina). */
  etapaAtual?: string | null;
  /** data da última mudança, aaaa-mm-dd (dados.etapa_pos_venda_em). */
  etapaDesde?: string | null;
}

export function PosVendaUsina({ etapaAtual, etapaDesde }: PosVendaUsinaProps) {
  const atual = indiceEtapaPosVenda(etapaAtual ?? "");
  if (atual < 0) return null;

  const desde = etapaDesde
    ? new Date(`${etapaDesde}T12:00:00`).toLocaleDateString("pt-BR")
    : null;

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <p className="text-sm font-medium text-white">Pós-venda da usina</p>
        <p className="text-xs text-white/50">
          Etapa atual: <span className="text-white">{etapaAtual}</span>
          {desde ? ` · desde ${desde}` : ""}
        </p>
      </div>
      <ol className="flex flex-wrap gap-2">
        {ETAPAS_POS_VENDA_USINA.map((etapa, i) => {
          const estado = i < atual ? "feita" : i === atual ? "atual" : "pendente";
          return (
            <li
              key={etapa}
              data-etapa={etapa}
              data-estado={estado}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
                estado === "atual"
                  ? "border-[#3B64CF] bg-[#3B64CF]/20 text-white"
                  : estado === "feita"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-white/10 bg-white/[0.02] text-white/40"
              }`}
            >
              {estado === "feita" ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : estado === "atual" ? (
                <Loader className="h-3.5 w-3.5" />
              ) : (
                <Circle className="h-3.5 w-3.5" />
              )}
              {etapa}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
