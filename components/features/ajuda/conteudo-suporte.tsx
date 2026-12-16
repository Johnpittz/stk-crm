"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LifeBuoy, Send } from "lucide-react";
import type { MensagemSuporte } from "@/lib/suporte/tipos";

/**
 * Aba "Suporte" da Central de Ajuda: a conversa contínua da pessoa
 * com a equipe de suporte. Ela escreve aqui; a resposta aparece no
 * mesmo fio (a tela se atualiza sozinha a cada 15s e o sino avisa).
 */
export function ConteudoSuporte() {
  const [mensagens, setMensagens] = useState<MensagemSuporte[]>([]);
  const [texto, setTexto] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const fimRef = useRef<HTMLDivElement | null>(null);

  const carregar = useCallback(async (marcarLidas: boolean) => {
    try {
      const res = await fetch("/api/suporte");
      if (!res.ok) return;
      const data = await res.json();
      setMensagens(data.mensagens ?? []);
      if (marcarLidas) {
        // Abrir a aba = ler as respostas do suporte.
        fetch("/api/suporte", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ acao: "lidas" }),
        }).catch(() => {});
      }
    } catch {
      // mantém o que já está na tela; a próxima rodada tenta de novo
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar(true);
    const id = setInterval(() => carregar(false), 15000);
    return () => clearInterval(id);
  }, [carregar]);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [mensagens.length]);

  async function enviar() {
    const limpo = texto.trim();
    if (!limpo || enviando) return;
    setEnviando(true);
    setErro("");
    try {
      const res = await fetch("/api/suporte", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texto: limpo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErro(data.error || "Não foi possível enviar. Tente de novo.");
        return;
      }
      if (data.mensagem) {
        setMensagens((atuais) => [...atuais, data.mensagem]);
      }
      setTexto("");
    } catch {
      setErro("Não foi possível enviar. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#15317B]">
          <LifeBuoy className="h-5 w-5 text-white" />
        </div>
        <div>
          <h2 className="font-semibold text-slate-900">Falar com o suporte</h2>
          <p className="text-sm text-slate-500">
            Travou em alguma tela, deu algum erro ou ficou alguma dúvida?
            Escreva aqui embaixo — a mensagem chega direto para a equipe de
            suporte e a resposta aparece nesta mesma conversa.
          </p>
        </div>
      </div>

      <div className="flex min-h-[280px] flex-col rounded-xl border border-slate-200 bg-white">
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {carregando ? (
            <p className="py-8 text-center text-sm text-slate-400">
              Carregando a conversa...
            </p>
          ) : mensagens.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              Nenhuma mensagem ainda. Escreva a primeira aqui embaixo.
            </p>
          ) : (
            mensagens.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.autor === "usuario" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm ${
                    m.autor === "usuario"
                      ? "rounded-br-md bg-[#15317B] text-white"
                      : "rounded-bl-md bg-slate-100 text-slate-800"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.texto}</p>
                  <p
                    className={`mt-1 text-right text-[11px] ${
                      m.autor === "usuario" ? "text-white/60" : "text-slate-400"
                    }`}
                  >
                    {m.autor === "suporte" ? "Suporte · " : ""}
                    {new Date(m.created_at).toLocaleString("pt-BR", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </div>
            ))
          )}
          <div ref={fimRef} />
        </div>

        <div className="border-t border-slate-200 p-3">
          {erro && <p className="mb-2 text-sm text-red-600">{erro}</p>}
          <div className="flex items-end gap-2">
            <Textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar();
                }
              }}
              placeholder="Descreva o que aconteceu..."
              rows={2}
              maxLength={2000}
              className="resize-none"
            />
            <Button
              onClick={enviar}
              disabled={enviando || !texto.trim()}
              className="bg-[#15317B] hover:bg-[#10255e]"
            >
              <Send className="mr-1.5 h-4 w-4" />
              {enviando ? "Enviando..." : "Enviar"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
