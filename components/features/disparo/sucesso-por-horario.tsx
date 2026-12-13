"use client";

/**
 * SUCESSO POR HORÁRIO (13/12/2026, pedido do João) — bloco da Visão
 * Geral do /disparo, logo abaixo do Painel de Envios: em qual hora do
 * dia os disparos rendem mais (enviados, taxa de sucesso sem os números
 * sem WhatsApp, lidos e respostas atribuídas). Os números vêm prontos
 * de /api/disparo/sucesso-horario (agregação em
 * lib/disparo/sucesso-horario.ts). Se a consulta falhar, o bloco SOME
 * — a Visão Geral nunca quebra por causa dele.
 *
 * COMPLEMENTO (13/12/2026, pedido das 11:19):
 * - PARTE 1: o bloco obedece à barra de filtros da Visão Geral — a
 *   página passa `filtros` e a rota recalcula com o recorte de TIPO,
 *   SESSÃO e PERÍODO (status e busca NÃO se aplicam à métrica: são da
 *   lista de disparos). Ao trocar o filtro, o bloco mostra um
 *   "Atualizando…" discreto e MANTÉM os números anteriores na tela
 *   (não some, não pisca).
 * - PARTE 2: controles PRÓPRIOS de exibição — ORDENAR as horas (hora
 *   do dia × maior sucesso × mais enviados × mais respostas) e CORTE
 *   mínimo (sucesso ≥ 30/50/70% e/ou envios ≥ 10/50) para esconder as
 *   horas fracas. Ordenação e corte são SÓ exibição: a estrela de
 *   "Melhor horário" continua vindo do critério da lib sobre o
 *   conjunto devolvido pela rota (já recortado pela barra da tela) —
 *   se o corte esconder a hora da estrela, ela some junto, sem mudar
 *   de lugar.
 *
 * CORREÇÃO VISUAL (13/12/2026, print das 12:14): os três selects
 * NATIVOS da Parte 2 estavam "meio invisíveis" em repouso — fundo
 * white/5 e borda white/10 quase somem no cartão escuro, a lista
 * aberta era a do sistema operacional (fundo branco destoando do
 * tema, com área vazia embaixo das opções) e os rótulos viviam em
 * white/40 a 11px. Trocados pelo Select (Radix) que as barras de
 * filtro da própria tela usam, com rótulos legíveis — SÓ
 * apresentação: valores, opções e comportamento idênticos.
 */
import { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import {
  aplicarCorteHorario,
  ordenarLinhasHorario,
  CORTE_HORARIO_INICIAL,
  type CorteHorario,
  type OrdenacaoHorario,
  type ResultadoSucessoHorario,
} from "@/lib/disparo/sucesso-horario";
import type { FiltrosDisparos } from "@/lib/disparo/filtros-disparos";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

function formatarBase(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/**
 * Query da rota a partir da barra da tela: só tipo/sessão/período, e
 * só quando fogem do padrão — sem nenhum, a URL é a de sempre e a
 * rota responde exatamente como antes do complemento.
 */
export function querySucessoHorario(filtros?: FiltrosDisparos): string {
  if (!filtros) return "";
  const params = new URLSearchParams();
  if (filtros.tipo !== "todos") params.set("tipo", filtros.tipo);
  if (filtros.sessao !== "todas") params.set("sessao", filtros.sessao);
  if (filtros.periodo !== "tudo") params.set("periodo", filtros.periodo);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

// O MESMO padrão visual dos selects da barra de filtros da tela
// (barra-filtros-visao-geral.tsx): superfície white/5, borda white/10
// e texto branco — no gatilho Radix, que desenha a própria seta e a
// lista no tema escuro (o <select> nativo antigo quase sumia em
// repouso e abria a lista branca do sistema operacional).
const triggerCls = "bg-white/5 border-white/10 text-white";

export function SucessoPorHorario({ filtros }: { filtros?: FiltrosDisparos }) {
  const [dados, setDados] = useState<ResultadoSucessoHorario | null>(null);
  const [falhou, setFalhou] = useState(false);
  // Recarregando com filtro novo: mantém os números na tela e só
  // sinaliza discreto no cabeçalho (sem piscar o bloco inteiro).
  const [atualizando, setAtualizando] = useState(false);
  // PARTE 2 — controles de exibição (não mudam a estrela).
  const [ordenacao, setOrdenacao] = useState<OrdenacaoHorario>("hora");
  const [corte, setCorte] = useState<CorteHorario>(CORTE_HORARIO_INICIAL);
  const primeiraCarga = useRef(true);

  const query = querySucessoHorario(filtros);

  useEffect(() => {
    let vivo = true;
    if (!primeiraCarga.current) setAtualizando(true);
    (async () => {
      try {
        const res = await fetch(`/api/disparo/sucesso-horario${query}`);
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as ResultadoSucessoHorario;
        if (vivo) {
          setDados(json);
          setFalhou(false);
        }
      } catch {
        // Na primeira carga, falhar some o bloco (comportamento de
        // sempre); numa troca de filtro, mantém os números anteriores.
        if (vivo && primeiraCarga.current) setFalhou(true);
      } finally {
        if (vivo) {
          primeiraCarga.current = false;
          setAtualizando(false);
        }
      }
    })();
    return () => {
      vivo = false;
    };
  }, [query]);

  if (falhou) return null;

  const { visiveis, escondidas } = dados
    ? aplicarCorteHorario(dados.linhas, corte)
    : { visiveis: [], escondidas: 0 };
  const linhasExibidas = ordenarLinhasHorario(visiveis, ordenacao);
  const maxEnviados = dados
    ? Math.max(1, ...dados.linhas.map((l) => l.enviados))
    : 1;

  return (
    <div className="bg-[#0f1d32] border border-white/10 rounded-lg p-4 overflow-hidden">
      <div className="flex items-baseline justify-between mb-1">
        <h2 className="text-lg font-semibold text-white flex items-center gap-2">
          <Clock className="h-5 w-5 text-white/50" />
          Sucesso por horário
          {atualizando && (
            <span className="text-xs font-normal text-white/40">Atualizando…</span>
          )}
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
          {/* PARTE 2 — ordenação e corte, só de exibição (a estrela de
              "Melhor horário" não muda com eles). */}
          <div className="flex flex-wrap items-end gap-3 mt-3">
            <div className="space-y-1">
              <Label className="text-xs text-white/60">Ordenar por</Label>
              <Select
                value={ordenacao}
                onValueChange={(v) => setOrdenacao(v as OrdenacaoHorario)}
              >
                <SelectTrigger aria-label="Ordenar por" className={`w-[160px] ${triggerCls}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hora">Hora do dia</SelectItem>
                  <SelectItem value="sucesso">Maior sucesso</SelectItem>
                  <SelectItem value="enviados">Mais enviados</SelectItem>
                  <SelectItem value="respostas">Mais respostas</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-white/60">Sucesso mínimo</Label>
              <Select
                value={String(corte.sucessoMin)}
                onValueChange={(v) =>
                  setCorte((c) => ({ ...c, sucessoMin: Number(v) }))
                }
              >
                <SelectTrigger aria-label="Sucesso mínimo" className={`w-[120px] ${triggerCls}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Todos</SelectItem>
                  <SelectItem value="30">≥ 30%</SelectItem>
                  <SelectItem value="50">≥ 50%</SelectItem>
                  <SelectItem value="70">≥ 70%</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-white/60">Envios mínimos</Label>
              <Select
                value={String(corte.enviosMin)}
                onValueChange={(v) =>
                  setCorte((c) => ({ ...c, enviosMin: Number(v) }))
                }
              >
                <SelectTrigger aria-label="Envios mínimos" className={`w-[120px] ${triggerCls}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Todos</SelectItem>
                  <SelectItem value="10">≥ 10</SelectItem>
                  <SelectItem value="50">≥ 50</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {escondidas > 0 && (
              <p className="text-[11px] text-white/40 pb-1.5">
                {escondidas} {escondidas === 1 ? "hora escondida" : "horas escondidas"}{" "}
                pelo corte
              </p>
            )}
          </div>

          {linhasExibidas.length === 0 ? (
            <p className="text-sm text-white/40 py-4">
              Nenhuma hora passa no corte escolhido — afrouxe o sucesso ou os
              envios mínimos para ver as horas de novo.
            </p>
          ) : (
            <div className="space-y-1.5 mt-3">
              {linhasExibidas.map((l) => {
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
          )}
          <p className="text-xs text-white/30 mt-3">
            Base: {dados.totalEnviados.toLocaleString("pt-BR")} contatos enviados
            {dados.baseDesde ? <> desde {formatarBase(dados.baseDesde)}</> : null} ·
            números sem WhatsApp fora da conta · contagem por contato (todos os
            passos ok) · resposta = primeira resposta do cliente em até 24h após
            o disparo, contada na hora do envio · ordenar e cortar acima é só
            exibição — o ★ Melhor horário não muda com eles.
          </p>
        </>
      )}
    </div>
  );
}
