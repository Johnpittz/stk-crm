"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Input } from "@/components/ui/input";
import { PerformanceRealTime } from "@/components/features/atendimento/performance-realtime";
import { ListaAtendimentosLateral } from "@/components/features/atendimento/lista-atendimentos-lateral";
import { ChatInline } from "@/components/features/atendimento/chat-inline";
import { TogglePresenca } from "@/components/features/atendimento/toggle-presenca";
import { ToggleIA } from "@/components/features/atendimento/toggle-ia";
import { PainelContato } from "@/components/features/atendimento/painel-contato";
import { FiltroEtiquetas } from "@/components/features/atendimento/filtro-etiquetas";
import { Search, Calendar, HelpCircle, Bell, Smartphone, UserPlus, Clock, X } from "lucide-react";
import { SimularWhatsAppModal } from "@/components/features/atendimento/simular-whatsapp-modal";
import { BuscarContatosWhatsApp } from "@/components/features/atendimento/buscar-contatos-whatsapp";
import { createClient } from "@/lib/supabase/client";
import { useUserProfile } from "@/lib/user-profile-context";
import {
  estaSemResposta,
  contarSemResposta,
  JANELA_SEM_RESPOSTA_HORAS,
} from "@/lib/atendimentos/sem-resposta";
import { silenciosoNaRecarga } from "@/lib/performance/regras-recarga";

interface Atendimento {
  id: string;
  telefone_cliente: string;
  nome_cliente: string;
  assunto: string;
  ultima_mensagem: string;
  ultima_mensagem_data: string;
  status: string;
  transbordado: boolean;
  nao_lido: boolean;
  vendedor_interagiu: boolean;
  ultima_mensagem_remetente: string | null;
  data_fechamento?: string | null;
  instancia?: string | null;
  clientes: { id: string; nome_razao_social: string; telefone: string | null; celular: string | null } | null;
}

interface InstanciaWhatsApp {
  id: string;
  name: string;
  number: string;
  status: string;
}

export default function AtendimentoPage() {
  const userProfile = useUserProfile();
  const [atendimentos, setAtendimentos] = useState<Atendimento[]>([]);
  const [loadingAtendimentos, setLoadingAtendimentos] = useState(true);
  const supabase = createClient();

  // Filtros gerais (busca + data — status agora é por componente)
  const [busca, setBusca] = useState("");
  const [dataInicio, setDataInicio] = useState("");
  const [dataFim, setDataFim] = useState("");

  // Estado do chat inline e painel de contato
  const [atendimentoChat, setAtendimentoChat] = useState<Atendimento | null>(null);
  const [painelContatoAberto, setPainelContatoAberto] = useState(true);
  // 19/10 — em telas < 1280px (notebook comum) o painel direito vira
  // OVERLAY por cima do chat: abrir as três colunas de uma vez escondia
  // a conversa.
  useEffect(() => {
    if (window.innerWidth < 1280) setPainelContatoAberto(false);
  }, []);
  const [etiquetaFiltro, setEtiquetaFiltro] = useState<string | null>(null);
  // C1 (Fase 1) — mostrar só as conversas em que o cliente está há 24h+ esperando
  const [apenasSemResposta, setApenasSemResposta] = useState(false);
  const [atendimentosComEtiquetas, setAtendimentosComEtiquetas] = useState<Record<string, string[]>>({});

  // Mensagens do chat aberto (carregadas junto com o polling)
  const [mensagensChat, setMensagensChat] = useState<any[]>([]);

  // Dados do perfil vêm do context (server-side)
  const userCargo = userProfile?.cargo || "";
  const userInstance = userProfile?.whatsapp_instance || null;

  // Estado do seletor de instância WhatsApp
  const [instancias, setInstancias] = useState<InstanciaWhatsApp[]>([]);
  const [instanciaSelecionada, setInstanciaSelecionada] = useState<string>("todas");

  // Estado do modal de busca de contatos
  const [buscarContatosAberto, setBuscarContatosAberto] = useState(false);

  // Ref para controlar se deve atualizar a lista durante polling
  const isChatOpenRef = useRef(false);
  const atendimentosMapRef = useRef<Map<string, Atendimento>>(new Map());
  const chatIdRef = useRef<string>("");
  const mountedRef = useRef(true);
  // Primeira carga já pedida? (para mostrar loading só uma vez)
  const primeiraCargaRef = useRef(false);

  // Manter ref do chatId atualizado
  useEffect(() => {
    chatIdRef.current = atendimentoChat?.id || "";
  }, [atendimentoChat?.id]);

  // Cleanup ref — e REARMA no montar.
  // 28/11: só o cleanup existia e nada voltava `current` para `true`. O Next
  // 14 liga o React StrictMode por padrão, e o React 18 roda
  // montar → desmontar → montar SEM reexecutar o corpo do componente — o
  // `useRef(true)` inicial não roda de novo, o ref ficava `false` para
  // sempre, e TODO fetchPageData era descartado em
  // `if (!mountedRef.current) return;` (o loader também não saía, pela
  // mesma guarda no finally). Sintoma na tela: "Todas (0)" + "Carregando..."
  // eternos mesmo com a API devolvendo 200 conversas.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Buscar dados — SEM AbortController, simples e direto
  const fetchPageData = useCallback(async (silent = false) => {
    if (!silent) setLoadingAtendimentos(true);
    try {
      const chatId = chatIdRef.current;
      const url = chatId 
        ? `/api/atendimentos/page-data?atendimento_id=${chatId}`
        : "/api/atendimentos/page-data";
      
      const res = await fetch(url);
      if (!res.ok) {
        console.error("Page-data error:", res.status);
        return;
      }
      
      const data = await res.json();
      
      if (!mountedRef.current) return;
      
      // Atendimentos
      const novosAtendimentos = data.atendimentos || [];
      const newMap = new Map<string, Atendimento>();
      for (const a of novosAtendimentos) {
        newMap.set(a.id, a);
      }
      atendimentosMapRef.current = newMap;
      setAtendimentos(novosAtendimentos.map((a: Atendimento) => newMap.get(a.id) || a));
      
      // Atualizar chat se aberto
      if (chatIdRef.current) {
        const atualizado = newMap.get(chatIdRef.current);
        if (atualizado) setAtendimentoChat(atualizado);
      }
      
      // Mensagens do chat
      setMensagensChat(data.mensagens || []);
      
      // Etiquetas
      setAtendimentosComEtiquetas(data.etiquetas || {});
      
      // Instâncias
      if (data.instancias && data.instancias.length > 0) {
        setInstancias(data.instancias);
      }
    } catch (err) {
      console.error("Erro ao buscar dados:", err);
    } finally {
      if (mountedRef.current) setLoadingAtendimentos(false);
    }
  }, []);

  // Carregar dados na montagem E ao abrir/fechar chat — UM efeito só.
  // Antes eram DOIS e o `page-data` saía 2× a cada entrada (medido: 1.655 ms +
  // 1.092 ms, com as duas chamadas da mesma função se enfileirando).
  useEffect(() => {
    fetchPageData(silenciosoNaRecarga(primeiraCargaRef.current));
    primeiraCargaRef.current = true;
  }, [fetchPageData, atendimentoChat?.id]);

  // C1 — quantas conversas estão com a bola com a gente (24h+)
  const totalSemResposta = useMemo(
    () => contarSemResposta(atendimentos),
    [atendimentos]
  );

  // Filtrar atendimentos com useMemo para estabilidade
  const atendimentosFiltrados = useMemo(() => {
    return atendimentos.filter((a) => {
      const termo = busca.toLowerCase().trim();
      const matchBusca =
        !termo ||
        a.nome_cliente?.toLowerCase().includes(termo) ||
        a.telefone_cliente?.toLowerCase().includes(termo) ||
        a.assunto?.toLowerCase().includes(termo) ||
        a.ultima_mensagem?.toLowerCase().includes(termo);

      let matchData = true;
      if (dataInicio || dataFim) {
        const dataMsg = a.ultima_mensagem_data
          ? new Date(a.ultima_mensagem_data)
          : null;
        if (dataMsg) {
          const inicio = dataInicio ? new Date(dataInicio + "T00:00:00") : null;
          const fim = dataFim ? new Date(dataFim + "T23:59:59") : null;
          if (inicio && dataMsg < inicio) matchData = false;
          if (fim && dataMsg > fim) matchData = false;
        }
      }

      // Filtro por etiqueta
      let matchEtiqueta = true;
      if (etiquetaFiltro) {
        const etiquetasDoAtendimento = atendimentosComEtiquetas[a.id] || [];
        matchEtiqueta = etiquetasDoAtendimento.includes(etiquetaFiltro);
      }

      // Filtro por instância
      let matchInstancia = true;
      if (instanciaSelecionada && instanciaSelecionada !== "todas") {
        matchInstancia = a.instancia === instanciaSelecionada;
      }

      // Filtro "Sem resposta (24h)"
      const matchSemResposta = !apenasSemResposta || estaSemResposta(a);

      return matchBusca && matchData && matchEtiqueta && matchInstancia && matchSemResposta;
    });
  }, [atendimentos, busca, dataInicio, dataFim, etiquetaFiltro, atendimentosComEtiquetas, instanciaSelecionada, apenasSemResposta]);

  // Polling: atualiza lista a cada 15s em background (sem loading visual)
  useEffect(() => {
    const interval = setInterval(() => {
      fetchPageData(true);
    }, 15000);
    return () => clearInterval(interval);
  }, [fetchPageData]);

  const handleAbrirChat = useCallback(async (a: Atendimento) => {
    const atual = atendimentosMapRef.current.get(a.id) || a;
    setAtendimentoChat(atual);

    // Marcar como lido (nao_lido = false)
    if (atual.nao_lido) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        await fetch("/api/atendimentos", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ id: atual.id, nao_lido: false }),
        });
        setAtendimentos((prev) =>
          prev.map((at) => (at.id === atual.id ? { ...at, nao_lido: false } : at))
        );
      } catch (err) {
        console.error("Erro ao marcar como lido:", err);
      }
    }
  }, [supabase]);

  // Handler para quando um contato é selecionado no modal
  const handleContatoSelecionado = useCallback(async (contact: any) => {
    // Extrair telefone do JID
    const telefone = contact.remoteJid
      .replace("@s.whatsapp.net", "")
      .replace("@lid", "");

    // Criar novo atendimento
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch("/api/atendimentos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          telefone_cliente: telefone,
          nome_cliente: contact.pushName || "", // ITEM 4: tela mostra "CLIENTE - <número>"
          instancia: instanciaSelecionada !== "todas" ? instanciaSelecionada : undefined,
        }),
      });

      if (res.ok) {
        const novoAtendimento = await res.json();
        // Atualizar lista e abrir chat
        await fetchPageData();
        if (novoAtendimento?.id) {
          setAtendimentoChat(novoAtendimento);
        }
      }
    } catch (err) {
      console.error("Erro ao criar atendimento:", err);
    }
  }, [supabase, instanciaSelecionada, fetchPageData]);

  const handleFecharAtendimento = async (id: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const res = await fetch("/api/atendimentos", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ id, status: "fechado" }),
      });

      if (res.ok) {
        setAtendimentoChat(null);
        await fetchPageData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Data de hoje formatada (client-only para evitar hydration mismatch)
  const [hoje, setHoje] = useState("");
  useEffect(() => {
    setHoje(
      new Date().toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "2-digit",
        month: "long",
        year: "numeric",
      })
    );
  }, []);

  // Contagem de conversas por instância
  const contarPorInstancia = useCallback((instName: string) => {
    if (instName === "todas") return atendimentos.length;
    return atendimentos.filter(a => a.instancia === instName).length;
  }, [atendimentos]);

  return (
    <div className="h-[calc(100vh-9rem)] flex flex-col overflow-hidden">
      
      {/* HEADER COMPACTO — Toggle + IA + Performance + Data + Busca + Ícones */}
      <div className="shrink-0 flex flex-wrap items-center gap-3 mb-2">
        <TogglePresenca />
        <ToggleIA />
        <PerformanceRealTime />

        <div className="flex items-center gap-3 ml-auto shrink-0">
          {/* Data */}
          <div className="hidden lg:flex items-center gap-1.5 text-xs text-white/40">
            <Calendar className="h-3.5 w-3.5" />
            <span className="capitalize">{hoje}</span>
          </div>

          {/* Botão Simular WhatsApp — apenas para demonstração */}
          {userCargo === "demonstracao" && (
            <SimularWhatsAppModal onSuccess={fetchPageData} />
          )}

          {/* Botão Buscar Contatos WhatsApp */}
          <button
            onClick={() => setBuscarContatosAberto(true)}
            className="h-8 px-3 rounded-lg border bg-[#3B64CF]/20 border-[#3B64CF]/30 text-[#3B64CF] hover:bg-[#3B64CF]/30 transition-colors flex items-center gap-1.5 text-xs font-medium"
            title="Buscar contatos WhatsApp"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Novo Contato</span>
          </button>

          {/* Busca geral */}
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/30" />
            <Input
              placeholder="Buscar..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="w-48 h-8 text-xs pl-7 bg-white/10 border-white/10 text-white placeholder:text-white/30 focus:border-[#3B64CF]"
            />
          </div>

          {/* Botão info painel lateral */}
          <button
            onClick={() => setPainelContatoAberto(!painelContatoAberto)}
            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors ${
              painelContatoAberto
                ? "bg-[#3B64CF]/20 border-[#3B64CF]/30 text-[#3B64CF]"
                : "bg-white/5 border-white/10 text-white/40 hover:text-white/60"
            }`}
            title={painelContatoAberto ? "Fechar painel de contato" : "Abrir painel de contato"}
          >
            <Bell className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* WhatsApp Web 3 COLUNAS: Lista + Chat + Painel Contato */}
      <div className="relative flex-1 min-h-0 flex border border-white/10 rounded-lg overflow-hidden bg-[#0a1628]">
        
        {/* PAINEL ESQUERDO: Lista de conversas */}
        <div className="w-[300px] xl:w-[320px] min-w-[240px] flex flex-col border-r border-white/10 bg-[#0f1d32]">
          
          {/* SELETOR DE INSTÂNCIA WHATSAPP — apenas gestores veem os botões */}
          {instancias.length > 0 && !userInstance && (
            <div className="shrink-0 px-3 py-2 border-b border-white/10">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <Smartphone className="h-3.5 w-3.5 text-white/30 shrink-0" />
                {/* Botão "Todas" */}
                <button
                  onClick={() => setInstanciaSelecionada("todas")}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all ${
                    instanciaSelecionada === "todas"
                      ? "bg-[#3B64CF] text-white"
                      : "bg-white/5 text-white/50 hover:bg-white/10 hover:text-white/70"
                  }`}
                >
                  Todas ({contarPorInstancia("todas")})
                </button>
                {/* Botões por instância */}
                {instancias.map((inst) => (
                  <button
                    key={inst.name}
                    onClick={() => setInstanciaSelecionada(inst.name)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all flex items-center gap-1 ${
                      instanciaSelecionada === inst.name
                        ? "bg-[#3B64CF] text-white"
                        : "bg-white/5 text-white/50 hover:bg-white/10 hover:text-white/70"
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${inst.status === "open" ? "bg-green-400" : "bg-red-400"}`} />
                    {inst.number ? `(${inst.number.slice(-4)})` : inst.name}
                    <span className="text-white/30 ml-0.5">{contarPorInstancia(inst.name)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Busca dentro da lista */}
          <div className="shrink-0 px-3 py-2 border-b border-white/10 space-y-2">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/30" />
              <Input
                placeholder="Buscar conversa..."
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className="w-full h-8 text-xs pl-7 bg-white/5 border-white/10 text-white placeholder:text-white/30 focus:border-[#3B64CF]"
              />
            </div>
            <FiltroEtiquetas
              etiquetaSelecionada={etiquetaFiltro}
              onSelecionar={setEtiquetaFiltro}
            />
            {/* C1 — filtro de conversa sem resposta (24h) */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setApenasSemResposta(false)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all ${
                  !apenasSemResposta
                    ? "bg-[#3B64CF] text-white"
                    : "bg-white/5 text-white/50 hover:bg-white/10 hover:text-white/70"
                }`}
              >
                Todas ({atendimentos.length})
              </button>
              <button
                onClick={() => setApenasSemResposta((v) => !v)}
                title={`Conversas em que o cliente é o último a falar há mais de ${JANELA_SEM_RESPOSTA_HORAS}h`}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all inline-flex items-center gap-1 ${
                  apenasSemResposta
                    ? "bg-[#3B64CF] text-white"
                    : "bg-white/5 text-amber-400/80 hover:bg-white/10 hover:text-amber-300"
                }`}
              >
                <Clock className="h-3 w-3" />
                Sem resposta ({totalSemResposta})
              </button>
            </div>
          </div>
          {/* Lista */}
          <div className="flex-1 min-h-0 overflow-hidden">
            <ListaAtendimentosLateral
              atendimentos={atendimentosFiltrados}
              loading={loadingAtendimentos}
              onRefresh={fetchPageData}
              onAbrirChat={handleAbrirChat}
              etiquetas={atendimentosComEtiquetas}
              selectedId={atendimentoChat?.id}
              instancias={instancias}
            />
          </div>
        </div>

        {/* PAINEL CENTRAL: Chat */}
        <div className="flex-1 min-w-0">
          <ChatInline
            atendimento={atendimentoChat}
            onMarcarResolvido={handleFecharAtendimento}
            onMensagemEnviada={fetchPageData}
            onFechar={() => setAtendimentoChat(null)}
            instancia={instanciaSelecionada !== "todas" ? instanciaSelecionada : undefined}
            instancias={instancias}
            mensagensExternas={mensagensChat}
          />
        </div>

        {/* PAINEL DIREITO: Info do contato — só aparece quando conversa selecionada */}
        {painelContatoAberto && atendimentoChat && (
          // 19/10 — abaixo de xl (1280px, notebook comum) o painel é um
          // OVERLAY por cima do chat; em telas largas vira a 3ª coluna.
          // O ✕ fica visível SEMPRE — é a forma de fechar o painel.
          <div className="absolute inset-y-0 right-0 z-30 w-[380px] max-w-[92vw] shadow-[0_0_28px_rgba(0,0,0,0.55)] xl:static xl:z-auto xl:shadow-none xl:w-[480px] xl:min-w-[400px] xl:max-w-none">
            <button
              type="button"
              aria-label="Fechar painel de contato"
              onClick={() => setPainelContatoAberto(false)}
              className="absolute top-3 right-3 z-40 h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-white/60 hover:text-white flex items-center justify-center transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
            <PainelContato
              atendimento={atendimentoChat}
              onFechar={() => setAtendimentoChat(null)}
              onMarcarConcluido={handleFecharAtendimento}
              onEtiquetaChange={fetchPageData}
              onClienteCriado={fetchPageData}
            />
          </div>
        )}
      </div>

      {/* Modal Buscar Contatos WhatsApp */}
      <BuscarContatosWhatsApp
        open={buscarContatosAberto}
        onClose={() => setBuscarContatosAberto(false)}
        onSelect={handleContatoSelecionado}
        instance={instanciaSelecionada !== "todas" ? instanciaSelecionada : undefined}
      />
    </div>
  );
}
