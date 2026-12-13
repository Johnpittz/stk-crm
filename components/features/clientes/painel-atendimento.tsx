"use client";

/**
 * Painel do atendimento — ATENDIMENTO AUTOMÁTICO, Fase 2 (13/12) com o
 * AJUSTE DE FORMATO do mesmo dia (feedback do João com print).
 *
 * É o formato que o João desenhou em 12/12 ("mais ou menos como
 * funciona aqui o Muse"): clicar num atendimento da ficha abre o
 * atendimento AO LADO dela — a tela se DIVIDE. A ficha ENCOLHE e
 * continua visível e utilizável à esquerda; o painel é um <aside>
 * ACOPLADO ao layout (sticky, altura da viewport, rolagem própria),
 * SEM fundo escuro, SEM sobreposição e SEM travar a rolagem do corpo.
 * Fechar devolve a ficha à largura total, no mesmo estado.
 *
 * Dentro do painel, duas colunas quando há largura de sobra (2xl):
 *
 *   CENTRO  — a conversa (ConversaAtendimento da Fase 1: bolhas, mídia
 *             por referência, checks e o selo da campanha), só leitura;
 *   DIREITA — o CONTEXTO daquele cliente: linhas (GD/usina/pasta),
 *             etapa atual do funil, propostas e os disparos que esse
 *             telefone já recebeu — tudo derivado do que a ficha já
 *             carrega e das mensagens do próprio fio.
 *
 * Em telas médias o contexto empilha ABAIXO da conversa, dentro do
 * painel (a conversa nunca fica ilegível). Em tela estreita não há o
 * que dividir: o painel ocupa a tela toda (fixed). Responder continua
 * no inbox do menu Atendimento (onde mora o envio). Fecha pelo X ou Esc.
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

  // Esc fecha. Sem trava de rolagem do corpo: o painel é parte do
  // layout (acoplado), não uma camada modal sobre a página.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFechar();
    };
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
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
    <aside
      aria-label="Painel do atendimento"
      data-testid="painel-atendimento"
      className="fixed inset-0 z-50 flex flex-col bg-[#0c1322] lg:inset-auto lg:sticky lg:top-24 lg:z-auto lg:h-[calc(100dvh-7.5rem)] lg:w-[clamp(540px,60%,1060px)] lg:shrink-0 lg:rounded-2xl lg:border lg:border-white/10"
    >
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

        {/* Corpo: conversa no centro e contexto à direita quando o
            painel está largo (2xl); abaixo disso o contexto empilha
            dentro do painel, sob a conversa */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto 2xl:flex-row 2xl:overflow-hidden">
          <section
            aria-label="Conversa"
            className="min-w-0 flex-1 px-4 pb-4 2xl:overflow-y-auto"
          >
            <ConversaAtendimento
              atendimentoId={atendimentoId}
              instancia={instancia}
              onMensagensCarregadas={aoCarregarMensagens}
            />
          </section>

          <aside
            aria-label="Contexto do cliente"
            className="shrink-0 space-y-5 border-t border-white/10 bg-white/[0.02] px-4 py-4 2xl:w-80 2xl:overflow-y-auto 2xl:border-l 2xl:border-t-0"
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
    </aside>
  );
}
