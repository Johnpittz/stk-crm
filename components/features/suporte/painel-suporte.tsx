"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LifeBuoy, Send, Volume2, VolumeX } from "lucide-react";
import type { ConversaSuporte, MensagemSuporte } from "@/lib/suporte/tipos";

/**
 * Painel de Suporte (/suporte) — tela de quem ATENDE (admin/diretor),
 * feita para ficar aberta o dia todo:
 * - consulta as conversas a cada 8s;
 * - quando o total de não lidas AUMENTA, toca um som (dois bipes) —
 *   o navegador só libera áudio depois de um clique, então o som é
 *   armado no botão "Ativar som";
 * - enquanto houver não lidas, o título da aba pisca com a contagem.
 *
 * Visual no tema escuro do painel (mesma paleta da Fila AXS:
 * cartões #14233c / borda #1c2e4a / destaque #3B64CF).
 */
export function PainelSuporte() {
  const [conversas, setConversas] = useState<ConversaSuporte[]>([]);
  const [total, setTotal] = useState(0);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [fio, setFio] = useState<MensagemSuporte[]>([]);
  const [resposta, setResposta] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [semPermissao, setSemPermissao] = useState(false);
  const [somAtivo, setSomAtivo] = useState(false);

  const totalAnteriorRef = useRef<number | null>(null);
  const somAtivoRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const tituloOriginalRef = useRef<string>("");
  const selecionadoRef = useRef<string | null>(null);
  const fimRef = useRef<HTMLDivElement | null>(null);

  const tocarSom = useCallback(() => {
    if (!somAtivoRef.current) return;
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") void ctx.resume();
      [0, 0.28].forEach((atraso) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = 880;
        const t = ctx.currentTime + atraso;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        osc.start(t);
        osc.stop(t + 0.22);
      });
    } catch {
      // sem áudio disponível: o título piscando continua avisando
    }
  }, []);

  const carregarFio = useCallback(async (usuarioId: string) => {
    try {
      const res = await fetch(
        `/api/suporte/painel?usuario=${encodeURIComponent(usuarioId)}`
      );
      if (!res.ok) return;
      const data = await res.json();
      setFio(data.mensagens ?? []);
    } catch {
      // tenta de novo na próxima rodada
    }
  }, []);

  const carregarConversas = useCallback(async () => {
    try {
      const res = await fetch("/api/suporte/painel");
      if (res.status === 403) {
        setSemPermissao(true);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      const novoTotal: number = data.total_nao_lidas ?? 0;
      const anterior = totalAnteriorRef.current;
      if (anterior !== null && novoTotal > anterior) tocarSom();
      totalAnteriorRef.current = novoTotal;
      setConversas(data.conversas ?? []);
      setTotal(novoTotal);
      const sel = selecionadoRef.current;
      if (sel) void carregarFio(sel);
    } catch {
      // idem
    }
  }, [carregarFio, tocarSom]);

  useEffect(() => {
    tituloOriginalRef.current = document.title;
    void carregarConversas();
    const id = setInterval(() => void carregarConversas(), 8000);
    return () => clearInterval(id);
  }, [carregarConversas]);

  // Título da aba piscando enquanto houver não lidas.
  useEffect(() => {
    if (total <= 0) return;
    let ligado = false;
    const id = setInterval(() => {
      ligado = !ligado;
      document.title = ligado
        ? `(${total}) Suporte: mensagem nova!`
        : tituloOriginalRef.current;
    }, 1000);
    return () => {
      clearInterval(id);
      document.title = tituloOriginalRef.current;
    };
  }, [total]);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [fio.length]);

  function armarSom() {
    somAtivoRef.current = true;
    setSomAtivo(true);
    // Um bipe de confirmação já destrava o áudio do navegador.
    setTimeout(() => tocarSom(), 50);
  }

  async function abrirConversa(usuarioId: string) {
    setSelecionado(usuarioId);
    selecionadoRef.current = usuarioId;
    setErro("");
    await carregarFio(usuarioId);
    try {
      await fetch("/api/suporte/painel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuarioId, acao: "lidas" }),
      });
      setConversas((atuais) =>
        atuais.map((c) =>
          c.usuario_id === usuarioId ? { ...c, nao_lidas: 0 } : c
        )
      );
      setTotal((t) => {
        const conv = conversas.find((c) => c.usuario_id === usuarioId);
        const novo = Math.max(0, t - (conv?.nao_lidas ?? 0));
        totalAnteriorRef.current = novo;
        return novo;
      });
    } catch {
      // a próxima consulta corrige os contadores
    }
  }

  async function responder() {
    const limpo = resposta.trim();
    if (!limpo || !selecionado || enviando) return;
    setEnviando(true);
    setErro("");
    try {
      const res = await fetch("/api/suporte/painel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuarioId: selecionado, texto: limpo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErro(data.error || "Não foi possível enviar. Tente de novo.");
        return;
      }
      if (data.mensagem) {
        setFio((atuais) => [...atuais, data.mensagem]);
      }
      setResposta("");
      void carregarConversas();
    } catch {
      setErro("Não foi possível enviar. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  if (semPermissao) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-[#1c2e4a] bg-[#14233c] p-8 text-center">
        <LifeBuoy className="mx-auto mb-3 h-8 w-8 text-slate-600" />
        <p className="font-medium text-slate-100">
          Este painel é só para admin e diretor.
        </p>
        <p className="mt-1 text-sm text-slate-400">
          Para pedir ajuda, use a Central de Ajuda → aba Suporte.
        </p>
      </div>
    );
  }

  const conversaAtual = conversas.find((c) => c.usuario_id === selecionado);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#3B64CF]">
          <LifeBuoy className="h-5 w-5 text-white" />
        </div>
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-xl font-bold text-white">
            Painel de Suporte
            {total > 0 && (
              <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">
                {total} nova{total > 1 ? "s" : ""}
              </span>
            )}
          </h1>
          <p className="text-sm text-slate-400">
            Pode deixar esta tela aberta: ela avisa sozinha quando alguém
            escreve.
          </p>
        </div>
        {somAtivo ? (
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-sm font-medium text-emerald-300">
            <Volume2 className="h-4 w-4" /> Som ativado
          </span>
        ) : (
          <Button
            onClick={armarSom}
            variant="outline"
            className="gap-1.5 border-[#1c2e4a] bg-transparent text-slate-200 hover:bg-white/5 hover:text-white"
          >
            <VolumeX className="h-4 w-4" /> Ativar som de aviso
          </Button>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        {/* Lista de conversas */}
        <div className="overflow-hidden rounded-xl border border-[#1c2e4a] bg-[#14233c]">
          {conversas.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">
              Nenhuma conversa ainda. Quando alguém escrever na Ajuda →
              Suporte, aparece aqui.
            </p>
          ) : (
            <ul className="divide-y divide-white/5">
              {conversas.map((c) => (
                <li key={c.usuario_id}>
                  <button
                    onClick={() => void abrirConversa(c.usuario_id)}
                    className={`w-full px-4 py-3 text-left transition-colors hover:bg-white/5 ${
                      selecionado === c.usuario_id ? "bg-white/10" : ""
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-slate-100">
                        {c.nome}
                      </span>
                      {c.nao_lidas > 0 && (
                        <span className="shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                          {c.nao_lidas}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-sm text-slate-400">
                      {c.ultima
                        ? `${c.ultima.autor === "suporte" ? "Você: " : ""}${c.ultima.texto}`
                        : ""}
                    </span>
                    {c.ultima && (
                      <span className="mt-0.5 block text-[11px] text-slate-500">
                        {new Date(c.ultima.created_at).toLocaleString(
                          "pt-BR",
                          {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          }
                        )}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Fio da conversa selecionada */}
        <div className="flex min-h-[420px] flex-col rounded-xl border border-[#1c2e4a] bg-[#14233c]">
          {!selecionado ? (
            <p className="flex flex-1 items-center justify-center p-8 text-center text-sm text-slate-500">
              Escolha uma conversa ao lado para ler e responder.
            </p>
          ) : (
            <>
              <div className="border-b border-white/5 px-4 py-3">
                <p className="font-medium text-slate-100">
                  {conversaAtual?.nome}
                </p>
                <p className="text-xs text-slate-500">
                  {conversaAtual?.email}
                  {conversaAtual?.cargo ? ` · ${conversaAtual.cargo}` : ""}
                </p>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {fio.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.autor === "suporte" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm ${
                        m.autor === "suporte"
                          ? "rounded-br-md bg-[#3B64CF] text-white"
                          : "rounded-bl-md bg-white/10 text-slate-100"
                      }`}
                    >
                      <p className="whitespace-pre-wrap break-words">
                        {m.texto}
                      </p>
                      <p
                        className={`mt-1 text-right text-[11px] ${
                          m.autor === "suporte"
                            ? "text-white/60"
                            : "text-slate-400"
                        }`}
                      >
                        {new Date(m.created_at).toLocaleString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={fimRef} />
              </div>
              <div className="border-t border-white/5 p-3">
                {erro && (
                  <p className="mb-2 text-sm text-red-300">{erro}</p>
                )}
                <div className="flex items-end gap-2">
                  <Textarea
                    value={resposta}
                    onChange={(e) => setResposta(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void responder();
                      }
                    }}
                    placeholder="Escreva a resposta..."
                    rows={2}
                    maxLength={2000}
                    className="resize-none border-[#1c2e4a] bg-[#0d1a2e] text-slate-100 placeholder:text-slate-500 focus-visible:ring-[#3B64CF]"
                  />
                  <Button
                    onClick={() => void responder()}
                    disabled={enviando || !resposta.trim()}
                    className="bg-[#3B64CF] hover:bg-[#2f55b3]"
                  >
                    <Send className="mr-1.5 h-4 w-4" />
                    {enviando ? "Enviando..." : "Responder"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
