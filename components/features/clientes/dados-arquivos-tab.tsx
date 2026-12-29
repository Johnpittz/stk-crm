"use client";

// Aba "Dados" da ficha do cliente — a GAVETA ÚNICA de faturas e documentos
// (desenho: goals/stk-crm/files/aba-dados-gaveta-faturas-desenho.md).
// Fase A (29/12/2026): casca da aba, na posição definitiva da barra.
// A gaveta funcional (enviar, listar, baixar, excluir) entra na Fase B,
// com a tabela cliente_arquivos e o bucket cliente-arquivos; os módulos
// (Gestão de Fatura, AXS) passam a consumir daqui na Fase C.

import { FileText, FolderOpen } from "lucide-react";

export function DadosArquivosTab({ clienteId }: { clienteId: string }) {
  void clienteId;
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-4">
      <div className="flex items-start gap-3">
        <FolderOpen className="mt-0.5 h-5 w-5 shrink-0 text-[#3B64CF]" />
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-white">
            Faturas e documentos deste cliente
          </h3>
          <p className="text-sm text-slate-400">
            Esta é a gaveta única do cliente: a fatura entra uma vez — por
            aqui ou por qualquer módulo — e fica disponível para todos os
            outros (Gestão de Fatura, AXS e os demais), sem precisar subir o
            arquivo de novo.
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-dashed border-white/15 p-6 text-center">
        <FileText className="mx-auto mb-2 h-6 w-6 text-slate-500" />
        <p className="text-sm text-slate-400">
          Nenhum arquivo por aqui ainda. O envio e a lista de arquivos desta
          gaveta entram na próxima fase.
        </p>
      </div>
    </div>
  );
}
