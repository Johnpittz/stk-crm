'use client';

import { Fragment, useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { mapearNumerosInstancias, numeroDeOrigem } from '@/lib/marketing/origem-disparo';
import { contatosParaMassa, mesclarContatos } from '@/lib/leads/selecionar-leads';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Megaphone, Trash2, ChevronDown, ChevronUp, Send, Loader2, Upload, FileSpreadsheet, X, Image, Square, FileText, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
// Bug 03/10: imagem do fluxo sobe pro Storage e a lista só recebe telefones
import { prepararPassosDoFluxo, montarNumbers } from '@/lib/marketing/disparo-fluxo';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as XLSX from 'xlsx';

interface Campanha {
  id: string;
  nome: string;
  descricao: string;
  tipo: string;
  status: string;
  data_inicio: string;
  data_fim: string;
  meta: number;
  created_at: string;
  disparos?: Disparo[];
}

interface Disparo {
  id: string;
  name: string;
  message: string;
  numbers: string[];
  status: string;
  sent: number;
  failed: number;
  created_at: string;
  updated_at?: string;
  error_log?: string;
  /** M1 — 'remarketing' = público sem resposta 24h (auditoria fica em `regra`) */
  tipo?: 'avulso' | 'remarketing';
  regra?: Record<string, any>;
  fluxo_mensagens?: any;
  instancia?: string;
  intervalo?: number;
  intervalo_passos?: number;
  delay_inicial?: number;
}

interface CampanhaStats {
  totalDisparos: number;
  totalEnviados: number;
  totalEntregues: number;
  totalLidos: number;
  totalFalhas: number;
}

interface ContatoPlanilha {
  nome: string;
  telefone: string;
}

/**
 * O botão 🔄 de reenviar: só quando há quem reenviar e o disparo já
 * parou (nunca durante o envio — daria para duplicar as mensagens).
 *
 * `paused` entrou aqui em 03/12: é o status que o corte automático
 * (`LIMITE_SESSAO`) e a pausa por sessão caída passaram a usar — sem ele
 * o botão sumia exatamente para as campanhas que mais precisam dele.
 */
export function podeReenviar(disparo: { status?: string; failed?: number }): boolean {
  const parado = ["completed", "failed", "cancelled", "paused"].includes(
    disparo.status || ""
  );
  return parado && (disparo.failed || 0) > 0;
}

/**
 * Normaliza o status de um disparo para o vocabulário único do filtro e
 * do badge (os valores crus variam: 'processing', 'pausado', 'concluido',
 * 'pendente'...). Status desconhecido retorna null e é ignorado.
 */
export type StatusDisparo =
  | 'running'
  | 'failed'
  | 'paused'
  | 'rascunho'
  | 'completed'
  | 'cancelled';

export function normalizarStatusDisparo(status?: string): StatusDisparo | null {
  const s = status || '';
  if (['running', 'processing'].includes(s)) return 'running';
  if (s === 'failed') return 'failed';
  if (['paused', 'pausado'].includes(s)) return 'paused';
  if (['rascunho', 'pending', 'pendente'].includes(s)) return 'rascunho';
  if (['completed', 'concluido', 'enviado'].includes(s)) return 'completed';
  if (['cancelled', 'cancelado'].includes(s)) return 'cancelled';
  return null;
}

/**
 * FASE 1 (08/12) — status do GRUPO para o filtro e as contagens, a partir
 * dos disparos, com prioridade para o que precisa de atenção: rodando >
 * falhou > pausado > rascunho > concluído > cancelado. O filtro usa essa
 * derivação para continuar encontrando os grupos com falhas, mesmo quando
 * o cartão não exibe badge (ver `statusDoCartao`). Grupo vazio retorna
 * null — o filtro usa o status da campanha.
 */
export function statusDoGrupo(
  disparos: Array<{ status?: string }>,
): StatusDisparo | null {
  const lista = disparos || [];
  if (lista.length === 0) return null;
  const norm = lista.map((d) => normalizarStatusDisparo(d.status));
  const tem = (s: StatusDisparo) => norm.includes(s);
  if (tem('running')) return 'running';
  if (tem('failed')) return 'failed';
  if (tem('paused')) return 'paused';
  if (tem('rascunho')) return 'rascunho';
  if (tem('completed')) return 'completed';
  if (tem('cancelled')) return 'cancelled';
  return null;
}

/**
 * AJUSTE (08/12, pedido do João) — badge do cartão: SÓ aparece quando
 * TODOS os disparos do grupo compartilham o mesmo status. Grupo misto
 * (ex.: concluídos + falhados + pausados, como os avulsos hoje) não mostra
 * badge — o status de cada disparo continua na tabela do detalhe, que é
 * onde ele pertence. Grupo vazio mantém o fallback para o status da campanha.
 */
export function statusDoCartao(disparos: Array<{ status?: string }>, fallback: string): string | null {
  const lista = disparos || [];
  if (lista.length === 0) return fallback;
  const unicos = new Set<string>();
  for (const d of lista) {
    const n = normalizarStatusDisparo(d.status);
    if (n) unicos.add(n);
  }
  if (unicos.size === 1) return Array.from(unicos)[0];
  return null;
}

/**
 * AJUSTE (08/12) — campanhas que podem receber um remarketing: as
 * campanhas reais da lista. O grupo virtual "__avulsos" não é uma
 * campanha de verdade (não tem linha na tabela `campanhas`), então não
 * aparece no seletor — para ele existe a opção "Sem campanha (avulso)".
 */
export function campanhasParaRemarketing(campanhas: Campanha[]): Campanha[] {
  return (campanhas || []).filter((c) => c.id !== '__avulsos');
}

/**
 * FASE 1 (08/12) — Nova Tentativa: todos os disparos parados com falhas,
 * de todos os grupos, com o nome do grupo junto para dar contexto.
 * Reaproveita `podeReenviar` — a mesma regra do botão dentro do detalhe.
 */
export function listarNovaTentativa(
  campanhas: Array<{ nome?: string; disparos?: Disparo[] }>,
): Array<{ campanhaNome: string; disparo: Disparo }> {
  const out: Array<{ campanhaNome: string; disparo: Disparo }> = [];
  for (const c of campanhas || []) {
    for (const d of c.disparos || []) {
      if (podeReenviar(d)) out.push({ campanhaNome: c.nome || '', disparo: d });
    }
  }
  return out;
}

/**
 * FASE 1 (08/12) — a campanha "Disparos Diretos" é técnica: o
 * `criarDisparo()` a cria sozinha quando nenhum grupo é escolhido, para a
 * criação nunca travar. Ela não é campanha de negócio, então some da
 * lista — e os disparos dela passam a aparecer dentro do grupo
 * "Disparos avulsos (sem campanha)", que já é o lugar dos disparos feitos
 * direto na tela de Disparo. Nada muda no banco nem na criação.
 */
export function organizarCampanhas(
  campanhasComDisparos: Campanha[],
  avulsos: Disparo[],
): Campanha[] {
  const diretos = (campanhasComDisparos || []).find(
    (c) => (c.nome || '').trim() === 'Disparos Diretos',
  );
  const demais = (campanhasComDisparos || []).filter(
    (c) => (c.nome || '').trim() !== 'Disparos Diretos',
  );
  const avulsosTodos = [...(avulsos || []), ...(diretos?.disparos || [])].sort(
    (a, b) =>
      new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime(),
  );
  if (avulsosTodos.length === 0) return demais;
  return [
    {
      id: '__avulsos',
      nome: 'Disparos avulsos (sem campanha)',
      descricao: 'Feitos direto na tela de Disparo, fora de uma campanha',
      status: 'em_andamento',
      disparos: avulsosTodos,
    } as any,
    ...demais,
  ];
}

/** FASE 1 (08/12) — filtro por status da lista de Disparos. */
export const FILTROS_STATUS = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'rascunho', rotulo: 'Rascunho' },
  { valor: 'running', rotulo: 'Em andamento' },
  { valor: 'completed', rotulo: 'Concluído' },
  { valor: 'failed', rotulo: 'Falhou' },
  { valor: 'paused', rotulo: 'Pausado' },
  { valor: 'cancelled', rotulo: 'Cancelado' },
] as const;

/**
 * Aviso do novo disparo: dizer QUAL campo obrigatório falta.
 *
 * Antes era "Preencha todos os campos obrigatórios" — quem preenche o
 * nome e a meta primeiro não percebia que pulou o WhatsApp, que agora é
 * o primeiro campo do formulário (04/12).
 */
export function campoObrigatorioFaltando(disparo: {
  nome?: string;
  instanceName?: string;
}): string | null {
  if (!(disparo.instanceName || "").trim()) {
    return "Selecione o WhatsApp que fará o disparo";
  }
  if (!(disparo.nome || "").trim()) {
    return "Dê um nome ao disparo";
  }
  return null;
}

/**
 * ITEM 2 (16/10) — conteúdo do menu Disparo e da rota /marketing/campanhas.
 */
export function CampanhasConteudo({
  exibirSomenteCriar,
  aoFechar,
}: {
  /** 'massa'/'remarketing' = renderiza SÓ o Criar Disparo já na aba (tela de Disparo) */
  exibirSomenteCriar?: 'massa' | 'remarketing' | null;
  /** botão Fechar do modo em tela (volta pro disparo avulso) */
  aoFechar?: () => void;
} = {}) {
  const [campanhas, setCampanhas] = useState<Campanha[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNovoDialog, setShowNovoDialog] = useState(false);
  const [showDisparoDialog, setShowDisparoDialog] = useState(false);
  const [campanhaSelecionada, setCampanhaSelecionada] = useState<Campanha | null>(null);
  const [campanhaModal, setCampanhaModal] = useState<any>(null);
  const [instances, setInstances] = useState<any[]>([]);
  // PARTE 9 (16/10): mapa sessão → número p/ mostrar a origem de cada disparo
  const mapaNumeros = useMemo(() => mapearNumerosInstancias(instances), [instances]);
  const [promocoes, setPromocoes] = useState<any[]>([]);
  const [sending, setSending] = useState(false);
  const [tipoEnvio, setTipoEnvio] = useState<'avulso' | 'massa' | 'remarketing'>('avulso');
  // FASE 1 (08/12) — organização da área de Disparos: três opções
  // (Disparo / Nova Tentativa / Remarketing), filtro por status da lista
  // e a vista de nova tentativa (só os disparos parados com falhas).
  const [vistaDisparos, setVistaDisparos] = useState<'lista' | 'nova-tentativa'>('lista');
  const [filtroStatus, setFiltroStatus] = useState<'todos' | 'rascunho' | 'running' | 'completed' | 'failed' | 'paused' | 'cancelled'>('todos');
  // AJUSTE (08/12) — fluxo próprio de remarketing com escolha de campanha:
  // o diálogo de remarketing (showRemarketingDialog) não usa as abas do
  // Novo Disparo; `somenteRemarketing` esconde a lista de abas do corpo e
  // `escolhendoCampanhaRemarketing` mostra o seletor de campanha antes do
  // formulário (a campanha escolhida vai para `campanhaSelecionada`, que o
  // `criarDisparo()` já usa para vincular o disparo).
  const [showRemarketingDialog, setShowRemarketingDialog] = useState(false);
  const [somenteRemarketing, setSomenteRemarketing] = useState(false);
  const [escolhendoCampanhaRemarketing, setEscolhendoCampanhaRemarketing] = useState(false);
  // 19/10 — na tela de Disparo o conteudo ja nasce na aba escolhida
  useEffect(() => {
    if (exibirSomenteCriar) setTipoEnvio(exibirSomenteCriar);
  }, [exibirSomenteCriar]);
  // M1 — preview do público de remarketing (calculado pelo servidor com a regra única)
  const [publicoRemarketing, setPublicoRemarketing] = useState<any>(null);
  const [carregandoPublico, setCarregandoPublico] = useState(false);
  const [contatosImportados, setContatosImportados] = useState<ContatoPlanilha[]>([]);
  // ITEM 8 (16/10) — escolher leads do cadastro no disparo em massa
  const [escolherLeadsAberto, setEscolherLeadsAberto] = useState(false);
  const [leadsMarketing, setLeadsMarketing] = useState<Array<{ id: string; nome: string; telefone: string }>>([]);
  const [leadsMarcados, setLeadsMarcados] = useState<string[]>([]);
  const [buscaLeads, setBuscaLeads] = useState('');
  const [carregandoLeads, setCarregandoLeads] = useState(false);
  const [fileName, setFileName] = useState('');
  const supabase = createClient();
  const [logsDisparoId, setLogsDisparoId] = useState<string | null>(null);
  const [disparoLogs, setDisparoLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [detalheDisparo, setDetalheDisparo] = useState<any>(null);
  // M1.6 — taxa de resposta pós-remarketing do disparo aberto nos logs
  const [resultadoRemarketing, setResultadoRemarketing] = useState<any>(null);
  const [carregandoFluxo, setCarregandoFluxo] = useState(false);
  const abrirDetalheDisparo = async (disparo: any) => {
    try {
      const { data } = await supabase
        .from('bulk_campaigns')
        .select('id, name, status, sent, failed, numbers, instancia, intervalo, intervalo_passos, delay_inicial, imagem_url, error_log, created_at, message, mensagem, meta')
        .eq('id', disparo.id)
        .single();
      setDetalheDisparo(data || disparo);
    } catch {
      setDetalheDisparo(disparo);
    }
  };
  const carregarFluxoDisparo = async (disparoId: string) => {
    setCarregandoFluxo(true);
    try {
      const { data } = await supabase
        .from('bulk_campaigns')
        .select('fluxo_mensagens')
        .eq('id', disparoId)
        .single();
      if (data) {
        setDetalheDisparo((prev: any) => prev ? { ...prev, fluxo_mensagens: data.fluxo_mensagens } : prev);
      }
    } catch {} finally {
      setCarregandoFluxo(false);
    }
  };


  const [novaCampanha, setNovaCampanha] = useState({
    nome: '', descricao: '', tipo: 'promocional', status: 'rascunho',
    data_inicio: '', data_fim: '', meta: 0
  });

  const [novoDisparo, setNovoDisparo] = useState({
    nome: '', mensagem: '', instanceName: '', phone_from: '',
    intervalo: 5, intervalo_passos: 2, delay_inicial: 0,
    promocao_id: '', telefone_avulso: '',
    // 02/11 (pedido do João) — META de mensagens do disparo
    meta: 0
  });
  
  // Fluxo de mensagens: array de passos { type: 'text'|'image', content?: string, base64?: string, preview?: string, mimetype?: string, url?: string }
  const [fluxoSteps, setFluxoSteps] = useState<Array<{
    id: string;
    type: 'text' | 'image';
    content?: string;
    base64?: string;
    preview?: string;
    mimetype?: string;
    name?: string;
  }>>([]);
  
  // Imagem única (compatibilidade antiga)
  const [disparoImage, setDisparoImage] = useState<{
    base64: string;
    preview: string;
    mimetype: string;
    name: string;
  } | null>(null);

  // 07/11 — fluxo Arte → Disparar (CORREÇÃO): em02/11 o form saiu do
  // BulkSender para cá, mas quem lia ?arte= continuou sendo ele — a arte
  // sumia em silêncio. Este componente é o dono do form (disparoImage),
  // então a leitura da galeria mora aqui: anexa, abre o dialogo na aba
  // Avulso e limpa a URL.
  const [arteDe, setArteDe] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const arteUrl = params.get("arte");
    if (!arteUrl) return;
    let vivo = true;
    (async () => {
      try {
        const resp = await fetch(arteUrl);
        const blob = await resp.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        if (!vivo) return;
        setDisparoImage({
          base64: dataUrl,
          preview: dataUrl,
          mimetype: blob.type || "image/png",
          name: params.get("arte_titulo") || "arte.png",
        });
        setArteDe(params.get("arte_titulo") || "Arte da galeria");
        setTipoEnvio("avulso");
        setShowDisparoDialog(true);
        window.history.replaceState({}, "", window.location.pathname);
      } catch (err) {
        console.error("Erro ao carregar a arte para disparo:", err);
      }
    })();
    return () => { vivo = false; };
  }, []);

  // Handler para seleção de imagem no fluxo
  const handleFluxoImageSelect = (e: React.ChangeEvent<HTMLInputElement>, stepId: string) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem (JPG, PNG, WEBP)');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Imagem muito grande. Máximo: 5MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setFluxoSteps(prev => prev.map(s => 
        s.id === stepId ? { ...s, base64: reader.result as string, preview: reader.result as string, mimetype: file.type, name: file.name } : s
      ));
    };
    reader.readAsDataURL(file);
  };

  // Adicionar passo ao fluxo
  const adicionarPasso = (tipo: 'text' | 'image') => {
    const newStep = {
      id: Date.now().toString(),
      type: tipo,
      content: tipo === 'text' ? '' : undefined,
      base64: undefined,
      preview: undefined,
      mimetype: undefined,
      name: undefined,
    };
    setFluxoSteps(prev => [...prev, newStep]);
  };

  // Remover passo do fluxo
  const removerPasso = (stepId: string) => {
    setFluxoSteps(prev => prev.filter(s => s.id !== stepId));
  };

  // Atualizar conteúdo de um passo de texto
  const atualizarConteudo = (stepId: string, content: string) => {
    setFluxoSteps(prev => prev.map(s => 
      s.id === stepId ? { ...s, content } : s
    ));
  };

  // Mover passo para cima/baixo
  const moverPasso = (stepId: string, direction: 'up' | 'down') => {
    setFluxoSteps(prev => {
      const idx = prev.findIndex(s => s.id === stepId);
      if (idx === -1) return prev;
      const newIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (newIdx < 0 || newIdx >= prev.length) return prev;
      const newSteps = [...prev];
      [newSteps[idx], newSteps[newIdx]] = [newSteps[newIdx], newSteps[idx]];
      return newSteps;
    });
  };

  // Handler para seleção de imagem no disparo (compatibilidade antiga)
  const handleDisparoImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem (JPG, PNG, WEBP)');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Imagem muito grande. Máximo: 5MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setDisparoImage({
        base64: reader.result as string,
        preview: reader.result as string,
        mimetype: file.type,
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const loadCampanhas = useCallback(async () => {
    try {
      const { data: campanhasData, error: campanhasError } = await supabase
        .from('campanhas').select('*').order('created_at', { ascending: false });
      if (campanhasError) throw campanhasError;

      const campanhasComDisparos = await Promise.all(
        (campanhasData || []).map(async (campanha: any) => {
          const { data: disparos } = await supabase
            .from('bulk_campaigns')
            .select('id, name, status, sent, failed, campanha_id, instancia, created_at, error_log, numbers')
            .eq('campanha_id', campanha.id)
            .order('created_at', { ascending: false });
          return { ...campanha, disparos: disparos || [] };
        })
      );
      // 21/10 - DISPAROS AVULSOS (sem campanha): feitos direto na tela de
      // Disparo. Sem este agrupador, existiam no banco e sumiam daqui.
      const { data: avulsos } = await supabase
        .from('bulk_campaigns')
        .select('id, name, status, sent, failed, campanha_id, instancia, created_at, error_log, numbers, message')
        .is('campanha_id', null)
        .order('created_at', { ascending: false });
      // FASE 1 (08/12) — a "Disparos Diretos" some da lista (ver
      // organizarCampanhas): ela é técnica, não campanha de negócio.
      setCampanhas(organizarCampanhas(campanhasComDisparos, avulsos || []));
    } catch (error) {
      console.error('Erro ao carregar campanhas:', error);
      toast.error("Não foi possível carregar as campanhas.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  const loadInstances = useCallback(async () => {
    try {
      const response = await fetch('/api/instances');
      const data = await response.json();
      setInstances(data.instancias || data.instances || []);
    } catch (error) {
      console.error('Erro ao carregar instâncias:', error);
    }
  }, []);

  const loadPromocoes = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('promocoes_marketing').select('*').eq('status', 'ativa')
        .order('created_at', { ascending: false });
      if (error) throw error;
      setPromocoes(data || []);
    } catch (error) {
      console.error('Erro ao carregar promoções:', error);
    }
  }, [supabase]);

  useEffect(() => {
    loadCampanhas();
    loadInstances();
    loadPromocoes();
  }, [loadCampanhas, loadInstances, loadPromocoes]);

  // Auto-refresh quando há disparos rodando
  useEffect(() => {
    const hasRunning = campanhas.some(c =>
      (c.disparos || []).some((d: any) => d.status === 'running' || d.status === 'processing')
    );
    if (!hasRunning) return;
    const interval = setInterval(() => {
      loadCampanhas();
    }, 5000);
    return () => clearInterval(interval);
  }, [campanhas, loadCampanhas]);

  const loadDisparoLogs = useCallback(async (campaignId: string) => {
    setLoadingLogs(true);
    try {
      const { data, error } = await supabase
        .from('disparo_logs')
        .select('*')
        .eq('campaign_id', campaignId)
        .order('created_at', { ascending: true })
        .limit(200);
      if (error) throw error;
      setDisparoLogs(data || []);
    } catch (error) {
      console.error('Erro ao carregar logs:', error);
    } finally {
      setLoadingLogs(false);
    }
  }, [supabase]);

  const loadResultadoRemarketing = useCallback(async (id: string) => {
    setResultadoRemarketing(null);
    try {
      const res = await fetch(`/api/bulk/resultado-remarketing?id=${id}`);
      const data = await res.json();
      if (res.ok) setResultadoRemarketing(data);
    } catch (err) {
      console.error('Erro ao carregar taxa de resposta:', err);
    }
  }, []);

  // Auto-refresh logs when viewing a running campaign
  useEffect(() => {
    if (!logsDisparoId) return;
    const disparo = campanhas.flatMap(c => c.disparos || []).find((d: any) => d.id === logsDisparoId);
    if (!disparo || disparo.status !== 'running') return;
    const interval = setInterval(() => loadDisparoLogs(logsDisparoId), 3000);
    return () => clearInterval(interval);
  }, [logsDisparoId, campanhas, loadDisparoLogs]);

  const getCampanhaStats = (campanha: Campanha): CampanhaStats => {
    const disparos = campanha.disparos || [];
    return {
      totalDisparos: disparos.length,
      totalEnviados: disparos.reduce((sum, d) => sum + (d.sent || 0), 0),
      totalEntregues: 0,
      totalLidos: 0,
      totalFalhas: disparos.reduce((sum, d) => sum + (d.failed || 0), 0)
    };
  };

  // FASE 1 (08/12) — derivados da organização: lista de nova tentativa,
  // filtro por status e contagem de grupos por status (para o filtro).
  const novaTentativa = useMemo(() => listarNovaTentativa(campanhas), [campanhas]);
  // AJUSTE (08/12) — o filtro continua usando a derivação por prioridade
  // (`statusDoGrupo`): um grupo misto com falhas segue aparecendo no
  // filtro "Falhou", mesmo sem exibir o badge no cartão.
  const campanhasFiltradas = useMemo(() => {
    if (filtroStatus === 'todos') return campanhas;
    return campanhas.filter(
      (c) => (statusDoGrupo(c.disparos || []) || c.status) === filtroStatus,
    );
  }, [campanhas, filtroStatus]);
  const contagemPorStatus = useMemo(() => {
    const cont: Record<string, number> = {
      todos: campanhas.length,
      rascunho: 0,
      running: 0,
      completed: 0,
      failed: 0,
      paused: 0,
      cancelled: 0,
    };
    for (const c of campanhas) {
      const s = statusDoGrupo(c.disparos || []) || c.status;
      if (s in cont) cont[s] += 1;
    }
    return cont;
  }, [campanhas]);

  // ITEM 8 — abrir o seletor de leads do cadastro
  const abrirEscolherLeads = async () => {
    setEscolherLeadsAberto(true);
    setBuscaLeads('');
    if (leadsMarketing.length > 0) return;
    setCarregandoLeads(true);
    try {
      const res = await fetch('/api/marketing/leads');
      const dados = await res.json();
      setLeadsMarketing(dados.data || []);
    } catch {
      setLeadsMarketing([]);
    } finally {
      setCarregandoLeads(false);
    }
  };

  const alternarLeadMarcado = (id: string) =>
    setLeadsMarcados(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );

  const confirmarEscolhaLeads = () => {
    const novos = contatosParaMassa(leadsMarketing, leadsMarcados);
    if (novos.length === 0) {
      toast.warning('Selecione leads com telefone válido');
      return;
    }
    setContatosImportados(prev => mesclarContatos(prev, novos));
    setFileName(prev => prev || 'Leads do cadastro');
    setEscolherLeadsAberto(false);
    setLeadsMarcados([]);
    toast.success(`${novos.length} leads adicionados à massa`);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    const reader = new FileReader();

    reader.onload = (event) => {
      try {
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];

        // Converter tudo para arrays brutos para encontrar o header corretamente
        const rawData: any[][] = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: "" });

        // Encontrar a linha do header: procura a linha que contém coluna de telefone
        let headerRowIndex = -1;
        for (let i = 0; i < Math.min(rawData.length, 10); i++) {
          const row = rawData[i];
          const rowJoined = row.map((c: any) => String(c).toLowerCase()).join(' | ');
          if (/whatsapp|telefone|celular|phone|cel/.test(rowJoined)) {
            headerRowIndex = i;
            break;
          }
        }

        if (headerRowIndex === -1) {
          toast.error("Nao foi possivel encontrar coluna de telefone na planilha.");
          return;
        }

        const headers: string[] = rawData[headerRowIndex].map((h: any) => String(h || '').trim());
        const dataRows = rawData.slice(headerRowIndex + 1);

        console.log('[Planilha] Headers encontrados:', headers);
        console.log('[Planilha] Total de linhas de dados:', dataRows.length);

        const contatos: ContatoPlanilha[] = dataRows
          .filter((row: any[]) => row.some((cell: any) => cell !== null && cell !== undefined && String(cell).trim() !== ''))
          .map((row: any[]) => {
            const rowObj: Record<string, string> = {};
            headers.forEach((h, idx) => { rowObj[h] = String(row[idx] || ''); });
            
            // Buscar nome
            const nomeKey = headers.find(h => /nome.*estabelecimento|razao|empresa|name/i.test(h)) || headers[0];
            const nome = rowObj[nomeKey] || '';
            
            // Buscar telefone
            const telKey = headers.find(h => /whatsapp|telefone|celular|phone|cel/i.test(h)) || '';
            const telefoneRaw = rowObj[telKey] || '';
            const telefone = telefoneRaw.replace(/\D/g, '');

            return { nome, telefone };
          })
          .filter(c => c.telefone.length >= 10);

        console.log('[Planilha] Contatos validos:', contatos.length);

        setContatosImportados(contatos);
        toast.success(`${contatos.length} contatos importados com sucesso!`);
      } catch (error) {
        console.error('Erro ao ler planilha:', error);
        toast.error("Erro ao ler a planilha. Verifique o formato.");
      }
    };

    reader.readAsArrayBuffer(file);
  };

  const criarCampanha = async () => {
    if (!novaCampanha.nome) {
      toast.error("Nome da campanha é obrigatório");
      return;
    }
    try {
      const { error } = await supabase.from('campanhas').insert([{
        nome: novaCampanha.nome, descricao: novaCampanha.descricao,
        tipo: novaCampanha.tipo, status: novaCampanha.status,
        data_inicio: novaCampanha.data_inicio || null,
        data_fim: novaCampanha.data_fim || null,
        meta: novaCampanha.meta || 0
      }]);
      if (error) throw error;
      toast.success("Campanha criada com sucesso!");
      setShowNovoDialog(false);
      setNovaCampanha({ nome: '', descricao: '', tipo: 'promocional', status: 'rascunho', data_inicio: '', data_fim: '', meta: 0 });
      loadCampanhas();
    } catch (error) {
      console.error('Erro ao criar campanha:', error);
      toast.error("Não foi possível criar a campanha.");
    }
  };

  const criarDisparo = async () => {
    // 19/10 — modo em-tela (Disparo): não há campanha de origem escolhida.
    // 02/11: vale para o diálogo "Novo Disparo" também — Usa/cria a
    // campanha "Disparos Diretos" pra criação nunca travar.
    let campanhaAtiva = campanhaSelecionada;
    if (!campanhaAtiva) {
      const { data: existentes } = await supabase
        .from('campanhas')
        .select('*')
        .eq('nome', 'Disparos Diretos')
        .limit(1);
      if (existentes && existentes.length > 0) {
        campanhaAtiva = existentes[0] as Campanha;
      } else {
        const { data: nova } = await supabase
          .from('campanhas')
          .insert([{
            nome: 'Disparos Diretos',
            descricao: 'Disparos criados direto na tela de Disparo',
            tipo: 'promocional', status: 'em_andamento', meta: 0,
          }])
          .select('*')
          .limit(1);
        campanhaAtiva = (nova && nova[0]) as Campanha;
      }
      if (campanhaAtiva) setCampanhaSelecionada(campanhaAtiva);
    }
    // 04/12 — aviso aponta o campo que falta (antes: genérico, e o
    // WhatsApp — primeiro do formulário — passava despercebido).
    const falta = campoObrigatorioFaltando(novoDisparo);
    if (falta) {
      toast.error(falta);
      return;
    }
    if (!campanhaAtiva) {
      toast.error("Preencha todos os campos obrigatórios");
      return;
    }

    // Verificar se tem fluxo OU mensagem antiga
    const temFluxo = fluxoSteps.length > 0;
    const temMensagem = novoDisparo.mensagem.trim().length > 0;
    
    if (!temFluxo && !temMensagem) {
      toast.error("Adicione um fluxo de mensagens ou escreva uma mensagem");
      return;
    }

    // Validação por tipo de envio
    if (tipoEnvio === 'avulso') {
      const numeros = novoDisparo.telefone_avulso
        .split(/[\n,]+/)
        .map(n => n.replace(/\D/g, '').trim())
        .filter(n => n.length >= 10);
      if (numeros.length === 0) {
        toast.error("Digite pelo menos um número de telefone válido");
        return;
      }
    }

    if (tipoEnvio === 'massa' && contatosImportados.length === 0) {
      toast.error("Faça upload de uma planilha com contatos");
      return;
    }

    if (tipoEnvio === 'remarketing') {
      if (!publicoRemarketing) {
        toast.error("Calcule o público de remarketing antes de criar");
        return;
      }
      if (publicoRemarketing.contatos.length === 0) {
        toast.error("Ninguém está nessa condição agora (24h sem responder)");
        return;
      }
    }

    // Validar passos do fluxo
    if (temFluxo) {
      for (const step of fluxoSteps) {
        if (step.type === 'text' && (!step.content || step.content.trim() === '')) {
          toast.error("Todos os passos de texto devem ter conteúdo");
          return;
        }
        if (step.type === 'image' && !step.base64) {
          toast.error("Todos os passos de imagem devem ter uma imagem selecionada");
          return;
        }
      }
    }

    try {
      // Montar fluxo_mensagens — imagem SOBE pro Storage (a WAHA exige base64
      // puro/URL; gravar o blob com prefixo `data:` era o bug da imagem 422 KB)
      let fluxo_mensagens = null;
      if (temFluxo) {
        fluxo_mensagens = await prepararPassosDoFluxo(
          fluxoSteps.map(step =>
            step.type === 'text'
              ? { type: 'text' as const, content: step.content }
              : { type: 'image' as const, base64: step.base64, mimetype: step.mimetype },
          ),
          async (base64, mimetype) => {
            try {
              const res = await fetch('/api/upload-media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ base64, mimetype, prefix: 'disparos' }),
              });
              if (!res.ok) return null;
              return (await res.json()).url ?? null;
            } catch {
              return null;
            }
          },
        );
      }

      let mensagemFinal = novoDisparo.mensagem;
      if (novoDisparo.promocao_id && mensagemFinal) {
        const promocao = promocoes.find(p => p.id === novoDisparo.promocao_id);
        if (promocao) mensagemFinal = mensagemFinal.replace(/\{\{promocao\}\}/g, promocao.cupom);
      }

      const contatosAvulso = tipoEnvio === 'avulso'
        ? novoDisparo.telefone_avulso
            .split(/[\n,]+/)
            .map(n => n.replace(/\D/g, '').trim())
            .filter(n => n.length >= 10)
            .map(n => ({ nome: '', telefone: n }))
        : [];

      const contatosFinais = tipoEnvio === 'massa'
        ? contatosImportados
        : tipoEnvio === 'remarketing'
          ? (publicoRemarketing?.contatos ?? [])
          : contatosAvulso;
      // A instância NUNCA entra na lista (o robô usa a coluna `instancia`):
      // prefixar colocava 'STK-3' como contato → chatId '553@c.us' → timeout
      // (bug 03/10 — o remarketing já estava corrigido, massa/avulso não).
      // `montarNumbers` ainda filtra entradas que não são telefone.
      const numbersWithInstance = montarNumbers(contatosFinais as any[]);

      // Upload da imagem antiga (compatibilidade)
      let imagem_url: string | null = null;
      if (disparoImage) {
        try {
          const base64Clean = disparoImage.base64.replace(/^data:[^;]+;base64,/, '');
          const uploadRes = await fetch('/api/upload-media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              base64: base64Clean,
              mimetype: disparoImage.mimetype,
              prefix: 'disparos',
            }),
          });
          if (uploadRes.ok) {
            const uploadData = await uploadRes.json();
            imagem_url = uploadData.url;
          }
        } catch (err) {
          console.error('Erro ao upload imagem:', err);
        }
      }

      // Enviar para API
      const body: any = {
        name: novoDisparo.nome,
        message: fluxo_mensagens ? '' : mensagemFinal,
        numbers: numbersWithInstance,
        status: 'rascunho',
        sent: 0,
        failed: 0,
        campanha_id: campanhaAtiva.id,
        instancia: novoDisparo.instanceName || 'STK-3',
        intervalo: novoDisparo.intervalo || 5,
        intervalo_passos: novoDisparo.intervalo_passos || 2,
        delay_inicial: novoDisparo.delay_inicial || 0,
        imagem_url,
      };

      // 02/11 — META de mensagens (coluna nova `meta`; ver migration 104)
      if (Number(novoDisparo.meta) > 0) body.meta = Number(novoDisparo.meta);

      // M1.3 — auditoria: de onde veio a lista (fica gravado na campanha)
      // 22/10: gravava 'avulso' até pro modo Massa — badge de origem exigia o real.
      body.tipo = tipoEnvio;
      if (tipoEnvio === 'remarketing') {
        body.regra = {
          origem: 'publico_sem_resposta_24h',
          janela_horas: publicoRemarketing.janela_horas ?? 24,
          total_no_publico: publicoRemarketing.total,
          contatos_enviados: contatosFinais.length,
          cortes: publicoRemarketing.cortes,
          nao_rematar_dias: publicoRemarketing.nao_rematar_dias ?? 7,
          criado_por: 'ui:marketing/campanhas',
        };
      }

      if (fluxo_mensagens) {
        body.fluxo_mensagens = fluxo_mensagens;
      }

      let { error } = await supabase.from('bulk_campaigns').insert([body]);

      // 02/11 — se a coluna `meta` ainda não existe no Supabase (migration 104
      // pendente), repete SEM ela para a criação nunca travar.
      if (error && body.meta !== undefined && /meta/i.test(error.message || '')) {
        const { meta, ...semMeta } = body;
        ({ error } = await supabase.from('bulk_campaigns').insert([semMeta]));
      }

      if (error) throw error;

      // 07/11 — o disparo nasce "rascunho": o aviso diz ONDE enviar,
      // senão o usuário cria e não acha o botão de Enviar.
      const dicaEnvio = " Agora clique em ENVIAR no Painel de Envios.";
      const msg = (tipoEnvio === 'remarketing'
        ? `Remarketing criado! ${contatosFinais.length} conversa(s) de 24h sem resposta.`
        : tipoEnvio === 'avulso'
          ? "Disparo avulso criado!"
          : `Disparo em massa criado! ${contatosImportados.length} contatos.`) + dicaEnvio;
      toast.success(msg);

      resetarDialog();
      loadCampanhas();
    } catch (error) {
      console.error('Erro ao criar disparo:', error);
      toast.error("Não foi possível criar o disparo.");
    }
  };

  const carregarPublicoRemarketing = async () => {
    setCarregandoPublico(true);
    try {
      const res = await fetch('/api/bulk/publico-remarketing?limite=200');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao calcular o público');
      setPublicoRemarketing(data);
    } catch (err) {
      console.error('Erro ao carregar público de remarketing:', err);
      setPublicoRemarketing(null);
      toast.error('Não consegui montar o público de remarketing.');
    } finally {
      setCarregandoPublico(false);
    }
  };

  useEffect(() => {
    if (tipoEnvio === 'remarketing' && !publicoRemarketing && !carregandoPublico) {
      carregarPublicoRemarketing();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipoEnvio]);

  const resetarDialog = () => {
    setShowDisparoDialog(false);
    setShowRemarketingDialog(false);
    setSomenteRemarketing(false);
    setEscolhendoCampanhaRemarketing(false);
    setNovoDisparo({ nome: '', mensagem: '', instanceName: '', phone_from: '', intervalo: 5, intervalo_passos: 2, delay_inicial: 0, promocao_id: '', telefone_avulso: '', meta: 0 });
    setDisparoImage(null);
    setFluxoSteps([]);
    setContatosImportados([]);
    setFileName('');
    setTipoEnvio('avulso');
    setPublicoRemarketing(null);
    setCarregandoPublico(false);
  };

  // FASE 1 (08/12) — as três opções da área de Disparos. "Disparo" abre o
  // diálogo de novo disparo (só Avulso e Em Massa); "Nova Tentativa" não
  // abre diálogo: troca a lista pela vista de reenvio (ver vistaDisparos).
  // AJUSTE (08/12) — "Remarketing" abre um fluxo próprio: primeiro o
  // seletor de campanha, depois o formulário de remarketing para aquela
  // campanha (o público é calculado sozinho pelo efeito de tipoEnvio).
  const abrirNovoDisparo = () => {
    setCampanhaSelecionada(null);
    resetarDialog();
    setShowDisparoDialog(true);
  };
  const abrirRemarketing = () => {
    setCampanhaSelecionada(null);
    resetarDialog();
    setTipoEnvio('remarketing');
    setSomenteRemarketing(true);
    setEscolhendoCampanhaRemarketing(true);
    setShowRemarketingDialog(true);
  };

  const enviarDisparo = async (disparoId: string) => {
    setSending(true);
    try {
      const response = await fetch('/api/bulk/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId: disparoId })
      });
      const result = await response.json();
      if (result.success) {
        toast.success(result.message || "Mensagens sendo enviadas.");
        loadCampanhas();
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      console.error('Erro ao enviar disparo:', error);
      toast.error("Não foi possível enviar o disparo.");
    } finally {
      setSending(false);
    }
  };
  const pararDisparo = async (disparoId: string) => {
    try {
      const { error } = await supabase
        .from('bulk_campaigns')
        .update({ status: 'cancelled' })
        .eq('id', disparoId);
      if (error) throw error;
      toast.success('Disparo cancelado!');
      loadCampanhas();
    } catch (error) {
      console.error('Erro ao cancelar disparo:', error);
      toast.error('Não foi possível cancelar.');
    }
  };

  // 05/10 — REENVIAR: só os contatos com falha, copiando mensagens/imagens/
  // instância do disparo original (rota /api/bulk/campaigns/reenviar).
  const reenviarDisparo = async (disparoId: string) => {
    const confirmado = confirm(
      "Reenviar apenas os contatos que falharam?\n\nQuem já recebeu não recebe de novo — números, mensagens e imagens vêm do disparo original."
    );
    if (!confirmado) return;
    setSending(true);
    try {
      const response = await fetch("/api/bulk/campaigns/reenviar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: disparoId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      toast.success(`Reenvio na fila: ${result.reenviando} contato(s) com falha.`);
      loadCampanhas();
    } catch (error: any) {
      console.error("Erro ao reenviar disparo:", error);
      toast.error(error?.message || "Não foi possível reenviar.");
    } finally {
      setSending(false);
    }
  };

  const excluirCampanha = async (campanhaId: string) => {
    try {
      const { error } = await supabase.from('campanhas').delete().eq('id', campanhaId);
      if (error) throw error;
      toast.success("Campanha excluída");
      loadCampanhas();
    } catch (error) {
      toast.error("Não foi possível excluir a campanha.");
    }
  };

  const excluirDisparo = async (disparoId: string) => {
    try {
      const { error } = await supabase.from('bulk_campaigns').delete().eq('id', disparoId);
      if (error) throw error;
      toast.success("Disparo excluído");
      loadCampanhas();
    } catch (error) {
      toast.error("Não foi possível excluir o disparo.");
    }
  };

  const getStatusBadge = (status: string) => {
    const styles: Record<string, string> = {
      rascunho: 'bg-gray-600 text-gray-100', agendado: 'bg-blue-600 text-blue-100',
      running: 'bg-yellow-600 text-yellow-100', em_andamento: 'bg-yellow-600 text-yellow-100',
      processing: 'bg-yellow-600 text-yellow-100',
      completed: 'bg-green-600 text-green-100', concluido: 'bg-green-600 text-green-100',
      pausado: 'bg-orange-600 text-orange-100', enviado: 'bg-green-600 text-green-100',
      processando: 'bg-blue-600 text-blue-100', erro: 'bg-red-600 text-red-100',
      pendente: 'bg-gray-600 text-gray-100', pending: 'bg-gray-600 text-gray-100',
 failed: 'bg-red-600 text-red-100',
 cancelled: 'bg-red-600 text-red-100'
 };
    const labels: Record<string, string> = {
      rascunho: 'Rascunho', agendado: 'Agendado',
      running: 'Enviando', em_andamento: 'Em Andamento',
      processing: 'Processando',
      completed: 'Concluído', concluido: 'Concluído',
      pausado: 'Pausado', enviado: 'Enviado',
      processando: 'Processando', erro: 'Erro',
      pendente: 'Pendente', pending: 'Pendente',
 failed: 'Falhou',
 cancelled: 'Cancelado'
 };
    return <Badge className={styles[status] || 'bg-gray-600'}>{labels[status] || status}</Badge>;
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
      </div>
    );
  }


  // 19/10 (pedido do Joao) — as 3 opcoes de disparo (Avulso/Em Massa/
  // Remarketing) tambem renderizam EMBUTIDAS na tela de Disparo: mesmo
  // corpo do dialogo, sem modal (props exibirSomenteCriar).
  const criarDisparoCorpo = (
    <>
          {/* 19/10 — DialogTitle exige o contexto do Dialog: no modo em-tela
              (tela de Disparo) usamos um cabeçalho próprio com Fechar */}
          {exibirSomenteCriar ? (
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-white font-semibold">Criar Disparo</h3>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => { resetarDialog(); aoFechar?.(); }}
                className="text-white/50 hover:text-white"
              >
                <X className="h-4 w-4 mr-1" /> Fechar
              </Button>
            </div>
          ) : (
            <DialogHeader>
              <DialogTitle className="text-white">
                {somenteRemarketing
                  ? (campanhaSelecionada
                    ? `Remarketing - ${campanhaSelecionada.nome}`
                    : 'Remarketing')
                  : campanhaSelecionada
                    ? `Criar Disparo - ${campanhaSelecionada.nome}`
                    : "Novo Disparo"}
              </DialogTitle>
            </DialogHeader>
          )
          }
          
          {/* 07/11 — aviso da arte vinda da galeria (Marketing > Criar Artes) */}
          {arteDe && (
            <div className="mb-3 rounded-lg border border-emerald-600/40 bg-emerald-600/10 px-3 py-2 text-sm text-emerald-200">
              🎨 Arte carregada da galeria: <b>{arteDe}</b> — confira a imagem no campo de anexo antes de enviar.
            </div>
          )}

          <Tabs value={tipoEnvio} onValueChange={(v) => setTipoEnvio(v as 'avulso' | 'massa' | 'remarketing')}>
            {/* 19/10 — na tela de Disparo as abas ficam no topo (bulk):
                aqui dentro escondemos a cópia (o conteúdo já nasce na aba
                certa via exibirSomenteCriar) */}
            {/* AJUSTE (08/12) — o Remarketing saiu do diálogo de Novo
                Disparo (tem fluxo próprio com escolha de campanha). As abas
                ficam escondidas no modo embutido (exibirSomenteCriar) e no
                diálogo de remarketing (somenteRemarketing) — nesses dois o
                conteúdo já nasce no tipo certo. O TabsContent de remarketing
                continua existindo: é ele que os dois modos renderizam. */}
            <TabsList className={exibirSomenteCriar || somenteRemarketing ? 'hidden' : 'bg-gray-700 w-full'}>
              <TabsTrigger value="avulso" className="flex-1 data-[state=active]:bg-emerald-600">
                <Send className="h-4 w-4 mr-2" /> Avulso
              </TabsTrigger>
              <TabsTrigger value="massa" className="flex-1 data-[state=active]:bg-emerald-600">
                <FileSpreadsheet className="h-4 w-4 mr-2" /> Em Massa
              </TabsTrigger>
            </TabsList>

            <div className="space-y-4 mt-4">
              {/* CAMPOS COMUNS */}
              {/* 04/12 — pedido do João: o WhatsApp vem PRIMEIRO. As pessoas
                  preenchem o que aparece primeiro e o campo de sessão estava
                  em terceiro, dividindo linha com Promoção — aí faltava o
                  WhatsApp e o aviso era genérico ("Preencha todos os campos
                  obrigatórios"), sem dizer qual. */}
              <div>
                <Label className="text-gray-300">Selecionar WhatsApp *</Label>
                <Select value={novoDisparo.instanceName} onValueChange={(v) => setNovoDisparo({...novoDisparo, instanceName: v})}>
                  <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue placeholder="Escolha de qual número será o disparo..." /></SelectTrigger>
                  <SelectContent className="bg-gray-700 border-gray-600">
                    {instances.map((instance) => (
                      <SelectItem key={instance.name} value={instance.name}>{instance.name} ({instance.number})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-gray-300">Nome do Disparo *</Label>
                <Input value={novoDisparo.nome} onChange={(e) => setNovoDisparo({...novoDisparo, nome: e.target.value})} placeholder="Ex: Envio 1 - Clientes Ativos" className="bg-gray-700 border-gray-600 text-white" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label className="text-gray-300">Meta de Mensagens</Label>
                  <Input
                    type="number"
                    min={0}
                    value={novoDisparo.meta || ''}
                    onChange={(e) => setNovoDisparo({...novoDisparo, meta: parseInt(e.target.value) || 0})}
                    placeholder="Ex: 100"
                    className="bg-gray-700 border-gray-600 text-white"
                  />
                </div>
                <div>
                  <Label className="text-gray-300">Promoção (Opcional)</Label>
                  <Select value={novoDisparo.promocao_id || undefined} onValueChange={(v) => setNovoDisparo({...novoDisparo, promocao_id: v})}>
                    <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue placeholder="Nenhuma" /></SelectTrigger>
                    <SelectContent className="bg-gray-700 border-gray-600">
                      {promocoes.map((promocao) => (
                        <SelectItem key={promocao.id} value={promocao.id}>{promocao.nome} ({promocao.cupom})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* ABAS POR TIPO */}
              <TabsContent value="avulso" className="space-y-4 mt-0">
                <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600">
                  <Label className="text-gray-300">Números de Telefone *</Label>
                  <Textarea
                    value={novoDisparo.telefone_avulso}
                    onChange={(e) => {
                      // Permitir apenas números, vírgulas, espaços, quebras de linha e + no início
                      const raw = e.target.value;
                      setNovoDisparo({...novoDisparo, telefone_avulso: raw});
                    }}
                    placeholder={"556299190117\n556299190118\n556299190119"}
                    className="bg-gray-700 border-gray-600 text-white mt-1 min-h-[100px] font-mono text-sm"
                  />
                  <p className="text-gray-500 text-xs mt-1">
                    Um número por linha, ou separados por vírgula. Formato: código do país + DDD + número
                  </p>
                  {novoDisparo.telefone_avulso && (() => {
                    const numeros = novoDisparo.telefone_avulso
                      .split(/[\n,]+/)
                      .map(n => n.replace(/\D/g, '').trim())
                      .filter(n => n.length >= 10);
                    return numeros.length > 0 ? (
                      <div className="mt-2 flex items-center gap-2">
                        <Badge className="bg-emerald-600 text-emerald-100">{numeros.length} número{numeros.length > 1 ? 's' : ''}</Badge>
                        <span className="text-gray-400 text-xs">será{numeros.length > 1 ? 'ão' : ''} enviada{numeros.length > 1 ? 's' : ''} 1 mensagem para cada</span>
                      </div>
                    ) : null;
                  })()}
                </div>
                
                {/* FLUXO DE MENSAGENS */}
                <div>
                  <Label className="text-gray-300">Fluxo de Mensagens</Label>
                  <p className="text-gray-500 text-xs mb-2">Monte a sequência: texto → imagem → texto → etc.</p>
                  
                  {fluxoSteps.length > 0 ? (
                    <div className="space-y-2">
                      {fluxoSteps.map((step, idx) => (
                        <div key={step.id} className="bg-gray-700/50 rounded-lg p-3 border border-gray-600">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100' : 'bg-purple-600 text-purple-100'}>
                                {step.type === 'text' ? '📝 Texto' : '🖼️ Imagem'} #{idx + 1}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-1">
                              <button onClick={() => moverPasso(step.id, 'up')} disabled={idx === 0} className="text-gray-400 hover:text-white disabled:opacity-30 p-1">
                                <ChevronUp className="h-4 w-4" />
                              </button>
                              <button onClick={() => moverPasso(step.id, 'down')} disabled={idx === fluxoSteps.length - 1} className="text-gray-400 hover:text-white disabled:opacity-30 p-1">
                                <ChevronDown className="h-4 w-4" />
                              </button>
                              <button onClick={() => removerPasso(step.id)} className="text-gray-400 hover:text-red-400 p-1">
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                          
                          {step.type === 'text' ? (
                            <Textarea
                              value={step.content || ''}
                              onChange={(e) => atualizarConteudo(step.id, e.target.value)}
                              placeholder="Digite sua mensagem aqui..."
                              className="bg-gray-700 border-gray-600 text-white min-h-[80px] text-sm"
                            />
                          ) : (
                            <div>
                              {step.preview ? (
                                <div className="flex items-center gap-3 p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <img src={step.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg" />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                  </div>
                                  <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined } : s))} className="text-gray-400 hover:text-red-400">
                                    <X className="h-4 w-4" />
                                  </button>
                                </div>
                              ) : (
                                <label className="flex items-center gap-2 w-full p-3 border border-dashed border-gray-500 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors">
                                  <Image className="h-5 w-5 text-gray-400" />
                                  <span className="text-sm text-gray-400">Selecionar imagem</span>
                                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFluxoImageSelect(e, step.id)} />
                                </label>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-gray-700/30 rounded-lg p-4 border border-dashed border-gray-600 text-center">
                      <p className="text-gray-400 text-sm mb-3">Nenhum passo adicionado</p>
                    </div>
                  )}
                  
                  {/* Botões para adicionar passos */}
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => adicionarPasso('text')} className="flex items-center gap-1 px-3 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Texto
                    </button>
                    <button onClick={() => adicionarPasso('image')} className="flex items-center gap-1 px-3 py-1.5 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Imagem
                    </button>
                  </div>
                  
                  {fluxoSteps.length > 0 && (
                    <p className="text-emerald-400 text-xs mt-2">✅ {fluxoSteps.length} passo{fluxoSteps.length > 1 ? 's' : ''} • 2s entre cada envio</p>
                  )}
                  
                  {/* Separador: Ou use mensagem única */}
                  <div className="flex items-center gap-2 mt-4">
                    <div className="flex-1 h-px bg-gray-600"></div>
                    <span className="text-gray-500 text-xs">ou use mensagem única</span>
                    <div className="flex-1 h-px bg-gray-600"></div>
                  </div>
                  
                  {/* Mensagem única (alternativa ao fluxo) */}
                  <div className="mt-2">
                    <Textarea 
                      value={novoDisparo.mensagem} 
                      onChange={(e) => setNovoDisparo({...novoDisparo, mensagem: e.target.value})} 
                      placeholder="Se não quiser usar fluxo, digite uma mensagem única aqui..." 
                      className="bg-gray-700 border-gray-600 text-white min-h-[80px] text-sm" 
                    />
                    <p className="text-gray-500 text-xs mt-1">Use {'{{nome}}'}, {'{{telefone}}'}, {'{{promocao}}'}</p>
                  </div>
                  
                  {/* Imagem única (alternativa ao fluxo) */}
                  <div className="mt-2">
                    <Label className="text-gray-300 text-xs">
                      <Image className="inline h-3 w-3 mr-1" />
                      Imagem única (opcional)
                    </Label>
                    {disparoImage ? (
                      <div className="flex items-center gap-3 mt-1 p-2 bg-gray-700/50 rounded-lg border border-gray-600">
                        <img src={disparoImage.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg border border-gray-500" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs text-gray-300 truncate">{disparoImage.name}</p>
                          <p className="text-[10px] text-emerald-400">✅ Enviada após o texto</p>
                        </div>
                        <button onClick={() => setDisparoImage(null)} className="text-gray-400 hover:text-red-400 transition-colors">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center gap-2 w-full p-2 border border-dashed border-gray-600 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors mt-1">
                        <Image className="h-4 w-4 text-gray-400" />
                        <span className="text-xs text-gray-400">Selecionar imagem</span>
                        <input type="file" accept="image/*" className="hidden" onChange={handleDisparoImageSelect} />
                      </label>
                    )}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="massa" className="space-y-4 mt-0">
                <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600">
                  <Label className="text-gray-300">Planilha de Contatos *</Label>
                  <div className="mt-2">
                    <label className="flex items-center justify-center gap-2 w-full h-32 border-2 border-dashed border-gray-600 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors">
                      <div className="text-center">
                        <Upload className="h-8 w-8 mx-auto text-gray-400 mb-2" />
                        {fileName ? (
                          <div>
                            <p className="text-emerald-400 font-medium">{fileName}</p>
                            <p className="text-gray-500 text-xs">{contatosImportados.length} contatos encontrados</p>
                          </div>
                        ) : (
                          <div>
                            <p className="text-gray-400">Clique para fazer upload</p>
                            <p className="text-gray-500 text-xs">Formatos: .xlsx, .xls, .csv</p>
                          </div>
                        )}
                      </div>
                      <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFileUpload} className="hidden" />
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={abrirEscolherLeads}
                      className="mt-2 border-gray-600 text-gray-300 hover:text-white hover:border-emerald-500"
                    >
                      📇 Escolher leads do cadastro
                    </Button>
                  </div>
                  {contatosImportados.length > 0 && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-gray-300 text-sm font-medium">Pré-visualização dos contatos:</p>
                        <Button size="sm" variant="ghost" onClick={() => { setContatosImportados([]); setFileName(''); }} className="text-red-400 hover:text-red-300">
                          <X className="h-4 w-4 mr-1" /> Limpar
                        </Button>
                      </div>
                      <div className="max-h-40 overflow-y-auto bg-gray-800 rounded-lg">
                        <Table>
                          <TableHeader>
                            <TableRow className="border-gray-700">
                              <TableHead className="text-gray-300 text-xs">Nome</TableHead>
                              <TableHead className="text-gray-300 text-xs">Telefone</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {contatosImportados.slice(0, 10).map((contato, idx) => (
                              <TableRow key={idx} className="border-gray-700">
                                <TableCell className="text-white text-sm py-1">{contato.nome || '-'}</TableCell>
                                <TableCell className="text-gray-300 text-sm py-1">{contato.telefone}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                        {contatosImportados.length > 10 && (
                          <p className="text-center text-gray-500 text-xs py-2">...e mais {contatosImportados.length - 10} contatos</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                
                {/* FLUXO DE MENSAGENS - Em Massa */}
                <div>
                  <Label className="text-gray-300">Fluxo de Mensagens</Label>
                  <p className="text-gray-500 text-xs mb-2">Monte a sequência: texto → imagem → texto → etc.</p>
                  
                  {fluxoSteps.length > 0 ? (
                    <div className="space-y-2">
                      {fluxoSteps.map((step, idx) => (
                        <div key={step.id} className="bg-gray-700/50 rounded-lg p-3 border border-gray-600">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100' : 'bg-purple-600 text-purple-100'}>
                                {step.type === 'text' ? '📝 Texto' : '🖼️ Imagem'} #{idx + 1}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-1">
                              <button onClick={() => moverPasso(step.id, 'up')} disabled={idx === 0} className="text-gray-400 hover:text-white disabled:opacity-30 p-1">
                                <ChevronUp className="h-4 w-4" />
                              </button>
                              <button onClick={() => moverPasso(step.id, 'down')} disabled={idx === fluxoSteps.length - 1} className="text-gray-400 hover:text-white disabled:opacity-30 p-1">
                                <ChevronDown className="h-4 w-4" />
                              </button>
                              <button onClick={() => removerPasso(step.id)} className="text-gray-400 hover:text-red-400 p-1">
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                          
                          {step.type === 'text' ? (
                            <div>
                              <Textarea
                                value={step.content || ''}
                                onChange={(e) => atualizarConteudo(step.id, e.target.value)}
                                placeholder="Digite sua mensagem aqui..."
                                className="bg-gray-700 border-gray-600 text-white min-h-[80px] text-sm"
                              />
                              <div className="flex items-center gap-2 mt-1">
                                <button type="button" onClick={() => atualizarConteudo(step.id, (step.content || '') + '{{nome}}')} className="text-[10px] bg-gray-700 hover:bg-gray-600 px-1.5 py-0.5 rounded text-emerald-400">
                                  {'{{nome}}'}
                                </button>
                                <button type="button" onClick={() => atualizarConteudo(step.id, (step.content || '') + '{{telefone}}')} className="text-[10px] bg-gray-700 hover:bg-gray-600 px-1.5 py-0.5 rounded text-emerald-400">
                                  {'{{telefone}}'}
                                </button>
                                <button type="button" onClick={() => atualizarConteudo(step.id, (step.content || '') + '{{promocao}}')} className="text-[10px] bg-gray-700 hover:bg-gray-600 px-1.5 py-0.5 rounded text-emerald-400">
                                  {'{{promocao}}'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div>
                              {step.preview ? (
                                <div className="flex items-center gap-3 p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <img src={step.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg" />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                  </div>
                                  <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined } : s))} className="text-gray-400 hover:text-red-400">
                                    <X className="h-4 w-4" />
                                  </button>
                                </div>
                              ) : (
                                <label className="flex items-center gap-2 w-full p-3 border border-dashed border-gray-500 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors">
                                  <Image className="h-5 w-5 text-gray-400" />
                                  <span className="text-sm text-gray-400">Selecionar imagem</span>
                                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFluxoImageSelect(e, step.id)} />
                                </label>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-gray-700/30 rounded-lg p-4 border border-dashed border-gray-600 text-center">
                      <p className="text-gray-400 text-sm mb-3">Nenhum passo adicionado</p>
                    </div>
                  )}
                  
                  {/* Botões para adicionar passos */}
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => adicionarPasso('text')} className="flex items-center gap-1 px-3 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Texto
                    </button>
                    <button onClick={() => adicionarPasso('image')} className="flex items-center gap-1 px-3 py-1.5 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Imagem
                    </button>
                  </div>
                  
                  {fluxoSteps.length > 0 && (
                    <p className="text-emerald-400 text-xs mt-2">✅ {fluxoSteps.length} passo{fluxoSteps.length > 1 ? 's' : ''} • 2s entre cada envio</p>
                  )}
                  
                  {/* Separador */}
                  <div className="flex items-center gap-2 mt-4">
                    <div className="flex-1 h-px bg-gray-600"></div>
                    <span className="text-gray-500 text-xs">ou use mensagem única</span>
                    <div className="flex-1 h-px bg-gray-600"></div>
                  </div>
                  
                  {/* Mensagem única (alternativa) */}
                  <div className="mt-2">
                    <Label className="text-gray-300 text-xs">Mensagem única</Label>
                    <Textarea 
                      value={novoDisparo.mensagem} 
                      onChange={(e) => setNovoDisparo({...novoDisparo, mensagem: e.target.value})} 
                      placeholder="Se não quiser usar fluxo, digite uma mensagem única aqui..." 
                      className="bg-gray-700 border-gray-600 text-white min-h-[80px] text-sm mt-1" 
                    />
                    <p className="text-gray-500 text-xs mt-1">Use {'{{nome}}'}, {'{{telefone}}'}, {'{{promocao}}'}</p>
                  </div>
                  
                  {/* Imagem única (alternativa) */}
                  <div className="mt-2">
                    <Label className="text-gray-300 text-xs">
                      <Image className="inline h-3 w-3 mr-1" />
                      Imagem única (opcional)
                    </Label>
                    {disparoImage ? (
                      <div className="flex items-center gap-3 mt-1 p-2 bg-gray-700/50 rounded-lg border border-gray-600">
                        <img src={disparoImage.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg border border-gray-500" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs text-gray-300 truncate">{disparoImage.name}</p>
                          <p className="text-[10px] text-emerald-400">✅ Enviada após o texto</p>
                        </div>
                        <button onClick={() => setDisparoImage(null)} className="text-gray-400 hover:text-red-400 transition-colors">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center gap-2 w-full p-2 border border-dashed border-gray-600 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors mt-1">
                        <Image className="h-4 w-4 text-gray-400" />
                        <span className="text-xs text-gray-400">Selecionar imagem</span>
                        <input type="file" accept="image/*" className="hidden" onChange={handleDisparoImageSelect} />
                      </label>
                    )}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="remarketing" className="space-y-4 mt-0">
                <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-gray-300">Público — cliente sem responder há 24h</Label>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={carregarPublicoRemarketing}
                      disabled={carregandoPublico}
                      className="h-7 border-gray-600 text-gray-300 hover:bg-gray-700"
                    >
                      {carregandoPublico
                        ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        : <RefreshCw className="h-3.5 w-3.5" />}
                      Recalcular
                    </Button>
                  </div>

                  {carregandoPublico ? (
                    <p className="text-xs text-gray-400">Calculando o público...</p>
                  ) : publicoRemarketing ? (
                    publicoRemarketing.contatos.length === 0 ? (
                      <p className="text-sm text-gray-400">
                        Ninguém está nessa condição agora: ou o cliente respondeu, ou a conversa está fechada.
                      </p>
                    ) : (
                      <>
                        <p className="text-emerald-400 text-sm">
                          <strong>{publicoRemarketing.contatos.length}</strong> de{' '}
                          {publicoRemarketing.total} conversa(s) receberão esta mensagem
                        </p>
                        <p className="text-xs text-gray-500 leading-relaxed">
                          Regra: nós falamos por último e o cliente não respondeu em 24h, com a conversa aberta.
                          Fora do envio: {publicoRemarketing.cortes?.opt_out ?? 0} pediu para parar e{' '}
                          {publicoRemarketing.cortes?.recencia ?? 0} já recebeu remarketing nos últimos{' '}
                          {publicoRemarketing.nao_rematar_dias ?? 7} dias.
                          {publicoRemarketing.limitado
                            ? ` Corte de segurança: máximo ${publicoRemarketing.limite} por disparo.`
                            : ''}
                        </p>
                        <ul className="max-h-36 overflow-y-auto space-y-1 pr-1">
                          {publicoRemarketing.contatos.slice(0, 12).map((c: any) => (
                            <li key={c.telefone} className="text-xs text-gray-400 flex justify-between gap-2">
                              <span className="truncate">{c.nome || 'Sem nome'}</span>
                              <span className="text-gray-500 shrink-0">{c.telefone}</span>
                            </li>
                          ))}
                        </ul>
                        {publicoRemarketing.contatos.length > 12 && (
                          <p className="text-xs text-gray-500">
                            +{publicoRemarketing.contatos.length - 12} outros
                          </p>
                        )}
                      </>
                    )
                  ) : (
                    <p className="text-xs text-gray-400">
                      Não consegui calcular o público. Clique em recalcular.
                    </p>
                  )}

                  <p className="text-xs text-gray-500">
                    Dica: use <code className="text-gray-400">{'{{nome}}'}</code> na mensagem para personalizar.
                    Quem responder já sai da próxima leva (a bola passa a ser do cliente).
                  </p>
                </div>
              </TabsContent>

              {/* DELAY ANTES DO PRIMEIRO DISPARO */}
              <div>
                <Label className="text-gray-300">Aguuardar antes do 1º disparo (segundos)</Label>
                <Input type="number" min={0} max={600} value={novoDisparo.delay_inicial} onChange={(e) => setNovoDisparo({...novoDisparo, delay_inicial: parseInt(e.target.value) || 0})} className="bg-gray-700 border-gray-600 text-white" />
                <p className="text-xs text-gray-500 mt-1">Tempo de espera antes de enviar a primeira mensagem</p>
              </div>

              {/* INTERVALO ENTRE ENVIOS */}
              <div>
                <Label className="text-gray-300">Enviar a cada (segundos)</Label>
                <Input type="number" min={1} max={120} value={novoDisparo.intervalo} onChange={(e) => setNovoDisparo({...novoDisparo, intervalo: parseInt(e.target.value) || 5})} className="bg-gray-700 border-gray-600 text-white" />
                <p className="text-xs text-gray-500 mt-1">Intervalo fixo entre cada envio</p>
              </div>

              {/* DELAY ENTRE PASSOS DO FLUXO */}
              {fluxoSteps.length > 0 && (
                <div>
                  <Label className="text-gray-300">Delay entre passos (segundos)</Label>
                  <Input type="number" min={1} max={30} value={novoDisparo.intervalo_passos} onChange={(e) => setNovoDisparo({...novoDisparo, intervalo_passos: parseInt(e.target.value) || 2})} className="bg-gray-700 border-gray-600 text-white" />
                  <p className="text-xs text-gray-500 mt-1">Pausa entre cada mensagem do fluxo</p>
                </div>
              )}

              {/* RESUMO */}
              <div className="bg-gray-700/50 rounded-lg p-4">
                <p className="text-gray-300 text-sm"><strong>Vinculado à campanha:</strong> {campanhaSelecionada?.nome || 'Sem campanha (avulso)'}</p>
                {somenteRemarketing && (
                  <Button size="sm" variant="ghost" onClick={() => setEscolhendoCampanhaRemarketing(true)} className="text-gray-300 hover:text-white px-0 h-6">
                    Trocar campanha
                  </Button>
                )}
                {tipoEnvio === 'remarketing' && publicoRemarketing && (
                  <p className="text-emerald-400 text-sm mt-1">
                    <strong>{publicoRemarketing.contatos.length}</strong> conversa(s) sem resposta serão retomadas
                  </p>
                )}
                {tipoEnvio === 'massa' && contatosImportados.length > 0 && (
                  <p className="text-emerald-400 text-sm mt-1"><strong>{contatosImportados.length}</strong> mensagens serão enviadas</p>
                )}
                {tipoEnvio === 'avulso' && novoDisparo.telefone_avulso && (() => {
                  const count = novoDisparo.telefone_avulso
                    .split(/[\n,]+/)
                    .map(n => n.replace(/\D/g, '').trim())
                    .filter(n => n.length >= 10).length;
                  return count > 0 ? (
                    <p className="text-emerald-400 text-sm mt-1"><strong>{count}</strong> mensagens serão enviadas</p>
                  ) : null;
                })()}
              </div>

              <Button onClick={criarDisparo} className="w-full bg-emerald-600 hover:bg-emerald-700">
                {tipoEnvio === 'massa'
                  ? `Criar Disparo (${contatosImportados.length} contatos)`
                  : tipoEnvio === 'remarketing'
                    ? `Criar Disparo (${publicoRemarketing?.contatos.length ?? 0} contatos)`
                    : 'Criar Disparo'}
              </Button>
            </div>
          </Tabs>
    </>
  );

  const blocoCriarEmTela = (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-4 max-w-3xl mb-4">
      {criarDisparoCorpo}
    </div>
  );

  if (exibirSomenteCriar) return blocoCriarEmTela;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">DISPAROS</h1>
        <p className="text-gray-400">
          Gerencie seus disparos e acompanhe o resultado de cada envio.
        </p>
      </div>

      {/* FASE 1 (08/12) — três opções clicáveis no lugar do antigo botão
          "+ Novo Disparo": Disparo (criar um novo), Nova Tentativa (os que
          ficaram para trás) e Remarketing (retomar quem não respondeu). */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={abrirNovoDisparo}
          className="text-left bg-gray-800/50 border border-gray-700 rounded-lg p-4 hover:bg-gray-700/30 transition-colors"
        >
          <span className="flex items-center gap-2 text-white font-semibold">
            <Send className="h-5 w-5 text-emerald-400" /> Disparo
          </span>
          <span className="block text-gray-400 text-sm mt-1">
            Fazer um novo disparo avulso ou em massa
          </span>
        </button>
        <button
          type="button"
          onClick={() => setVistaDisparos('nova-tentativa')}
          className={`text-left bg-gray-800/50 border rounded-lg p-4 hover:bg-gray-700/30 transition-colors ${vistaDisparos === 'nova-tentativa' ? 'border-amber-500' : 'border-gray-700'}`}
        >
          <span className="flex items-center gap-2 text-white font-semibold">
            <RotateCcw className="h-5 w-5 text-amber-400" /> Nova Tentativa
            <Badge className="bg-amber-600 text-amber-100 ml-1">{novaTentativa.length}</Badge>
          </span>
          <span className="block text-gray-400 text-sm mt-1">
            {novaTentativa.length === 0
              ? 'Nenhum disparo esperando nova tentativa'
              : `${novaTentativa.length} disparo${novaTentativa.length > 1 ? 's' : ''} com falhas esperando reenvio`}
          </span>
        </button>
        <button
          type="button"
          onClick={abrirRemarketing}
          className="text-left bg-gray-800/50 border border-gray-700 rounded-lg p-4 hover:bg-gray-700/30 transition-colors"
        >
          <span className="flex items-center gap-2 text-white font-semibold">
            <RefreshCw className="h-5 w-5 text-emerald-400" /> Remarketing
          </span>
          <span className="block text-gray-400 text-sm mt-1">
            Escolher a campanha e retomar conversas sem resposta há 24h
          </span>
        </button>
      </div>

      {vistaDisparos === 'nova-tentativa' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-white">Nova Tentativa</h2>
              <p className="text-gray-400 text-sm">
                Disparos parados com falhas — o reenvio manda só para quem não recebeu.
              </p>
            </div>
            <Button variant="ghost" onClick={() => setVistaDisparos('lista')} className="text-gray-300 hover:text-white">
              ← Voltar para Disparos
            </Button>
          </div>
          {novaTentativa.length === 0 ? (
            <Card className="bg-gray-800/50 border-gray-700">
              <CardContent className="flex flex-col items-center justify-center py-12">
                <RotateCcw className="h-12 w-12 text-gray-500 mb-4" />
                <p className="text-gray-400 text-lg">Nenhum disparo esperando nova tentativa</p>
                <p className="text-gray-500 text-sm mt-1">Quando um disparo parar com falhas, ele aparece aqui</p>
              </CardContent>
            </Card>
          ) : (
            <Card className="bg-gray-800/50 border-gray-700">
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-gray-700">
                      <TableHead className="text-gray-300">Nome</TableHead>
                      <TableHead className="text-gray-300">Campanha</TableHead>
                      <TableHead className="text-gray-300">Número de origem</TableHead>
                      <TableHead className="text-gray-300">Contatos</TableHead>
                      <TableHead className="text-gray-300">Enviados</TableHead>
                      <TableHead className="text-gray-300">Falhas</TableHead>
                      <TableHead className="text-gray-300">Erro</TableHead>
                      <TableHead className="text-gray-300">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {novaTentativa.map(({ campanhaNome, disparo }) => (
                      <TableRow key={disparo.id} className="border-gray-700">
                        <TableCell className="text-white font-medium cursor-pointer hover:text-emerald-400 transition-colors" onClick={() => abrirDetalheDisparo(disparo)}>
                          {disparo.name}
                          {disparo.tipo === 'remarketing' && (
                            <span className="ml-2 inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 align-middle">
                              Remarketing
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-gray-300">{campanhaNome}</TableCell>
                        <TableCell className="text-gray-300 whitespace-nowrap">
                          {(() => {
                            const origem = numeroDeOrigem(mapaNumeros, disparo.instancia);
                            return origem ? `📞 ${origem}` : <span className="text-gray-500">-</span>;
                          })()}
                        </TableCell>
                        <TableCell className="text-gray-300">{Array.isArray(disparo.numbers) ? disparo.numbers.length - (typeof disparo.numbers[0] === 'string' ? 1 : 0) : 1}</TableCell>
                        <TableCell className="text-gray-300">{disparo.sent || 0}</TableCell>
                        <TableCell className="text-red-400">{disparo.failed || 0}</TableCell>
                        <TableCell className="text-gray-400 text-xs max-w-[150px] truncate" title={disparo.error_log || ''}>
                          {disparo.error_log ? (
                            <span className="text-red-400">{disparo.error_log.substring(0, 50)}{disparo.error_log.length > 50 ? '...' : ''}</span>
                          ) : (
                            <span className="text-gray-500">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Button size="sm" onClick={() => reenviarDisparo(disparo.id)} disabled={sending} className="bg-amber-600 hover:bg-amber-700 text-white">
                            <RotateCcw className="h-4 w-4 mr-1" /> Reenviar
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <>
          {/* FASE 1 (08/12) — filtro por status: a lista misturava rascunho,
              em andamento, concluído e falhado sem distinção. */}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar disparos por status">
            {FILTROS_STATUS.map((f) => (
              <Button
                key={f.valor}
                size="sm"
                variant={filtroStatus === f.valor ? 'default' : 'outline'}
                onClick={() => setFiltroStatus(f.valor)}
                className={filtroStatus === f.valor ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
              >
                {f.rotulo} ({contagemPorStatus[f.valor] ?? 0})
              </Button>
            ))}
          </div>

          <div className="grid gap-4">
            {campanhas.length === 0 ? (
              <Card className="bg-gray-800/50 border-gray-700">
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <Megaphone className="h-12 w-12 text-gray-500 mb-4" />
                  <p className="text-gray-400 text-lg">Nenhuma campanha criada</p>
                  <p className="text-gray-500 text-sm mt-1">Crie sua primeira campanha para começar</p>
                </CardContent>
              </Card>
            ) : campanhasFiltradas.length === 0 ? (
              <Card className="bg-gray-800/50 border-gray-700">
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <p className="text-gray-400 text-lg">Nenhum grupo com esse status</p>
                  <p className="text-gray-500 text-sm mt-1">Troque o filtro ou limpe para ver todos os disparos</p>
                  <Button size="sm" variant="outline" onClick={() => setFiltroStatus('todos')} className="mt-4 border-gray-600 text-gray-300 hover:text-white">
                    Limpar filtro
                  </Button>
                </CardContent>
              </Card>
            ) : (
              campanhasFiltradas.map((campanha) => {
            const stats = getCampanhaStats(campanha);
            const aberto = !!campanhaModal && campanhaModal.id === campanha.id;
            // AJUSTE (08/12) — badge só quando o grupo é uniforme; grupo
            // misto não mostra badge (statusDoCartao retorna null).
            const badgeStatus = statusDoCartao(campanha.disparos || [], campanha.status);
            return (
              <Card key={campanha.id} className="bg-gray-800/50 border-gray-700">
                <CardHeader className="cursor-pointer hover:bg-gray-700/30 transition-colors" onClick={() => {
                  setCampanhaModal(campanha);
                  setLogsDisparoId(null);
                  setResultadoRemarketing(null);
                }}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-lg bg-emerald-600/20 flex items-center justify-center">
                        <Megaphone className="h-6 w-6 text-emerald-400" />
                      </div>
                      <div>
                        <CardTitle className="text-white text-lg">{campanha.nome}</CardTitle>
                        <p className="text-gray-400 text-sm">{campanha.descricao || 'Sem descrição'}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <p className="text-white font-semibold">{stats.totalDisparos} disparos</p>
                        <p className="text-gray-400 text-sm">{stats.totalEnviados} mensagens</p>
                      </div>
                      {badgeStatus ? getStatusBadge(badgeStatus) : null}
                      <span className="text-xs text-gray-500">ver detalhes</span>
                      {aberto ? <ChevronUp className="h-5 w-5 text-gray-400" /> : <ChevronDown className="h-5 w-5 text-gray-400" />}
                    </div>
                  </div>
                </CardHeader>
                <Dialog open={!!campanhaModal && campanhaModal.id === campanha.id} onOpenChange={(o) => { if (!o) setCampanhaModal(null); }}>
                  <DialogContent className="bg-gray-800 border-gray-700 max-w-6xl max-h-[90vh] overflow-y-auto">
                    <DialogTitle className="text-white flex items-center gap-2">
                      <Megaphone className="h-5 w-5 text-emerald-400" />
                      {campanha.nome}
                    </DialogTitle>
                    <p className="text-gray-400 text-sm">{campanha.descricao || 'Sem descrição'}</p>
                    <div className="border-t border-gray-700 pt-4">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-white font-medium">Disparos desta Campanha</h3>
                        <div className="flex gap-2">
                          {campanha.id !== '__avulsos' && (
                            <Button size="sm" onClick={(e) => { e.stopPropagation(); setCampanhaSelecionada(campanha); setTipoEnvio('avulso'); setSomenteRemarketing(false); setShowDisparoDialog(true); }} className="bg-emerald-600 hover:bg-emerald-700">
                              <Plus className="h-4 w-4 mr-1" /> Novo Disparo
                            </Button>
                          )}
                          {campanha.id !== '__avulsos' && (
                            <Button size="sm" variant="destructive" onClick={(e) => { e.stopPropagation(); excluirCampanha(campanha.id); }}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                      {campanha.disparos && campanha.disparos.length > 0 ? (
                        <Table>
                          <TableHeader>
                            <TableRow className="border-gray-700">
                              <TableHead className="text-gray-300">Nome</TableHead>
                              <TableHead className="text-gray-300">Número de origem</TableHead>
                              <TableHead className="text-gray-300">Contatos</TableHead>
                              <TableHead className="text-gray-300">Enviados</TableHead>
                              <TableHead className="text-gray-300">Falhas</TableHead>
                              <TableHead className="text-gray-300">Status</TableHead>
                              <TableHead className="text-gray-300">Erro</TableHead>
                              <TableHead className="text-gray-300">Ações</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {campanha.disparos.map((disparo) => (
                              <Fragment key={disparo.id}>
                                <TableRow className="border-gray-700">
                                  <TableCell className="text-white font-medium cursor-pointer hover:text-emerald-400 transition-colors" onClick={() => abrirDetalheDisparo(disparo)}>
                                    {disparo.name}
                                    {disparo.tipo === 'remarketing' && (
                                      <span className="ml-2 inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 align-middle">
                                        Remarketing
                                      </span>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-gray-300 whitespace-nowrap">
                                    <span title={disparo.instancia || ''}>
                                      {(() => {
                                        const origem = numeroDeOrigem(mapaNumeros, disparo.instancia);
                                        return origem ? `📞 ${origem}` : <span className="text-gray-500">-</span>;
                                      })()}
                                    </span>
                                  </TableCell>
                                  <TableCell className="text-gray-300">
                                    {Array.isArray(disparo.numbers) ? disparo.numbers.length - (typeof disparo.numbers[0] === 'string' ? 1 : 0) : 1}
                                  </TableCell>
                                  <TableCell className="text-gray-300">{disparo.sent || 0}</TableCell>
                                  <TableCell className="text-red-400">{disparo.failed || 0}</TableCell>
                                  <TableCell>{getStatusBadge(disparo.status)}</TableCell>
                                  <TableCell className="text-gray-400 text-xs max-w-[150px] truncate" title={disparo.error_log || ''}>
                                    {disparo.error_log ? (
                                      <span className="text-red-400">{disparo.error_log.substring(0, 50)}{disparo.error_log.length > 50 ? '...' : ''}</span>
                                    ) : (
                                      <span className="text-gray-500">-</span>
                                    )}
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex gap-1">
                                      {disparo.status === 'rascunho' && (
                                        <Button size="sm" variant="ghost" title="Enviar disparo" onClick={() => enviarDisparo(disparo.id)} disabled={sending} className="text-emerald-400 hover:text-emerald-300">
                                          <Send className="h-4 w-4" />
                                        </Button>
                                      )}
                                      {(disparo.status === 'running' || disparo.status === 'processing') && (
                                        <Button size="sm" variant="ghost" onClick={() => pararDisparo(disparo.id)} className="text-red-400 hover:text-red-300">
                                          <Square className="h-4 w-4" />
                                        </Button>
                                      )}
                                      {(disparo.status === 'running' || disparo.status === 'processing' || disparo.status === 'completed' || disparo.status === 'cancelled') && (
                                        <Button size="sm" variant="ghost" onClick={() => {
                                          setLogsDisparoId(disparo.id);
                                          loadDisparoLogs(disparo.id);
                                          if (disparo.tipo === 'remarketing') loadResultadoRemarketing(disparo.id);
                                          else setResultadoRemarketing(null);
                                        }} className="text-blue-400 hover:text-blue-300">
                                          <FileText className="h-4 w-4" />
                                        </Button>
                                      )}
                                      {podeReenviar(disparo) && (
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => reenviarDisparo(disparo.id)}
                                          disabled={sending}
                                          title="Reenviar só os contatos que falharam"
                                          className="text-amber-400 hover:text-amber-300"
                                        >
                                          <RotateCcw className="h-4 w-4" />
                                        </Button>
                                      )}
                                      <Button size="sm" variant="ghost" onClick={() => excluirDisparo(disparo.id)} className="text-red-400 hover:text-red-300">
                                        <Trash2 className="h-4 w-4" />
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>
                                {logsDisparoId === disparo.id && (
                                  <TableRow className="border-gray-700">
                                    <TableCell colSpan={8} className="bg-gray-900/50 p-0 align-top">
                                      <div className="p-3 space-y-3">
                      {logsDisparoId && resultadoRemarketing && (
                        <div className="mt-4 mb-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-3">
                          <p className="text-emerald-300 text-sm">
                            <strong>Taxa de resposta:</strong>{' '}
                            {resultadoRemarketing.taxa === null
                              ? 'sem base ainda (ninguém enviado)'
                              : `${resultadoRemarketing.taxa}%`}
                            {' — '}{resultadoRemarketing.respostas} de {resultadoRemarketing.enviados}{' '}
                            falaram de novo depois da mensagem
                          </p>
                          <p className="text-xs text-gray-400 mt-1">
                            Regra: cliente foi o último a falar desde a criação do disparo.
                          </p>
                        </div>
                      )}
                      {logsDisparoId && (
                        <div className="mt-4">
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="text-white text-sm font-medium">📋 Logs do Disparo</h4>
                            <Button size="sm" variant="ghost" onClick={() => { setLogsDisparoId(null); setResultadoRemarketing(null); }} className="text-gray-400">
                              <X className="h-4 w-4" />
                            </Button>
                          </div>
                          <div className="bg-gray-900 rounded-lg border border-gray-700 max-h-64 overflow-y-auto p-3 font-mono text-xs">
                            {loadingLogs ? (
                              <div className="flex items-center gap-2 text-gray-400">
                                <Loader2 className="h-4 w-4 animate-spin" /> Carregando logs...
                              </div>
                            ) : disparoLogs.length === 0 ? (
                              <p className="text-gray-500">Nenhum log ainda...</p>
                            ) : (
                              disparoLogs.map((log) => (
                                <div key={log.id} className="flex gap-2 py-0.5">
                                  <span className="text-gray-500 shrink-0">
                                    {new Date(log.created_at).toLocaleTimeString('pt-BR')}
                                  </span>
                                  <span className={log.status === 'ok' ? 'text-green-400' : 'text-red-400'}>
                                    {log.status === 'ok' ? '✓' : '✗'}
                                  </span>
                                  <span className="text-gray-300">
                                    {log.contact_phone} | Passo {log.step_index} ({log.step_type})
                                  </span>
                                  {log.detail && (
                                    <span className="text-gray-500">- {log.detail}</span>
                                  )}
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                )}
                              </Fragment>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <div className="text-center py-8 text-gray-500">
                          <Send className="h-8 w-8 mx-auto mb-2 opacity-50" />
                          <p>Nenhum disparo criado para esta campanha</p>
                          <p className="text-sm mt-1">Clique em &quot;Novo Disparo&quot; para começar</p>
                        </div>
                      )}
                      {stats.totalDisparos > 0 && (
                        <div className="grid grid-cols-4 gap-4 mt-4">
                          <div className="bg-gray-700/50 rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold text-white">{stats.totalEnviados}</p>
                            <p className="text-gray-400 text-sm">Enviados</p>
                          </div>
                          <div className="bg-gray-700/50 rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold text-green-400">{stats.totalEntregues}</p>
                            <p className="text-gray-400 text-sm">Entregues</p>
                          </div>
                          <div className="bg-gray-700/50 rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold text-blue-400">{stats.totalLidos}</p>
                            <p className="text-gray-400 text-sm">Lidos</p>
                          </div>
                          <div className="bg-gray-700/50 rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold text-red-400">{stats.totalFalhas}</p>
                            <p className="text-gray-400 text-sm">Falhas</p>
                          </div>
                        </div>
                      )}
                    </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </Card>
            );
          })
        )}
      </div>
        </>
      )}

      {/* Dialog de Detalhes do Disparo */}
      <Dialog open={!!detalheDisparo} onOpenChange={(open) => { if (!open) setDetalheDisparo(null); }}>
        <DialogContent className="bg-gray-800 border-gray-700 max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-white flex items-center gap-2">
              📋 {detalheDisparo?.name}
            </DialogTitle>
          </DialogHeader>
          {detalheDisparo && (() => {
            const numbers = detalheDisparo.numbers || [];
            const instanceName = numbers.length > 0 && typeof numbers[0] === 'string' ? numbers[0] : detalheDisparo.instancia || 'N/A';
            const contacts = numbers.slice(instanceName !== detalheDisparo.instancia ? 1 : 0).filter((n: any) => typeof n === 'object');
            let fluxo = detalheDisparo.fluxo_mensagens;
            if (typeof fluxo === 'string') try { fluxo = JSON.parse(fluxo); } catch { fluxo = null; }
            return (
              <div className="space-y-4">
                {/* Info geral */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs">Origem do disparo</p>
                    {(() => {
                      const origem = numeroDeOrigem(mapaNumeros, detalheDisparo.instancia || instanceName);
                      const sessao = detalheDisparo.instancia || instanceName;
                      const numero = origem && origem !== sessao ? origem : null;
                      return numero ? (
                        <>
                          <p className="text-white font-medium">📞 {numero}</p>
                          <p className="text-gray-500 text-xs">{sessao}</p>
                        </>
                      ) : (
                        <p className="text-white font-medium">{sessao}</p>
                      );
                    })()}
                  </div>
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs">Status</p>
                    <div>{getStatusBadge(detalheDisparo.status)}</div>
                  </div>
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs">Enviados / Total</p>
                    <p className="text-white font-medium">{detalheDisparo.sent || 0} / {contacts.length || (numbers.length - (typeof numbers[0] === 'string' ? 1 : 0))}</p>
                  </div>
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs">Falhas</p>
                    <p className={`font-medium ${(detalheDisparo.failed || 0) > 0 ? 'text-red-400' : 'text-green-400'}`}>{detalheDisparo.failed || 0}</p>
                  </div>
                </div>
                {/* Timing */}
                <div className="bg-gray-700/50 rounded-lg p-3">
                  <p className="text-gray-400 text-xs mb-2">⏱️ Configuração de Timing</p>
                  <div className="flex gap-4 text-sm">
                    <span className="text-gray-300">Delay inicial: <span className="text-white">{detalheDisparo.delay_inicial || 0}s</span></span>
                    <span className="text-gray-300">Intervalo: <span className="text-white">{detalheDisparo.intervalo || 5}s</span></span>
                    {fluxo && fluxo.length > 0 && (
                      <span className="text-gray-300">Entre passos: <span className="text-white">{detalheDisparo.intervalo_passos || 2}s</span></span>
                    )}
                  </div>
                </div>
                {/* 02/11 — META de mensagens com progresso (quando houver) */}
                {typeof detalheDisparo.meta === 'number' && detalheDisparo.meta > 0 && (
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs mb-2">🎯 Meta de mensagens</p>
                    <div className="flex items-center gap-4">
                      <p className="text-white text-lg font-semibold">
                        {detalheDisparo.sent ?? 0} / {detalheDisparo.meta}
                      </p>
                      <div className="flex-1 h-2 bg-gray-600 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all"
                          style={{
                            width: `${Math.min(100, Math.round(((detalheDisparo.sent ?? 0) / detalheDisparo.meta) * 100))}%`,
                          }}
                        />
                      </div>
                      <span className="text-xs text-gray-400">
                        {Math.min(100, Math.round(((detalheDisparo.sent ?? 0) / detalheDisparo.meta) * 100))}%
                      </span>
                    </div>
                  </div>
                )}
                {/* Fluxo */}
                {fluxo && fluxo.length > 0 ? (
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs mb-2">📝 Fluxo de Mensagens ({fluxo.length} passos)</p>
                    <div className="space-y-2">
                      {fluxo.map((step: any, idx: number) => (
                        <div key={idx} className="flex items-start gap-2">
                          <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100 shrink-0' : 'bg-purple-600 text-purple-100 shrink-0'}>
                            {step.type === 'text' ? '📝' : '🖼️'} #{idx + 1}
                          </Badge>
                          {step.type === 'text' ? (
                            <p className="text-gray-300 text-sm whitespace-pre-wrap">{step.content}</p>
                          ) : (
                            <span className="text-gray-400 text-sm">[imagem]</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (detalheDisparo.message || detalheDisparo.mensagem || '').trim() ? (
                  // 02/11 (pedido do João): quando NÃO é fluxo (mensagem simples),
                  // mostrar O QUE FOI ENVIADO em vez de um botão inútil.
                  <div className="bg-gray-700/50 rounded-lg p-3">
                    <p className="text-gray-400 text-xs mb-2">💬 Mensagem enviada</p>
                    <p className="text-gray-300 text-sm whitespace-pre-wrap">
                      {(detalheDisparo.message || detalheDisparo.mensagem || '').trim()}
                    </p>
                  </div>
                ) : (
                  <div className="bg-gray-700/50 rounded-lg p-3 flex items-center justify-between">
                    <p className="text-gray-400 text-xs">📝 Fluxo de Mensagens</p>
                    <button
                      onClick={() => carregarFluxoDisparo(detalheDisparo.id)}
                      disabled={carregandoFluxo}
                      className="text-xs bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {carregandoFluxo ? '⏳ Carregando...' : '📋 Carregar fluxo'}
                    </button>
                  </div>
                )}
                {/* Contatos */}
                <div className="bg-gray-700/50 rounded-lg p-3">
                  <p className="text-gray-400 text-xs mb-2">📱 Contatos ({contacts.length || numbers.length})</p>
                  <div className="max-h-32 overflow-y-auto">
                    {contacts.length > 0 ? contacts.map((c: any, idx: number) => (
                      <div key={idx} className="flex justify-between py-0.5 text-sm">
                        <span className="text-gray-300">{c.nome || '(sem nome)'}</span>
                        <span className="text-gray-500 font-mono">{c.telefone}</span>
                      </div>
                    )) : numbers.filter((n: any) => typeof n === 'object').map((c: any, idx: number) => (
                      <div key={idx} className="flex justify-between py-0.5 text-sm">
                        <span className="text-gray-300">{c.nome || '(sem nome)'}</span>
                        <span className="text-gray-500 font-mono">{c.telefone}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {/* Erro */}
                {detalheDisparo.error_log && (
                  <div className="bg-red-900/20 rounded-lg p-3 border border-red-800">
                    <p className="text-red-400 text-xs mb-1">⚠️ Erros</p>
                    <p className="text-red-300 text-sm whitespace-pre-wrap">{typeof detalheDisparo.error_log === 'string' ? detalheDisparo.error_log : JSON.stringify(detalheDisparo.error_log)}</p>
                  </div>
                )}
                {/* Criado em */}
                <p className="text-gray-500 text-xs">Criado em: {new Date(detalheDisparo.created_at).toLocaleString('pt-BR')}</p>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* ITEM 8 — escolher leads do cadastro pro disparo em massa */}
      <Dialog open={escolherLeadsAberto} onOpenChange={setEscolherLeadsAberto}>
        <DialogContent className="bg-gray-900 border-gray-700 text-white max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-white">Escolher leads</DialogTitle>
          </DialogHeader>
          <Input
            placeholder="Buscar por nome ou telefone..."
            value={buscaLeads}
            onChange={e => setBuscaLeads(e.target.value)}
            className="bg-gray-800 border-gray-700 text-white"
          />
          <div className="max-h-72 overflow-y-auto border border-gray-700 rounded-lg p-2 space-y-1">
            {carregandoLeads ? (
              <p className="text-gray-400 text-sm text-center py-4">Carregando leads...</p>
            ) : (() => {
              const filtrados = leadsMarketing.filter(l =>
                (l.nome || '').toLowerCase().includes(buscaLeads.toLowerCase()) ||
                (l.telefone || '').includes(buscaLeads)
              );
              if (filtrados.length === 0) {
                return <p className="text-gray-500 text-sm text-center py-4">Nenhum lead encontrado. Cadastre em Marketing → Leads.</p>;
              }
              return filtrados.map(lead => (
                <label
                  key={lead.id}
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/5 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={leadsMarcados.includes(lead.id)}
                    onChange={() => alternarLeadMarcado(lead.id)}
                    className="accent-emerald-500 w-4 h-4"
                  />
                  <span className="flex-1 text-sm text-white">{lead.nome}</span>
                  <span className="text-gray-400 text-xs">{lead.telefone || 'sem telefone'}</span>
                </label>
              ));
            })()}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-gray-400 text-sm">{leadsMarcados.length} selecionado(s)</span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setEscolherLeadsAberto(false)}>
                Cancelar
              </Button>
              <Button
                onClick={confirmarEscolhaLeads}
                disabled={leadsMarcados.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700"
              >
                Adicionar à massa
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog de Criar Disparo */}
      {/* 19/10 — versao modal (secao Campanhas); a tela de Disparo usa
          a versao embutida acima (exibirSomenteCriar). Item 10 (16/10):
          fora do modal NAO fecha; fecha so com X ou ESC. */}
      <Dialog open={showDisparoDialog} onOpenChange={(open) => { if (!open) resetarDialog(); else setShowDisparoDialog(true); }}>
        <DialogContent
          className="bg-gray-800 border-gray-700 max-w-3xl max-h-[90vh] overflow-y-auto"
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          {criarDisparoCorpo}
        </DialogContent>
      </Dialog>

      {/* AJUSTE (08/12) — diálogo próprio de remarketing com escolha de
          campanha. Passo 1: escolher em qual campanha fazer o remarketing
          (ou "Sem campanha"). Passo 2: o mesmo corpo de criação, já no
          tipo remarketing e com a lista de abas escondida — o disparo
          criado fica vinculado à campanha escolhida via
          `campanhaSelecionada`, como no "Novo Disparo" de dentro do
          detalhe. O público é calculado sozinho pelo efeito de tipoEnvio. */}
      <Dialog open={showRemarketingDialog} onOpenChange={(open) => { if (!open) resetarDialog(); else setShowRemarketingDialog(true); }}>
        <DialogContent
          className="bg-gray-800 border-gray-700 max-w-3xl max-h-[90vh] overflow-y-auto"
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          {escolhendoCampanhaRemarketing ? (
            <>
              <DialogHeader>
                <DialogTitle className="text-white">Remarketing — escolher campanha</DialogTitle>
              </DialogHeader>
              <p className="text-gray-400 text-sm">
                Em qual campanha você quer retomar as conversas sem resposta há 24h?
              </p>
              <div className="space-y-2 mt-4">
                {campanhasParaRemarketing(campanhas).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => { setCampanhaSelecionada(c); setEscolhendoCampanhaRemarketing(false); }}
                    className="w-full text-left bg-gray-800/50 border border-gray-700 rounded-lg p-4 hover:bg-gray-700/30 transition-colors"
                  >
                    <span className="block text-white font-semibold">{c.nome}</span>
                    <span className="block text-gray-400 text-sm mt-1">
                      {c.descricao || 'Sem descrição'} — {getCampanhaStats(c).totalDisparos} disparos
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => { setCampanhaSelecionada(null); setEscolhendoCampanhaRemarketing(false); }}
                  className="w-full text-left bg-gray-800/50 border border-gray-700 rounded-lg p-4 hover:bg-gray-700/30 transition-colors"
                >
                  <span className="block text-white font-semibold">Sem campanha (avulso)</span>
                  <span className="block text-gray-400 text-sm mt-1">
                    O disparo fica fora de uma campanha
                  </span>
                </button>
              </div>
            </>
          ) : (
            criarDisparoCorpo
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}