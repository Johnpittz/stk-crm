"use client";

/**
 * Painel lateral do atendimento — ATENDIMENTO AUTOMÁTICO, Fase 2 (13/12).
 *
 * É o formato que o João desenhou em 12/12 ("mais ou menos como
 * funciona aqui o Muse"): clicar num atendimento da ficha abre uma
 * GAVETA pela direita, SOBRE a ficha — a ficha continua montada atrás,
 * nada de trocar de tela/rota. Dentro, duas colunas:
 *
 *   CENTRO  — a conversa (ConversaAtendimento da Fase 1: bolhas, mídia
 *             por referência, checks e o selo da campanha), só leitura;
 *   DIREITA — o CONTEXTO daquele cliente: linhas (GD/usina/pasta),
 *             etapa atual do funil, propostas e os disparos que esse
 *             telefone já recebeu — tudo derivado do que a ficha já
 *             carrega e das mensagens do próprio fio.
 *
 * Responder continua no inbox do menu Atendimento (onde mora o envio).
 * Em tela estreita o painel ocupa a tela toda e o contexto vai para
 * BAIXO da conversa. Fecha pelo X, pelo fundo (clique fora) ou Esc.
 */
import { useCallback, useEffect, useState } from "react";
import {
  X,
  Phone,
  MessageCircle,
  Layers,
  TrendingUp,
  FileText,
  Megaphone,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  ConversaAtendimento,
  type MensagemConversa,
} from "./conversa-atendimento";
import {
  agruparDisparosRecebidos,
  type DisparoRecebido,
} from "@/lib/clientes/painel-atendimento";

export interface PropostaPainel {
  id: string;
  titulo: string;
  etapa?: string | null;
  valor?: number | null;
  data?: string | null;
}

export interface AxsPropostaPainel {
  id: string;
  status?: string | null;
  mensalidade?: number | null;
  data?: string | null;
}

function formatarData(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatarMoeda(valor?: number | null): string {
  if (valor == null) return "";
  return valor.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function SecaoTitulo({
  icon: Icon,
  children,
}: {
  icon: typeof Layers;
  children: React.ReactNode;
}) {
  return (
    <h4 className="text-xs font-semibold uppercase tracking-wide text-white/50 flex items-center gap-1.5">
      <Icon className="h-3.5 w-3.5 text-[#3B64CF]" />
      {children}
    </h4>
  );
}

export function PainelAtendimento({
  atendimentoId,
  instancia,
  telefone,
  nomeCliente,
  status,
  linhas,
  etapaFunil,
  propostas,
  axsPropostas,
  onFechar,
}: {
  atendimentoId: string;
  instancia?: string | null;
  telefone?: string | null;
  nomeCliente?: string | null;
  status?: string | null;
  /** Rótulos das linhas do cliente (lib/clientes/painel-atendimento). */
  linhas: string[];
  /** Etapa da oportunidade mais recente; null = fora do funil. */
  etapaFunil: string | null;
  propostas: PropostaPainel[];
  axsPropostas: AxsPropostaPainel[];
  onFechar: () => void;
}) {
  // Disparos recebidos: derivados das mensagens do fio quando a
  // conversa carrega (null = ainda carregando).
  const [disparos, setDisparos] = useState<DisparoRecebido[] | null>(null);

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFechar();
    };
    document.addEventListener("keydown", aoTeclar);
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      document.body.style.overflow = overflowAnterior;
    };
  }, [onFechar]);

  const aoCarregarMensagens = useCallback(
    (mensagens: MensagemConversa[], campanhas: Record<string, string>) => {
      setDisparos(agruparDisparosRecebidos(mensagens, campanhas));
    },
    []
  );

  const semContexto =
    linhas.length === 0 &&
    !etapaFunil &&
    propostas.length === 0 &&
    axsPropostas.length === 0;

  return (
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="Painel do atendimento"
      data-testid="painel-atendimento"
    >
      {/* Fundo: clicar fora fecha (a ficha segue montada atrás). */}
      <div
        data-testid="painel-fundo"
        onClick={onFechar}
        className="absolute inset-0 bg-black/60"
      />
      <div className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-white/10 bg-[#0c1322] shadow-2xl sm:w-[94vw] lg:w-[min(940px,94vw)]">
        {/* Cabeçalho */}
        <div className="flex items-start gap-3 border-b border-white/10 px-4 py-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold text-white">
                Atendimento
              </h3>
              {status && (
                <Badge className="bg-slate-500/20 text-slate-300 text-xs">
                  {status}
                </Badge>
              )}
              {instancia && (
                <Badge className="bg-purple-500/20 text-purple-300 text-xs">
                  {instancia}
                </Badge>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-3 text-xs text-white/50 flex-wrap">
              {nomeCliente && (
                <span className="text-white/70">{nomeCliente}</span>
              )}
              {telefone && (
                <span className="flex items-center gap-1">
                  <Phone className="h-3 w-3" />
                  {telefone}
                </span>
              )}
              <span className="flex items-center gap-1">
                <MessageCircle className="h-3 w-3" />
                Somente leitura — responder pelo menu Atendimento
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onFechar}
            aria-label="Fechar painel"
            className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo: conversa no centro, contexto à direita (no mobile, abaixo) */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          <section
            aria-label="Conversa"
            className="min-w-0 flex-1 px-4 pb-4 lg:overflow-y-auto"
          >
            <ConversaAtendimento
              atendimentoId={atendimentoId}
              instancia={instancia}
              onMensagensCarregadas={aoCarregarMensagens}
            />
          </section>

          <aside
            aria-label="Contexto do cliente"
            className="shrink-0 space-y-5 border-t border-white/10 bg-white/[0.02] px-4 py-4 lg:w-80 lg:overflow-y-auto lg:border-l lg:border-t-0"
          >
            {semContexto ? (
              <p className="text-xs text-white/40">
                Nenhum contexto registrado para este cliente ainda — sem
                linha, sem proposta e fora do funil por enquanto.
              </p>
            ) : (
              <>
                <div className="space-y-2">
                  <SecaoTitulo icon={Layers}>Linhas do cliente</SecaoTitulo>
                  {linhas.length === 0 ? (
                    <p className="text-xs text-white/40">
                      Nenhuma linha registrada.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {linhas.map((rotulo) => (
                        <Badge
                          key={rotulo}
                          className="border border-[#3B64CF]/40 bg-[#3B64CF]/15 text-xs text-[#a9c2ff]"
                        >
                          {rotulo}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <SecaoTitulo icon={TrendingUp}>Funil</SecaoTitulo>
                  {etapaFunil ? (
                    <Badge className="border border-yellow-500/30 bg-yellow-500/15 text-xs text-yellow-300">
                      {etapaFunil}
                    </Badge>
                  ) : (
                    <p className="text-xs text-white/40">
                      Sem oportunidade no funil.
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <SecaoTitulo icon={FileText}>Propostas</SecaoTitulo>
                  {propostas.length === 0 && axsPropostas.length === 0 ? (
                    <p className="text-xs text-white/40">
                      Nenhuma proposta registrada.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {propostas.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2"
                        >
                          <p className="truncate text-xs font-medium text-white">
                            {p.titulo}
                          </p>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-white/45 flex-wrap">
                            {p.etapa && <span>{p.etapa}</span>}
                            {p.valor != null && (
                              <span className="font-semibold text-[#8fb0ff]">
                                {formatarMoeda(p.valor)}
                              </span>
                            )}
                            {p.data && <span>{formatarData(p.data)}</span>}
                          </div>
                        </div>
                      ))}
                      {axsPropostas.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2"
                        >
                          <p className="text-xs font-medium text-white">
                            Proposta GD (AXS)
                          </p>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-white/45 flex-wrap">
                            {p.status && <span>{p.status}</span>}
                            {p.mensalidade != null && (
                              <span className="font-semibold text-[#8fb0ff]">
                                {formatarMoeda(p.mensalidade)}/mês
                              </span>
                            )}
                            {p.data && <span>{formatarData(p.data)}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="space-y-2">
              <SecaoTitulo icon={Megaphone}>Disparos recebidos</SecaoTitulo>
              {disparos === null ? (
                <p className="text-xs text-white/40">Carregando…</p>
              ) : disparos.length === 0 ? (
                <p className="text-xs text-white/40">
                  Nenhum disparo registrado neste fio.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {disparos.map((d) => (
                    <div
                      key={d.campaign_id || d.nome + d.data}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2"
                    >
                      <p className="truncate text-xs font-medium text-white">
                        📣 {d.nome}
                      </p>
                      <p className="mt-0.5 text-[11px] text-white/45">
                        {formatarData(d.data)} ·{" "}
                        {d.passos === 1
                          ? "1 mensagem"
                          : `${d.passos} mensagens`}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
