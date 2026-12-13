"use client";

/**
 * SUCESSO POR HORÁRIO (13/12/2026, pedido do João) — bloco da Visão
 * Geral do /disparo, logo abaixo do Painel de Envios: em qual hora do
 * dia os disparos rendem mais (enviados, taxa de sucesso sem os números
 * sem WhatsApp, lidos e respostas atribuídas). Os números vêm prontos
 * de /api/disparo/sucesso-horario (agregação em
 * lib/disparo/sucesso-horario.ts). Se a consulta falhar, o bloco SOME
 * — a Visão Geral nunca quebra por causa dele.
 */
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { ResultadoSucessoHorario } from "@/lib/disparo/sucesso-horario";

function formatarBase(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function SucessoPorHorario() {
  const [dados, setDados] = useState<ResultadoSucessoHorario | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await fetch("/api/disparo/sucesso-horario");
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as ResultadoSucessoHorario;
        if (vivo) setDados(json);
      } catch {
        if (vivo) setFalhou(true);
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  if (falhou) return null;

  const maxEnviados = dados
    ? Math.max(1, ...dados.linhas.map((l) => l.enviados))
    : 1;

  return (
    <div className="bg-[#0f1d32] border border-white/10 rounded-lg p-4 overflow-hidden">
      <div className="flex items-baseline justify-between mb-1">
        <h2 className="text-lg font-semibold text-white flex items-center gap-2">
          <Clock className="h-5 w-5 text-white/50" />
          Sucesso por horário
        </h2>
        <p className="text-xs text-white/30">
          Em que hora do dia os disparos rendem mais
        </p>
      </div>

      {!dados ? (
        <p className="text-sm text-white/40 py-4">Carregando…</p>
      ) : dados.linhas.length === 0 ? (
        <p className="text-sm text-white/40 py-4">
          Ainda não há envios registrados para montar o ranking de horários.
        </p>
      ) : (
        <>
          <div className="space-y-1.5 mt-3">
            {dados.linhas.map((l) => {
              const ehMelhor = dados.melhorHora === l.hora;
              return (
                <div
                  key={l.hora}
                  data-hora={l.hora}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-xs border ${
                    ehMelhor
                      ? "bg-emerald-500/10 border-emerald-400/40"
                      : "bg-white/5 border-white/10"
                  }`}
                >
                  <span className="w-9 shrink-0 font-semibold text-white">
                    {String(l.hora).padStart(2, "0")}h
                  </span>
                  <div className="flex-1 min-w-[60px] h-2 rounded bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded ${ehMelhor ? "bg-emerald-400" : "bg-[#3B64CF]"}`}
                      style={{ width: `${Math.round((l.enviados / maxEnviados) * 100)}%` }}
                    />
                  </div>
                  <span className="text-white/70 shrink-0">
                    <b className="text-white">{l.enviados.toLocaleString("pt-BR")}</b>{" "}
                    enviados
                  </span>
                  <span className="text-blue-300 shrink-0">{l.taxaSucesso}% sucesso</span>
                  <span className="text-white/50 shrink-0">{l.lidos.toLocaleString("pt-BR")} lidos</span>
                  <span className="text-amber-300 shrink-0">
                    {l.respostas.toLocaleString("pt-BR")} respostas ({l.taxaResposta.toLocaleString("pt-BR")}%)
                  </span>
                  {ehMelhor && (
                    <span className="shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border-emerald-500/30">
                      ★ Melhor horário
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-xs text-white/30 mt-3">
            Base: {dados.totalEnviados.toLocaleString("pt-BR")} contatos enviados
            {dados.baseDesde ? <> desde {formatarBase(dados.baseDesde)}</> : null} ·
            números sem WhatsApp fora da conta · contagem por contato (todos os
            passos ok) · resposta = primeira resposta do cliente em até 24h após
            o disparo, contada na hora do envio.
          </p>
        </>
      )}
    </div>
  );
}
