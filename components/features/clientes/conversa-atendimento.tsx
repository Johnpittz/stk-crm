"use client";

/**
 * Conversa do atendimento DENTRO da ficha do cliente — ATENDIMENTO
 * AUTOMÁTICO, Fase 1 (12/12). Somente leitura: responder continua no
 * inbox do menu Atendimento (onde mora o envio com todas as regras).
 *
 * Reaproveita as convenções do chat do inbox (chat-inline): resolução
 * da URL de mídia (Storage direto, CDN do WhatsApp via
 * /api/media-download, resto via /api/media), placeholder de mídia sem
 * legenda repetida e os checks de entregue/lido de lib/waha-webhook.
 * A novidade da Fase 1 é o SELO: mensagem com origem='disparo' mostra
 * de qual campanha ela veio (o worker grava origem + campaign_id).
 */
import { useEffect, useRef, useState } from "react";
import { Check, CheckCheck, Megaphone, MessageCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { mapearCheckmark, ehPlaceholderConteudo } from "@/lib/waha-webhook";

export interface MensagemConversa {
  id: string;
  remetente: string;
  conteudo: string;
  created_at: string;
  media_url?: string | null;
  media_type?: string | null;
  file_name?: string | null;
  ack_status?: string | null;
  origem?: string | null;
  campaign_id?: string | null;
}

/** URL exibível da mídia — mesma decisão do chat-inline do inbox. */
export function resolverUrlMidiaConversa(msg: MensagemConversa): string | null {
  if (!msg.media_url) return null;
  if (msg.media_url.includes("mmg.whatsapp.net")) {
    return `/api/media-download?msg_id=${msg.id}&type=${msg.media_type || "image"}`;
  }
  if (msg.media_url.startsWith("data:") || msg.media_url.includes("supabase.co/storage")) {
    return msg.media_url;
  }
  return `/api/media?url=${encodeURIComponent(msg.media_url)}&type=${msg.media_type || "image"}`;
}

function Midia({ msg }: { msg: MensagemConversa }) {
  if (!msg.media_type) return null;
  const url = resolverUrlMidiaConversa(msg);
  if (!url) {
    return <p className="text-xs text-white/40 italic mb-1">[mídia indisponível]</p>;
  }
  switch (msg.media_type) {
    case "image":
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Imagem da conversa" className="max-w-[240px] rounded-lg mb-1" />
      );
    case "audio": {
      // Áudio do WhatsApp (CDN) precisa do download com descriptografia;
      // o do disparo é URL pública do Storage e toca direto.
      const src = msg.media_url?.includes("supabase.co/storage")
        ? url
        : `/api/media-download?msg_id=${msg.id}&type=audio`;
      return (
        <audio controls preload="metadata" className="h-8 max-w-[240px] mb-1">
          <source src={src} />
        </audio>
      );
    }
    case "video":
      return <video src={url} controls className="max-w-[240px] rounded-lg mb-1" />;
    case "document":
      return (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="text-xs underline text-sky-300 block mb-1"
        >
          📄 {msg.file_name || "Documento"}
        </a>
      );
    default:
      return null;
  }
}

function Checks({ ack }: { ack?: string | null }) {
  const estado = mapearCheckmark(ack);
  if (estado === "lido") return <CheckCheck className="h-3.5 w-3.5 text-sky-300" aria-label="Lida" />;
  if (estado === "entregue") return <CheckCheck className="h-3.5 w-3.5 text-white/60" aria-label="Entregue" />;
  if (estado === "erro") return <span className="text-red-300 text-[10px] font-bold" aria-label="Erro no envio">!</span>;
  return <Check className="h-3.5 w-3.5 text-white/50" aria-label="Enviando" />;
}

export function ConversaAtendimento({
  atendimentoId,
  instancia,
  onMensagensCarregadas,
}: {
  atendimentoId: string;
  instancia?: string | null;
  /**
   * FASE 2 (13/12): o painel lateral usa as mensagens já carregadas
   * (e os nomes das campanhas do selo) para montar os "disparos
   * recebidos" da coluna de contexto — sem buscar nada de novo.
   */
  onMensagensCarregadas?: (
    mensagens: MensagemConversa[],
    campanhas: Record<string, string>
  ) => void;
}) {
  const [mensagens, setMensagens] = useState<MensagemConversa[]>([]);
  const [campanhas, setCampanhas] = useState<Record<string, string>>({});
  const [estado, setEstado] = useState<"carregando" | "ok" | "erro">("carregando");
  const supabase = createClient();
  // Ref para o callback não virar dependência do efeito de carga.
  const callbackRef = useRef(onMensagensCarregadas);
  callbackRef.current = onMensagensCarregadas;

  useEffect(() => {
    let vivo = true;
    (async () => {
      setEstado("carregando");
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) {
          if (vivo) setEstado("erro");
          return;
        }
        const res = await fetch(`/api/atendimentos/mensagens?atendimento_id=${atendimentoId}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const msgs: MensagemConversa[] = data.mensagens || [];
        if (!vivo) return;
        setMensagens(msgs);
        setEstado("ok");

        // Nomes das campanhas do selo (decoração: falhar não quebra a conversa)
        const ids = Array.from(
          new Set(msgs.map((m) => m.campaign_id).filter(Boolean))
        ) as string[];
        if (ids.length === 0) {
          callbackRef.current?.(msgs, {});
          return;
        }
        {
          const { data: camps } = await supabase
            .from("bulk_campaigns")
            .select("id, name")
            .in("id", ids);
          const mapa: Record<string, string> = camps
            ? Object.fromEntries(
                camps.map((c: { id: string; name: string }) => [c.id, c.name])
              )
            : {};
          if (vivo && camps) {
            setCampanhas(mapa);
          }
          if (vivo) callbackRef.current?.(msgs, mapa);
        }
      } catch {
        if (vivo) setEstado("erro");
      }
    })();
    return () => {
      vivo = false;
    };
  }, [atendimentoId, supabase]);

  if (estado === "carregando") {
    return <p className="text-xs text-white/40 py-3">Carregando conversa…</p>;
  }
  if (estado === "erro") {
    return <p className="text-xs text-red-300 py-3">Não foi possível carregar a conversa.</p>;
  }
  if (mensagens.length === 0) {
    return (
      <div className="flex items-center gap-2 text-white/40 text-xs py-3">
        <MessageCircle className="h-4 w-4 opacity-50" />
        Nenhuma mensagem registrada neste atendimento.
      </div>
    );
  }

  const formatarHora = (iso: string) =>
    new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const formatarDia = (iso: string) =>
    new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

  return (
    <div className="mt-3 rounded-xl bg-black/20 border border-white/5 p-3 space-y-2">
      {instancia && (
        <p className="text-[10px] uppercase tracking-wide text-white/30">
          Conversa via {instancia}
        </p>
      )}
      {mensagens.map((msg) => {
        const daEmpresa = msg.remetente === "vendedor" || msg.remetente === "operador";
        const deSistema = msg.remetente === "sistema";
        const ehDisparo = msg.origem === "disparo";
        const nomeCampanha = msg.campaign_id ? campanhas[msg.campaign_id] : null;
        const mostrarTexto = msg.conteudo && !ehPlaceholderConteudo(msg.conteudo);
        if (deSistema) {
          return (
            <div key={msg.id} className="flex justify-center">
              <span className="text-[11px] text-white/40 bg-white/5 rounded-full px-3 py-1">
                {msg.conteudo}
              </span>
            </div>
          );
        }
        return (
          <div key={msg.id} className={cn("flex", daEmpresa ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                daEmpresa
                  ? "bg-emerald-600/90 text-white rounded-br-sm"
                  : "bg-white/10 text-white rounded-bl-sm border border-white/10"
              )}
            >
              {ehDisparo && (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium bg-black/25 rounded-full px-2 py-0.5 mb-1.5">
                  <Megaphone className="h-3 w-3" />
                  {nomeCampanha ? `Campanha ${nomeCampanha}` : "Disparo em massa"}
                </span>
              )}
              <Midia msg={msg} />
              {mostrarTexto && <p className="whitespace-pre-wrap break-words">{msg.conteudo}</p>}
              <span
                className={cn(
                  "mt-1 flex items-center gap-1 justify-end text-[10px]",
                  daEmpresa ? "text-emerald-100/80" : "text-white/40"
                )}
              >
                {formatarDia(msg.created_at)} · {formatarHora(msg.created_at)}
                {daEmpresa && <Checks ack={msg.ack_status} />}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
