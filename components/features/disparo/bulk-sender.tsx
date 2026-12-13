"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Play,
  Pause,
  Pencil,
  Send,
  CheckCircle,
  XCircle,
  TrendingUp,
  FileText,
  Trash2,
  Smartphone,
  Timer,
  Loader2,
  Image,
  X,
  FileSpreadsheet,
  RefreshCw,
  PhoneOff,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { resumoEnvios, campanhasDoRecorte, contarSemWhatsApp } from "./resumo-envios";
import {
  filtrosDisparosAtivos,
  sessoesDosDisparosFlat,
  type FiltrosDisparos,
} from "@/lib/disparo/filtros-disparos";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CampanhasConteudo } from "@/components/features/campanhas/campanhas-conteudo";

interface Campaign {
  id: string;
  name: string;
  message: string;
  numbers: string[];
  status: "pending" | "rascunho" | "running" | "paused" | "completed" | "failed";
  sent: number;
  failed: number;
  instancia: string | null;
  delay_min: number | null;
  intervalo: number | null;
  imagem_url: string | null;
  createdAt: string;
  created_at?: string;
  tipo?: string | null;
  campanha_id?: string | null;
  delivered?: number | null;
  read_count?: number | null;
  /** motivo gravado quando a campanha morre (sessão caída, sem
   *  mensagem, 0 envios...) — a API já devolve; o painel mostra na
   *  linha expandida da Atividade recente (correção 12/12). */
  error_log?: string | null;
  campanha?: { id: string; nome: string } | null;
}

interface InstanciaWhatsApp {
  name: string;
  number: string;
  status: string;
}

/** 19/10 — cartão de indicador do painel de envios (padrão dashboard). */
function Kpi({
  titulo,
  valor,
  cor,
  icone,
}: {
  titulo: string;
  valor: number | string;
  cor: string;
  icone: React.ReactNode;
}) {
  return (
    <div className="bg-white/5 border border-white/10 rounded-lg p-3">
      <div className="flex items-center gap-1.5 text-[11px] text-white/40 mb-1">
        {icone}
        {titulo}
      </div>
      <p className={`text-2xl font-bold ${cor}`}>
        {typeof valor === "number" ? valor.toLocaleString("pt-BR") : valor}
      </p>
    </div>
  );
}

/** 21/10 — rótulo de status na atividade recente. */
function rotuloStatus(status: string) {
  if (status === "running") return "🚀 Enviando";
  if (status === "completed") return "✅ Concluída";
  if (status === "failed") return "❌ Falhou";
  if (status === "paused") return "⏸️ Pausada";
  return "⏳ Pendente";
}


/** 22/10 — badge de ORIGEM do disparo. Avulso = feito direto na tela de
 *  Disparo (sem campanha); com campanha = Campanha, salvo quando o tipo
 *  identifica Em Massa/Remarketing. */
function rotuloTipo(tipo?: string | null, comCampanha?: boolean) {
  if (!comCampanha)
    return { texto: "Avulso", estilo: "bg-amber-500/15 text-amber-300 border-amber-500/30" };
  if (tipo === "remarketing")
    return { texto: "Remarketing", estilo: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
  if (tipo === "massa")
    return { texto: "Em Massa", estilo: "bg-violet-500/15 text-violet-300 border-violet-500/30" };
  return { texto: "Campanha", estilo: "bg-blue-500/15 text-blue-300 border-blue-500/30" };
}

export function BulkSender({
  apenasPainel = false,
  onRetomarRascunho,
  filtros,
  onSessoesChange,
}: {
  apenasPainel?: boolean;
  onRetomarRascunho?: (id: string) => void;
  /**
   * BARRA DE FILTROS DA VISÃO GERAL (13/12/2026, complemento) — quando
   * a página passa os filtros, TODOS os números deste painel (cartões,
   * fila, pausadas) e a Atividade recente valem só para o recorte.
   * Sem a prop, o painel é exatamente o de sempre.
   */
  filtros?: FiltrosDisparos;
  /** Avisa a página quais sessões existem (opções da barra de filtros). */
  onSessoesChange?: (sessoes: string[]) => void;
}) {
  // 19/10 (pedido do João) — as 3 opções de disparo NA TELA: Avulso é o
  // form daqui; Em Massa/Remarketing embutem o mesmo formulário do
  // "Novo Disparo" (sem modal), já na aba certa.
  // 02/11 (pedido do João): `apenasPainel` = a tela Disparo mostra SÓ o
  // Painel de Envios; o formulário passou a viver só no botão "Novo
  // Disparo" (diálogo da seção Campanhas).
  const [abaDisparo, setAbaDisparo] = useState<"avulso" | "massa" | "remarketing">("avulso");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  // 22/10 — linha da Atividade recente aberta (badge de origem + detalhes)
  const [linhaExpandida, setLinhaExpandida] = useState<string | null>(null);
  // 02/11 (pedido do João) — conteúdo REAL da linha (mensagem/fluxo) buscado
  // sob demanda: a lista NÃO traz fluxo_mensagens (28MB de imagens base64).
  const [conteudoLinha, setConteudoLinha] = useState<
    Record<string, { message: string; fluxo: any[] | null }>
  >({});
  const carregarConteudoLinha = async (id: string) => {
    if (conteudoLinha[id]) return;
    try {
      const { data } = await supabase
        .from("bulk_campaigns")
        .select("message, mensagem, fluxo_mensagens")
        .eq("id", id)
        .single();
      if (!data) return;
      let fluxo: any[] | null = data.fluxo_mensagens || null;
      if (typeof fluxo === "string") {
        try {
          fluxo = JSON.parse(fluxo as any);
        } catch {
          fluxo = null;
        }
      }
      setConteudoLinha((prev) => ({
        ...prev,
        [id]: {
          message: (data.message || data.mensagem || "").trim(),
          fluxo: Array.isArray(fluxo) && fluxo.length ? fluxo : null,
        },
      }));
    } catch {
      // best-effort: linha continua expansível
    }
  };
  const [newInstance, setNewInstance] = useState("STK-3");
  const [newIntervalo, setNewIntervalo] = useState(5);
  const [newCampaign, setNewCampaign] = useState({
    name: "",
    message: "",
    numbers: "",
  });
  const [newImage, setNewImage] = useState<{
    base64: string;
    preview: string;
    mimetype: string;
    name: string;
  } | null>(null);
  const [creating, setCreating] = useState(false);
  // 19/10 (pedido do João) — FLUXO DE MENSAGENS no Avulso, igual ao
  // Disparo em Massa: sequência texto → imagem → texto, com pausa entre
  // passos. O robô da VPS já sabe enviar (fluxo_mensagens + intervalo_passos);
  // faltava só o form.
  const [fluxoSteps, setFluxoSteps] = useState<Array<{
    id: string;
    type: "text" | "image";
    content?: string;
    base64?: string;
    preview?: string;
    mimetype?: string;
    name?: string;
  }>>([]);
  const [fluxoPausa, setFluxoPausa] = useState(2);

  const adicionarPassoFluxo = (tipo: "text" | "image") => {
    setFluxoSteps((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, type: tipo },
    ]);
  };
  const removerPassoFluxo = (id: string) =>
    setFluxoSteps((prev) => prev.filter((s) => s.id !== id));
  const atualizarPassoTexto = (id: string, content: string) =>
    setFluxoSteps((prev) => prev.map((s) => (s.id === id ? { ...s, content } : s)));
  const moverPassoFluxo = (id: string, dir: "up" | "down") =>
    setFluxoSteps((prev) => {
      const i = prev.findIndex((s) => s.id === id);
      if (i === -1) return prev;
      const j = dir === "up" ? i - 1 : i + 1;
      if (j < 0 || j >= prev.length) return prev;
      const novo = [...prev];
      [novo[i], novo[j]] = [novo[j], novo[i]];
      return novo;
    });
  const selecionarImagemFluxo = (e: React.ChangeEvent<HTMLInputElement>, id: string) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      alert("Selecione um arquivo de imagem (JPG, PNG, WEBP)");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      alert("Imagem muito grande. Máximo: 5MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      setFluxoSteps((prev) =>
        prev.map((s) =>
          s.id === id
            ? { ...s, base64: reader.result as string, preview: reader.result as string, mimetype: file.type, name: file.name }
            : s
        )
      );
    reader.readAsDataURL(file);
  };
  // banner "veio da galeria" (PEDIDO 3)
  const [instancias, setInstancias] = useState<InstanciaWhatsApp[]>([]);
  const supabase = createClient();

  // Carregar instâncias
  useEffect(() => {
    fetch("/api/instances")
      .then((r) => r.json())
      .then((d) => setInstancias(d.instancias || []))
      .catch(() => {});
  }, []);

  // 07/11 — a leitura de ?arte= saiu daqui: em02/11 o form foi para o
  // CampanhasConteudo (modal Novo Disparo) e era lá que a arte tinha que
  // chegar. Ver campanhas-conteudo.tsx (state arteDe).

  // Handler para seleção de imagem
  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validar tipo
    if (!file.type.startsWith("image/")) {
      alert("Selecione um arquivo de imagem (JPG, PNG, WEBP)");
      return;
    }

    // Validar tamanho (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      alert("Imagem muito grande. Máximo: 5MB");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const base64 = reader.result as string;
      setNewImage({
        base64,
        preview: base64,
        mimetype: file.type,
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  // Carregar campanhas
  const fetchCampaigns = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch("/api/bulk/campaigns", {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        const data = await res.json();
        setCampaigns(
          (data.campaigns || []).map((c: any) => ({
            ...c,
            createdAt: c.created_at || c.createdAt,
          }))
        );
      }
    } catch (err) {
      console.error("Erro ao carregar campanhas:", err);
    }
  }, [supabase]);

  useEffect(() => {
    fetchCampaigns();
  }, [fetchCampaigns]);

  // Barra de filtros da Visão Geral: as opções de SESSÃO são as
  // sessões presentes nestas campanhas (a página monta a barra).
  useEffect(() => {
    if (onSessoesChange) onSessoesChange(sessoesDosDisparosFlat(campaigns));
  }, [campaigns, onSessoesChange]);

  // 12/12/2026 (correção do Painel de Envios) — pares (campanha,
  // telefone) "sem WhatsApp" vindos de disparo_logs (status='err' +
  // step_type='check'): é o que separa problema de LISTA de problema
  // de ENVIO nos indicadores. Consulta leve e paginada (só as duas
  // colunas de identificação); se falhar, o painel degrada para os
  // contadores das campanhas (semWhatsApp fica 0).
  // 13/12/2026 (complemento) — guarda o CONJUNTO de pares (a chave já
  // traz o campaign_id): com a barra de filtros da Visão Geral ativa,
  // o painel conta só os pares das campanhas do recorte
  // (`contarSemWhatsApp`); sem filtro, é o tamanho do conjunto — o
  // número de sempre.
  const [paresSemWhatsApp, setParesSemWhatsApp] = useState<ReadonlySet<string>>(new Set());
  const fetchSemWhatsApp = useCallback(async () => {
    try {
      const pares = new Set<string>();
      const pagina = 1000;
      for (let inicio = 0; ; inicio += pagina) {
        const { data, error } = await supabase
          .from("disparo_logs")
          .select("campaign_id, contact_phone")
          .eq("status", "err")
          .eq("step_type", "check")
          .order("id", { ascending: true })
          .range(inicio, inicio + pagina - 1);
        if (error || !data) break;
        for (const l of data) {
          const tel = String(l.contact_phone || "").replace(/\D/g, "");
          if (l.campaign_id && tel) pares.add(`${l.campaign_id}|${tel}`);
        }
        if (data.length < pagina) break;
      }
      setParesSemWhatsApp(pares);
    } catch {
      // sem os logs, os KPIs usam só as colunas das campanhas
    }
  }, [supabase]);

  useEffect(() => {
    fetchSemWhatsApp();
  }, [fetchSemWhatsApp]);

  // Auto-refresh: atualiza campanhas a cada 5s (apenas se tem "running")
  useEffect(() => {
    const hasRunning = campaigns.some((c) => c.status === "running");
    if (!hasRunning) return;

    const interval = setInterval(() => {
      fetchCampaigns();
      fetchSemWhatsApp();
    }, 5000);
    return () => clearInterval(interval);
  }, [campaigns, fetchCampaigns, fetchSemWhatsApp]);

  // Criar nova campanha
  const criarCampanha = async () => {
    const temFluxo = fluxoSteps.length > 0;
    if (!newCampaign.name || !newCampaign.numbers) return;
    // fluxo OU mensagem única (o Disparo em Massa já funciona assim)
    if (!temFluxo && !newCampaign.message) return;
    if (temFluxo) {
      for (const passo of fluxoSteps) {
        if (passo.type === "text" && !passo.content?.trim()) {
          alert("Escreva o texto de cada passo do fluxo (ou remova o passo).");
          return;
        }
        if (passo.type === "image" && !passo.base64) {
          alert("Escolha a imagem de cada passo do fluxo (ou remova o passo).");
          return;
        }
      }
    }

    setCreating(true);
    try {
      const numbers = newCampaign.numbers
        .split("\n")
        .map((n) => n.trim())
        .filter((n) => n.length > 0);

      if (numbers.length === 0) return;

      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch("/api/bulk/campaigns", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          name: newCampaign.name,
          // 19/10 — com fluxo, a mensagem única fica vazia (o robô envia
          // a sequência texto → imagem → ...); sem fluxo, o de sempre.
          message: temFluxo ? "" : newCampaign.message,
          numbers,
          instancia: newInstance,
          intervalo: newIntervalo,
          imagem_base64: newImage?.base64 || null,
          imagem_mimetype: newImage?.mimetype || null,
          // 19/10 — sequência de passos (a rota sobe as imagens pro
          // Storage; o robô da VPS dorme intervalo_passos entre elas)
          ...(temFluxo
            ? {
                intervalo_passos: fluxoPausa,
                fluxo_mensagens: fluxoSteps.map((s) =>
                  s.type === "text"
                    ? { type: "text", content: s.content }
                    : { type: "image", base64: s.base64, mimetype: s.mimetype }
                ),
              }
            : {}),
        }),
      });

      if (res.ok) {
        setNewCampaign({ name: "", message: "", numbers: "" });
        setNewImage(null);
        setFluxoSteps([]);
        fetchCampaigns();
      }
    } catch (err) {
      console.error("Erro ao criar campanha:", err);
    } finally {
      setCreating(false);
    }
  };

  // FASE 2 (08/12) — sem uso na UI: o envio de rascunhos saiu da tela
  // (o disparo acontece só no fluxo de criação, com revisão — ver
  // enviarDisparo em campanhas-conteudo). Mantida para a rota
  // /api/bulk/send não perder seu chamador no código caso um fluxo
  // precise disparar um rascunho existente.
  // Enviar campanha
  const enviarCampanha = async (campaign: Campaign) => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch("/api/bulk/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ campaignId: campaign.id }),
      });

      if (res.ok) {
        fetchCampaigns();
      }
    } catch (err) {
      console.error("Erro ao enviar campanha:", err);
    }
  };

  // Pausar/retomar (12/11 — pedido): o worker do VPS respeita "paused"
  // e volta sozinho com "running" (retoma de onde parou).
  const alterarStatusCampanha = async (
    campaign: Campaign,
    novo: "paused" | "running"
  ) => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch("/api/bulk/status", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ campaignId: campaign.id, status: novo }),
      });

      if (res.ok) {
        fetchCampaigns();
      } else {
        const erro = await res
          .json()
          .catch(() => ({ error: "falha ao alterar status" }));
        console.error("Erro ao pausar/retomar:", erro.error);
      }
    } catch (err) {
      console.error("Erro ao pausar/retomar:", err);
    }
  };

  // Deletar campanha
  const deletarCampanha = async (id: string) => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch(`/api/bulk/campaigns?id=${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        fetchCampaigns();
      }
    } catch (err) {
      console.error("Erro ao deletar campanha:", err);
    }
  };

  const formatarData = (data: string | null | undefined) => {
    // 19/10 — "invalid date" na tela antiga: sem data ou data inválida, mostra "—"
    if (!data) return "—";
    const d = new Date(data);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <div
      className={`flex flex-col ${
        // 02/11 (pedido do João): no modo painel o container NÃO ocupa a
        // tela toda — encolhe com o conteúdo (máx. 65vh) e a ROLAGEM é
        // interna (nada é cortado); o resto da página (Disparos/
        // Relatórios) sobe logo embaixo.
        apenasPainel
          ? "max-h-[65vh] overflow-y-auto"
          : "h-[calc(100vh-9rem)] overflow-hidden"
      }`}
    >
      {/* 19/10 (pedido do João) — sem header aqui: a página já tem o
          título "Disparo" (sobrava DOIS textos falando de disparo) */}

      <Tabs
        value={abaDisparo}
        onValueChange={(v) => setAbaDisparo(v as "avulso" | "massa" | "remarketing")}
        className="flex-1 min-h-0 flex flex-col"
      >
        <TabsList
          className={
            apenasPainel
              ? "hidden"
              : "bg-[#0f1d32] border border-white/10 w-full max-w-lg mb-4 shrink-0"
          }
        >
          <TabsTrigger
            value="avulso"
            className="flex-1 text-white/60 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
          >
            <Send className="h-4 w-4 mr-2" /> Avulso
          </TabsTrigger>
          <TabsTrigger
            value="massa"
            className="flex-1 text-white/60 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
          >
            <FileSpreadsheet className="h-4 w-4 mr-2" /> Em Massa
          </TabsTrigger>
          <TabsTrigger
            value="remarketing"
            className="flex-1 text-white/60 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
          >
            <RefreshCw className="h-4 w-4 mr-2" /> Remarketing
          </TabsTrigger>
        </TabsList>

        <TabsContent value="avulso" className="flex-1 min-h-0 mt-0">
          <div
            className={`h-full grid gap-4 ${
              apenasPainel ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-3"
            }`}
          >
        {/* Formulário (02/11: some no modo apenasPainel) */}
        {!apenasPainel && (
        <div className="lg:col-span-1 bg-[#0f1d32] border border-white/10 rounded-lg p-4 overflow-y-auto">
          <h2 className="text-lg font-semibold text-white mb-4">
            Nova Campanha
          </h2>

          <div className="space-y-4">
            {/* Nome */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                Nome da Campanha
              </label>
              <Input
                placeholder="Ex: Promoção de Verão"
                value={newCampaign.name}
                onChange={(e) =>
                  setNewCampaign({ ...newCampaign, name: e.target.value })
                }
                className="bg-white/5 border-white/10 text-white placeholder:text-white/30"
              />
            </div>

            {/* Instância */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                <Smartphone className="inline h-3 w-3 mr-1" />
                Número de envio
              </label>
              <select
                value={newInstance}
                onChange={(e) => setNewInstance(e.target.value)}
                className="w-full h-10 px-3 rounded-md bg-white/5 border border-white/10 text-white text-sm focus:outline-none focus:ring-2 focus:ring-[#3B64CF]"
              >
                {instancias.map((inst) => (
                  <option key={inst.name} value={inst.name} className="bg-[#0f1d32]">
                    {inst.number
                      ? `${inst.name} (${inst.number.slice(-4)})`
                      : inst.name}
                    {inst.status === "open" ? " ✅" : " ❌"}
                  </option>
                ))}
              </select>
            </div>

            {/* Timer */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                <Timer className="inline h-3 w-3 mr-1" />
                Enviar a cada (segundos)
              </label>
              <Input
                type="number"
                min={1}
                max={120}
                value={newIntervalo}
                onChange={(e) => setNewIntervalo(Number(e.target.value))}
                className="bg-white/5 border-white/10 text-white text-center"
              />
              <p className="text-[10px] text-white/30 mt-1">
                Intervalo fixo de {newIntervalo}s por envio
              </p>
            </div>

            {/* 19/10 (pedido do João) — FLUXO DE MENSAGENS: mesmo recurso do
                Disparo em Massa (texto → imagem → texto), sem planilha */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                Fluxo de Mensagens
              </label>
              <p className="text-[11px] text-white/30 mb-2">
                Monte a sequência: texto → imagem → texto → etc. (o robô manda
                cada passo com a pausa escolhida)
              </p>

              {fluxoSteps.length === 0 ? (
                <p className="text-xs text-white/30 border border-dashed border-white/10 rounded-lg p-3 text-center">
                  Nenhum passo adicionado — ou use a mensagem única abaixo
                </p>
              ) : (
                <div className="space-y-2 mb-2">
                  {fluxoSteps.map((passo, idx) => (
                    <div
                      key={passo.id}
                      className="bg-white/5 border border-white/10 rounded-lg p-2"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] uppercase tracking-wide text-white/40">
                          {idx + 1}. {passo.type === "text" ? "📝 Texto" : "🖼️ Imagem"}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => moverPassoFluxo(passo.id, "up")}
                            disabled={idx === 0}
                            className="text-white/40 hover:text-white disabled:opacity-30 text-xs px-1"
                          >
                            ↑
                          </button>
                          <button
                            onClick={() => moverPassoFluxo(passo.id, "down")}
                            disabled={idx === fluxoSteps.length - 1}
                            className="text-white/40 hover:text-white disabled:opacity-30 text-xs px-1"
                          >
                            ↓
                          </button>
                          <button
                            onClick={() => removerPassoFluxo(passo.id)}
                            className="text-white/40 hover:text-red-400 text-xs px-1"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                      {passo.type === "text" ? (
                        <textarea
                          placeholder="Escreva a mensagem deste passo..."
                          className="w-full h-20 px-2 py-1.5 bg-white/5 border border-white/10 rounded resize-none focus:outline-none focus:ring-1 focus:ring-[#3B64CF] text-white placeholder:text-white/30 text-xs"
                          value={passo.content || ""}
                          onChange={(e) => atualizarPassoTexto(passo.id, e.target.value)}
                        />
                      ) : passo.preview ? (
                        <div className="flex items-center gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={passo.preview}
                            alt={passo.name || "imagem do passo"}
                            className="h-14 w-14 object-cover rounded border border-white/10"
                          />
                          <span className="text-[10px] text-[#3B64CF] truncate">
                            ✅ {passo.name}
                          </span>
                        </div>
                      ) : (
                        <label className="flex items-center gap-2 w-full p-2 border border-dashed border-white/10 rounded cursor-pointer hover:border-[#3B64CF]/50 transition-colors">
                          <Image className="h-4 w-4 text-white/30" />
                          <span className="text-xs text-white/30">Escolher imagem</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => selecionarImagemFluxo(e, passo.id)}
                          />
                        </label>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => adicionarPassoFluxo("text")}
                  className="border-white/15 text-white/70 hover:text-white hover:bg-white/10"
                >
                  + Texto
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => adicionarPassoFluxo("image")}
                  className="border-white/15 text-white/70 hover:text-white hover:bg-white/10"
                >
                  + Imagem
                </Button>
              </div>

              {fluxoSteps.length > 0 && (
                <div className="mt-2">
                  <label className="text-[11px] text-white/50 block mb-1">
                    Pausa entre as mensagens do fluxo (segundos)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    value={fluxoPausa}
                    onChange={(e) => setFluxoPausa(Math.max(1, parseInt(e.target.value) || 2))}
                    className="h-8 text-xs"
                  />
                </div>
              )}
            </div>

            {/* Mensagem única (alternativa ao fluxo) */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                Mensagem única {fluxoSteps.length > 0 ? "(o fluxo acima tem prioridade)" : ""}
              </label>
              <textarea
                placeholder="Digite sua mensagem aqui..."
                className="w-full h-32 px-3 py-2 bg-white/5 border border-white/10 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-[#3B64CF] text-white placeholder:text-white/30 text-sm"
                value={newCampaign.message}
                onChange={(e) =>
                  setNewCampaign({ ...newCampaign, message: e.target.value })
                }
              />
            </div>

            {/* Imagem (opcional) */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                <Image className="inline h-3 w-3 mr-1" />
                Imagem (opcional)
              </label>
              {newImage ? (
                <div className="flex items-center gap-3 p-2 bg-white/5 rounded-lg border border-white/10">
                  <img
                    src={newImage.preview}
                    alt="Preview"
                    className="w-16 h-16 object-cover rounded-lg border border-white/10"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-white/70 truncate">{newImage.name}</p>
                    <p className="text-[10px] text-[#3B64CF]">✅ Enviada após o texto</p>
                  </div>
                  <button
                    onClick={() => setNewImage(null)}
                    className="text-white/40 hover:text-red-400 transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <label className="flex items-center gap-2 w-full p-3 border border-dashed border-white/10 rounded-lg cursor-pointer hover:border-[#3B64CF]/50 transition-colors">
                  <Image className="h-5 w-5 text-white/30" />
                  <span className="text-sm text-white/30">Selecionar imagem</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleImageSelect}
                  />
                </label>
              )}
            </div>

            {/* Números */}
            <div>
              <label className="text-xs font-medium text-white/60 mb-1 block">
                Telefones (um por linha)
              </label>
              <textarea
                placeholder={"5562999999999\n5562888888888"}
                className="w-full h-24 px-3 py-2 bg-white/5 border border-white/10 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-[#3B64CF] text-white placeholder:text-white/30 font-mono text-sm"
                value={newCampaign.numbers}
                onChange={(e) =>
                  setNewCampaign({ ...newCampaign, numbers: e.target.value })
                }
              />
              <p className="text-xs text-white/30 mt-1">
                {newCampaign.numbers.split("\n").filter((n) => n.trim()).length}{" "}
                números
              </p>
            </div>

            <Button
              onClick={criarCampanha}
              disabled={
                creating ||
                !newCampaign.name ||
                (!newCampaign.message && fluxoSteps.length === 0) ||
                !newCampaign.numbers
              }
              className="w-full bg-[#3B64CF] hover:bg-[#3B64CF]/80 text-white"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Send className="h-4 w-4 mr-2" />
              )}
              Criar Campanha
            </Button>
          </div>
        </div>
        )}

        {/* 19/10 (pedido do João) — PAINEL DE ENVIOS no lugar da lista de
            campanhas: agregado com os números certos (dashboard) */}
        <div
          className={`bg-[#0f1d32] border border-white/10 rounded-lg p-4 overflow-hidden flex flex-col ${
            apenasPainel ? "col-span-1 h-full" : "lg:col-span-2"
          }`}
        >
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="text-lg font-semibold text-white">Painel de Envios</h2>
            <p className="text-xs text-white/30">
              Atualiza sozinho enquanto há disparos rodando
            </p>
          </div>

          <ScrollArea className="flex-1 min-h-0">
            {(() => {
              // BARRA DE FILTROS DA VISÃO GERAL (13/12, complemento):
              // com filtro ativo, cartões, fila, pausadas, rascunhos e
              // Atividade recente valem só para o recorte — e os pares
              // "sem WhatsApp" contam só nas campanhas do recorte.
              // Sem filtro ativo, `visiveis` é a lista inteira e
              // `idsRecorte` é null: os números são EXATAMENTE os de
              // sempre (regressão zero, travada em teste).
              const filtrosAtivos = !!filtros && filtrosDisparosAtivos(filtros);
              const visiveis: Campaign[] = filtros
                ? campanhasDoRecorte(
                    campaigns.map((c) => ({ ...c, nomeGrupo: c.campanha?.nome || "" })),
                    filtros,
                  )
                : campaigns;
              const idsRecorte = filtrosAtivos
                ? new Set(visiveis.map((c) => c.id))
                : null;
              const r = resumoEnvios(
                visiveis,
                contarSemWhatsApp(paresSemWhatsApp, idsRecorte),
              );
              // 21/10 — "não gravou no sistema": o painel só sumava os
              // agregados e NINGUÉM VIA o disparo feito. Atividade recente.
              const recentes = [...visiveis]
                .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
                .slice(0, 6);
              const pendentes = visiveis.filter((c) => c.status === "pending" || c.status === "rascunho");
              const ultimaAtividade = visiveis
                .map((c) => c.createdAt)
                .filter((d) => !!d && !Number.isNaN(new Date(d).getTime()))
                .sort()
                .pop();
              return (
                <div className="space-y-4">
                  {/* KPIs */}
                  <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
                    <Kpi
                      titulo="Mensagens enviadas"
                      valor={r.enviadas}
                      cor="text-emerald-400"
                      icone={<CheckCircle className="h-4 w-4" />}
                    />
                    <Kpi
                      titulo="Falhas de envio"
                      valor={r.falhasEnvio}
                      cor="text-red-400"
                      icone={<XCircle className="h-4 w-4" />}
                    />
                    <Kpi
                      titulo="Sem WhatsApp"
                      valor={r.semWhatsApp}
                      cor="text-orange-300"
                      icone={<PhoneOff className="h-4 w-4" />}
                    />
                    <Kpi
                      titulo="Taxa de sucesso"
                      valor={`${r.taxa}%`}
                      cor="text-blue-300"
                      icone={<TrendingUp className="h-4 w-4" />}
                    />
                    <Kpi
                      titulo="Em andamento"
                      valor={r.emAndamento}
                      cor="text-amber-300"
                      icone={<Timer className="h-4 w-4" />}
                    />
                  </div>

{/* Rascunhos salvos — FASE 2 (08/12): o envio saiu daqui. O
                      disparo acontece só no fluxo de criação (revisão →
                      "Efetuar disparo"); aqui o rascunho fica visível
                      num único lugar, com a opção de excluir. RETOMAR
                      reabre o rascunho no Novo Disparo, já preenchido. */}
                  {pendentes.length > 0 && (
                    <div className="bg-amber-500/10 border border-amber-400/30 rounded-lg p-3">
                      <p className="text-xs font-semibold text-amber-300 mb-2">
                        💾 {pendentes.length} rascunho(s) salvo(s)
                      </p>
                      <div className="space-y-2">
                        {pendentes.map((c) => (
                          <div
                            key={c.id}
                            className="flex items-center justify-between gap-2 bg-black/20 rounded px-3 py-2"
                          >
                            <span className="text-sm text-white/70 truncate">{c.name}</span>
                            <div className="flex items-center gap-2 shrink-0">
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Retomar rascunho — abrir no Novo Disparo"
                                onClick={() => onRetomarRascunho?.(c.id)}
                                className="text-emerald-300 hover:text-emerald-200 hover:bg-emerald-500/10"
                              >
                                <Pencil className="h-4 w-4 mr-1" /> Retomar
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => deletarCampanha(c.id)}
                                className="text-white/30 hover:text-red-400 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Linha de contexto */}
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-white/40 bg-white/5 border border-white/10 rounded-lg px-4 py-3">
                    <span>
                      <b className="text-white/70">{r.totalCampanhas}</b> campanhas
                    </span>
                    <span>
                      <b className="text-white/70">{r.concluidas}</b> concluídas
                    </span>
                    <span>
                      <b className="text-white/70">{r.falharamCampanha}</b> falharam
                    </span>
                    <span>
                      <b className="text-white/70">{r.contatos.toLocaleString("pt-BR")}</b>{" "}
                      contatos na fila
                    </span>
                    {r.contatosPausadas > 0 && (
                      <span>
                        <b className="text-white/70">{r.contatosPausadas.toLocaleString("pt-BR")}</b>{" "}
                        em campanhas pausadas
                      </span>
                    )}
                    <span>
                      última atividade:{" "}
                      <b className="text-white/70">{formatarData(ultimaAtividade)}</b>
                    </span>
                  </div>

                  {/* Atividade recente (21/10): cada disparo visível com
                      nome, hora, status, enviados e falhas.
                      13/12 (complemento): com a barra de filtros ativa,
                      só os disparos do recorte, com contador e estado
                      vazio amigável. */}
                  {(recentes.length > 0 || filtrosAtivos) && (
                    <div>
                      <p className="text-xs text-white/40 mb-2">
                        Atividade recente
                        {filtrosAtivos && (
                          <>
                            {" "}— <b className="text-white/70">{visiveis.length}</b> de{" "}
                            {campaigns.length}{" "}
                            {campaigns.length === 1 ? "disparo" : "disparos"} no recorte
                          </>
                        )}
                      </p>
                      {recentes.length === 0 ? (
                        <p className="text-sm text-white/40 py-2">
                          Nenhum disparo com esses filtros — ajuste a barra
                          acima ou limpe os filtros para ver a atividade de
                          sempre.
                        </p>
                      ) : (
                      <div className="space-y-1.5">
                        {recentes.map((c) => {
                          const origem = rotuloTipo(c.tipo, !!c.campanha_id);
                          const aberta = linhaExpandida === c.id;
                          const mensagem = (c.message || "").trim();
                          const ehJson = mensagem.startsWith("[");
                          const contatos = Array.isArray(c.numbers)
                            ? Math.max(
                                0,
                                c.numbers.length -
                                  (typeof c.numbers[0] === "string" ? 1 : 0)
                              )
                            : 0;
                          return (
                            <div
                              key={c.id}
                              className="bg-white/5 border border-white/10 rounded-lg overflow-hidden"
                            >
                              {/* linha clicável: abre/fecha os detalhes */}
                              <div
                                className="flex items-center gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-white/10 transition-colors"
                                onClick={() => {
                                  const nova = aberta ? null : c.id;
                                  setLinhaExpandida(nova);
                                  if (nova) void carregarConteudoLinha(nova);
                                }}
                              >
                                <span
                                  className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${origem.estilo}`}
                                >
                                  {origem.texto}
                                </span>
                                <span className="text-white/70 flex-1 truncate">
                                  {c.name || "(sem nome)"}
                                </span>
                                <span className="text-white/30 shrink-0">
                                  {formatarData(c.createdAt)}
                                </span>
                                <span className="shrink-0">
                                  {rotuloStatus(c.status)}
                                </span>
                                <span className="text-emerald-400 shrink-0">
                                  ✓ {c.sent}
                                </span>
                                <span className="text-red-400 shrink-0">
                                  ✗ {c.failed}
                                </span>
                                {/* Pausar/retomar no proprio card (12/11) */}
                                {c.status === "running" && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    title="Pausar disparo"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void alterarStatusCampanha(c, "paused");
                                    }}
                                    className="h-5 px-1.5 text-[10px] text-amber-300 hover:text-amber-200 hover:bg-amber-500/20 shrink-0"
                                  >
                                    <Pause className="h-3 w-3 mr-0.5" />
                                    Pausar
                                  </Button>
                                )}
                                {c.status === "paused" && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    title="Retomar disparo"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void alterarStatusCampanha(c, "running");
                                    }}
                                    className="h-5 px-1.5 text-[10px] text-emerald-300 hover:text-emerald-200 hover:bg-emerald-500/20 shrink-0"
                                  >
                                    <Play className="h-3 w-3 mr-0.5" />
                                    Retomar
                                  </Button>
                                )}
                                {/* FASE 2 (08/12) — sem Enviar aqui também: o
                                    envio de rascunhos saiu da UI (o disparo
                                    acontece só no fluxo de criação). */}
                                <span className="text-white/40 shrink-0">
                                  {aberta ? "▲" : "▼"}
                                </span>
                              </div>
                              {aberta && (
                                <div className="border-t border-white/10 px-3 py-2 text-xs grid grid-cols-2 gap-x-4 gap-y-1">
                                  <p className="text-white/40">
                                    🕒 Criado:{" "}
                                    <span className="text-white/70">
                                      {formatarData(c.createdAt)}
                                    </span>
                                  </p>
                                  <p className="text-white/40">
                                    📱 Instância:{" "}
                                    <span className="text-white/70">
                                      {c.instancia || "—"}
                                    </span>
                                  </p>
                                  <p className="text-white/40">
                                    👥 Contatos:{" "}
                                    <span className="text-white/70">
                                      {contatos}
                                    </span>
                                  </p>
                                  <p className="text-white/40">
                                    ⏱️ Enviar a cada:{" "}
                                    <span className="text-white/70">
                                      {c.intervalo ?? 5}s
                                    </span>
                                  </p>
                                  <p className="text-white/40">
                                    📂 Campanha:{" "}
                                    <span className="text-white/70">
                                      {c.campanha?.nome || "— (avulso)"}
                                    </span>
                                  </p>
                                  <p className="text-white/40">
                                    📊 Entregues/Lidos:{" "}
                                    <span className="text-white/70">
                                      {c.delivered ?? "—"} / {c.read_count ?? "—"}
                                    </span>
                                  </p>
                                  {c.error_log && (
                                    <p className="col-span-2 text-red-300/80">
                                      ⚠️ Motivo:{" "}
                                      <span className="text-red-200">
                                        {c.error_log}
                                      </span>
                                    </p>
                                  )}
                                  <div className="col-span-2 text-white/40">
                                    💬 Mensagem:{" "}
                                    {(() => {
                                      // 02/11 — mostrar O CONTEÚDO enviado:
                                      // fluxo (passos) quando existe; senão o texto.
                                      const dado = conteudoLinha[c.id];
                                      let fluxo = dado?.fluxo ?? null;
                                      if (!fluxo && ehJson) {
                                        try {
                                          const arr = JSON.parse(mensagem);
                                          if (Array.isArray(arr) && arr.length)
                                            fluxo = arr;
                                        } catch {
                                          fluxo = null;
                                        }
                                      }
                                      if (fluxo && fluxo.length) {
                                        return (
                                          <div className="mt-1 space-y-1">
                                            <p className="text-white/50">
                                              Fluxo com {fluxo.length} passo
                                              {fluxo.length > 1 ? "s" : ""}:
                                            </p>
                                            {fluxo.map((step: any, idx: number) => (
                                              <div
                                                key={idx}
                                                className="flex items-start gap-2 text-white/70"
                                              >
                                                <span className="shrink-0">
                                                  {step.type === "text"
                                                    ? "📝"
                                                    : "🖼️"}{" "}
                                                  #{idx + 1}
                                                </span>
                                                <span className="whitespace-pre-wrap">
                                                  {step.type === "text"
                                                    ? step.content
                                                    : "[imagem]"}
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                        );
                                      }
                                      const texto =
                                        dado?.message ||
                                        mensagem ||
                                        (c.imagem_url ? "Imagem única" : "—");
                                      return (
                                        <span className="text-white/70 whitespace-pre-wrap">
                                          {texto}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      )}
                    </div>
                  )}

                  {r.totalCampanhas === 0 && (
                    <div className="flex flex-col items-center justify-center h-40 text-white/30">
                      <FileText className="h-8 w-8 mb-2 opacity-40" />
                      <p className="text-sm">
                        {filtrosAtivos && campaigns.length > 0
                          ? "Nenhum disparo com esses filtros — os números voltam ao limpar a barra acima"
                          : "Nenhum disparo ainda — os números aparecem aqui depois da primeira campanha"}
                      </p>
                    </div>
                  )}
                </div>
              );
            })()}
          </ScrollArea>
        </div>
          </div>
        </TabsContent>

        <TabsContent value="massa" className="flex-1 min-h-0 mt-0 overflow-y-auto">
          <CampanhasConteudo
            exibirSomenteCriar="massa"
            aoFechar={() => setAbaDisparo("avulso")}
          />
        </TabsContent>
        <TabsContent value="remarketing" className="flex-1 min-h-0 mt-0 overflow-y-auto">
          <CampanhasConteudo
            exibirSomenteCriar="remarketing"
            aoFechar={() => setAbaDisparo("avulso")}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
