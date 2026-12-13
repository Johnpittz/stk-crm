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
import { Plus, Megaphone, Trash2, ChevronDown, ChevronUp, Send, Loader2, Upload, FileSpreadsheet, X, Image, Square, FileText, RefreshCw, RotateCcw, ArrowLeft, Save, CalendarClock, Pencil, Clock, Mic, Video } from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
// Bug 03/10: imagem do fluxo sobe pro Storage e a lista só recebe telefones
import { prepararPassosDoFluxo, montarNumbers, extrairTelefones, limparBase64 } from '@/lib/marketing/disparo-fluxo';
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
  /** MICRO-POLIMENTO (10/12) — falhas que o reenvio aceitaria (ver
      `contarFalhasReenviaveis`): calculado no `loadCampanhas` a partir
      de `disparo_logs`. Ausente = ainda não calculado (disparo antigo
      ou logs indisponíveis) e o botão usa a regra antiga. */
  falhas_reenviaveis?: number;
  /** FASE 4 (09/12) — contadores de ack (migration 110): entregues = ack >= server, lidos = ack >= read */
  entregues?: number;
  lidos?: number;
  created_at: string;
  updated_at?: string;
  error_log?: string;
  /** M1 — 'remarketing' = público sem resposta 24h (auditoria fica em `regra`);
      'massa' = importado em lote; 'avulso' = direto na tela (DEFAULT do banco) */
  tipo?: 'avulso' | 'massa' | 'remarketing';
  regra?: Record<string, any>;
  fluxo_mensagens?: any;
  instancia?: string;
  intervalo?: number;
  intervalo_passos?: number;
  delay_inicial?: number;
  /** AGENDAMENTO FASE 1 (09/12) — inicio programado (so com status 'agendada') */
  agendado_para?: string;
  /** AGENDAMENTO FASE 2 (09/12) — ritmo diário (migration 111): máximo
      de contatos enviados por dia; NULL/ausente = sem ritmo (tudo de uma vez) */
  por_dia?: number | null;
  /** AGENDAMENTO FASE 3 (10/12) — janela de horário (migration 112):
      só envia entre janela_inicio e janela_fim (hora de SP); NULL =
      sem janela (qualquer horário). O Postgres devolve "HH:MM:SS". */
  janela_inicio?: string | null;
  janela_fim?: string | null;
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
 * Falha definitiva de existência — MESMA regra da rota de reenvio
 * (`app/api/bulk/campaigns/reenviar/route.ts`, 09/12): o worker grava
 * step_type='check' quando o número não existe no WhatsApp, e o detail
 * começando com "Sem WhatsApp" marca a mesma falha mesmo se o
 * step_type variar. Manter as duas em sincronia.
 */
export function ehFalhaDefinitivaLog(r: {
  step_type?: string;
  detail?: string;
}): boolean {
  if (r?.step_type === "check") return true;
  const detail = String(r?.detail || "").trim().toLowerCase();
  return detail.startsWith("sem whatsapp");
}

const digitosTelefone = (v?: string) => (v || "").replace(/\D/g, "");

/**
 * MICRO-POLIMENTO (10/12) — quantas falhas de um disparo o reenvio
 * aceitaria, a partir das linhas de `disparo_logs` dele (status 'err'
 * e 'ok'). Espelha a rota de reenvio: um telefone conta uma única vez;
 * quem também tem um 'ok' (recebeu) não conta; quem tem QUALQUER falha
 * definitiva ("sem WhatsApp") não conta — reenviar repetiria 100% de
 * falha. Só as transitórias (sessão caiu, rede...) voltam.
 */
export function contarFalhasReenviaveis(
  logs: Array<{
    contact_phone?: string;
    step_type?: string;
    detail?: string;
    status?: string;
  }>,
): number {
  const lista = logs || [];
  const recebeu = new Set(
    lista
      .filter((r) => r?.status === "ok")
      .map((r) => digitosTelefone(r.contact_phone))
      .filter(Boolean),
  );
  const semWhatsapp = new Set(
    lista
      .filter((r) => r?.status === "err" && ehFalhaDefinitivaLog(r))
      .map((r) => digitosTelefone(r.contact_phone))
      .filter(Boolean),
  );
  const vistos = new Set<string>();
  let reenviaveis = 0;
  for (const r of lista) {
    if (r?.status !== "err") continue;
    const d = digitosTelefone(r.contact_phone);
    if (!d || recebeu.has(d) || vistos.has(d)) continue;
    vistos.add(d);
    if (!semWhatsapp.has(d)) reenviaveis++;
  }
  return reenviaveis;
}

/**
 * O botão 🔄 de reenviar: só quando há quem reenviar e o disparo já
 * parou (nunca durante o envio — daria para duplicar as mensagens).
 *
 * `paused` entrou aqui em 03/12: é o status que o corte automático
 * (`LIMITE_SESSAO`) e a pausa por sessão caída passaram a usar — sem ele
 * o botão sumia exatamente para as campanhas que mais precisam dele.
 *
 * MICRO-POLIMENTO (10/12): quando `falhas_reenviaveis` foi calculado
 * (loadCampanhas, via disparo_logs), o botão some se todas as falhas
 * são "sem WhatsApp" — clicar só devolveria o aviso 409 da rota.
 * Sem a contagem, mantém a regra antiga (`failed > 0`).
 */
export function podeReenviar(disparo: {
  status?: string;
  failed?: number;
  falhas_reenviaveis?: number;
}): boolean {
  const parado = ["completed", "failed", "cancelled", "paused"].includes(
    disparo.status || ""
  );
  if (!parado || (disparo.failed || 0) <= 0) return false;
  if (typeof disparo.falhas_reenviaveis === "number") {
    return disparo.falhas_reenviaveis > 0;
  }
  return true;
}

/**
 * Texto do toast de sucesso do reenvio (09/12): quando o filtro da rota
 * excluiu números sem WhatsApp (falha definitiva), o usuário fica sabendo
 * — sem o aviso, ele acharia que todos os que falharam foram reenviados.
 */
export function mensagemReenvio(result: {
  reenviando?: number;
  excluidos_sem_whatsapp?: number;
}): string {
  const base = `Reenvio na fila: ${result.reenviando ?? 0} contato(s) com falha.`;
  const excl = result.excluidos_sem_whatsapp || 0;
  if (excl > 0) {
    return `${base} ${excl} número(s) sem WhatsApp foram excluídos (falha definitiva).`;
  }
  return base;
}

/**
 * Estatísticas do grupo somando os disparos dele. Entregues/Lidos
 * (FASE 4, 09/12) vêm dos contadores entregues/lidos de bulk_campaigns,
 * alimentados pelo webhook message.ack (migration 110) — antes eram
 * cravados em 0 porque nada gravava o ack dos disparos. Disparo sem
 * contador (antigo) conta 0.
 */
export function getCampanhaStats(campanha: Campanha): CampanhaStats {
  const disparos = campanha.disparos || [];
  return {
    totalDisparos: disparos.length,
    totalEnviados: disparos.reduce((sum, d) => sum + (d.sent || 0), 0),
    totalEntregues: disparos.reduce((sum, d) => sum + (d.entregues || 0), 0),
    totalLidos: disparos.reduce((sum, d) => sum + (d.lidos || 0), 0),
    totalFalhas: disparos.reduce((sum, d) => sum + (d.failed || 0), 0)
  };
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
  | 'agendada'
  | 'completed'
  | 'cancelled';

export function normalizarStatusDisparo(status?: string): StatusDisparo | null {
  const s = status || '';
  if (['running', 'processing'].includes(s)) return 'running';
  if (['agendada', 'agendado'].includes(s)) return 'agendada';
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
 * falhou > pausado > agendada > rascunho > concluído > cancelado. O filtro usa essa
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
  if (tem('agendada')) return 'agendada';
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

export interface PassoResumoRevisao {
  tipo: 'texto' | 'imagem' | 'audio' | 'video';
  resumo: string;
}

export interface ResumoRevisao {
  nome: string;
  tipo: 'avulso' | 'massa' | 'remarketing';
  tipoRotulo: string;
  origem: string;
  totalContatos: number;
  campanha: string;
  intervalo: number;
  intervaloPassos: number;
  delayInicial: number;
  passos: PassoResumoRevisao[];
  mensagemUnica: string | null;
  imagemUnica: string | null;
  /** FASE 3 — remarketing: de onde vem o público (regra + cortes), para a
      revisão mostrar não só quantos, mas quem são. Nulo nos outros tipos. */
  detalhePublico: string | null;
  /** AGENDAMENTO FASE 1 (09/12) — "dd/mm/aaaa hh:mm" do inicio agendado;
      nulo no envio imediato. */
  agendadoPara: string | null;
  /** AGENDAMENTO FASE 2 (09/12) — "N por dia" quando o ritmo diário
      está ativo; nulo no envio de uma vez. */
  ritmoDiario: string | null;
  /** AGENDAMENTO FASE 3 (10/12) — "HH:MM às HH:MM" quando a janela de
      horário está ativa; nulo quando vale qualquer horário. */
  janelaEnvio: string | null;
}

const ROTULOS_TIPO_ENVIO: Record<ResumoRevisao['tipo'], string> = {
  avulso: 'Avulso',
  massa: 'Em Massa',
  remarketing: 'Remarketing',
};

/**
 * FASE 3 (08/12) — o que é cada opção do Novo Disparo e quando usar.
 * Só apresentação: as três opções continuam fazendo exatamente o que
 * faziam — a explicação é o que faltava para o usuário escolher sem
 * adivinhar. Puro e testado; a UI renderiza via `ExplicacaoTipo`.
 */
export const EXPLICACAO_TIPO_ENVIO: Record<
  ResumoRevisao['tipo'],
  { titulo: string; texto: string }
> = {
  avulso: {
    titulo: 'Avulso — poucos contatos, disparo rápido',
    texto:
      'Digite os números à mão ou cole direto da planilha. Ideal para poucos contatos ou um disparo rápido, sem precisar montar planilha.',
  },
  massa: {
    titulo: 'Em Massa — listas grandes',
    texto:
      'Suba uma planilha (.xlsx, .xls ou .csv) ou escolha leads do cadastro. Ideal para listas grandes — cada contato da lista recebe a mensagem.',
  },
  remarketing: {
    titulo: 'Remarketing — retomar quem não respondeu',
    texto:
      'Use para reativar clientes que pararam de responder: retoma conversas em que nós falamos por último e o cliente não responde há 24h. Quem pediu para parar ou já recebeu remarketing nos últimos 7 dias fica de fora.',
  },
};

/** FASE 3 — o bloco de explicação que cada opção mostra no topo. */
export function ExplicacaoTipo({ tipo }: { tipo: ResumoRevisao['tipo'] }) {
  const e = EXPLICACAO_TIPO_ENVIO[tipo];
  return (
    <div className="bg-gray-700/30 rounded-lg p-3 border border-gray-600">
      <p className="text-gray-200 text-sm font-semibold">{e.titulo}</p>
      <p className="text-gray-400 text-sm mt-1">{e.texto}</p>
    </div>
  );
}

/**
 * AGENDAMENTO FASE 1 (09/12) — formata a data/hora de um agendamento
 * (string do input datetime-local ou ISO vindo do banco) como
 * "dd/mm/aaaa hh:mm" no horário local de quem está vendo. Vazio ou
 * inválido retorna null — quem chama decide se mostra a linha.
 */
export function formatarAgendadoPara(valor?: string | null): string | null {
  if (!valor) return null;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * AGENDAMENTO FASE 3 (10/12) — normaliza um horário ("HH:MM" do input
 * type=time ou "HH:MM:SS" que o Postgres devolve da coluna `time`)
 * para "HH:MM". Inválido ou vazio retorna null.
 */
export function normalizarHora(valor?: string | null): string | null {
  if (!valor) return null;
  const m = String(valor).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/**
 * AGENDAMENTO FASE 3 (10/12) — "HH:MM às HH:MM" da janela de envio;
 * sem os dois horários válidos, retorna null (sem janela).
 */
export function formatarJanelaEnvio(inicio?: string | null, fim?: string | null): string | null {
  const i = normalizarHora(inicio);
  const f = normalizarHora(fim);
  if (!i || !f) return null;
  return `${i} às ${f}`;
}

/**
 * AGENDAMENTO FASE 3 (10/12) — converte um ISO do banco para o valor
 * do input datetime-local ("aaaa-mm-ddThh:mm", hora local de quem vê):
 * é o pré-preenchimento do diálogo "Editar agendamento". Inválido ou
 * vazio retorna ''.
 */
export function paraDatetimeLocal(valor?: string | null): string {
  if (!valor) return '';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * FASE 2 (08/12) — o resumo que o modal de revisão mostra antes de
 * confirmar (estilo Meta Ads): tudo que o usuário configurou, num só
 * lugar, para conferir antes do disparo começar de fato. Puro e testado
 * — a UI só renderiza o que esta função devolve.
 */
export function montarResumoRevisao(dados: {
  nome: string;
  tipoEnvio: 'avulso' | 'massa' | 'remarketing';
  instanceName: string;
  mapaNumeros: Record<string, string>;
  telefoneAvulso: string;
  contatosImportados: Array<{ nome?: string; telefone?: string }>;
  publicoRemarketing: {
    contatos?: any[];
    total?: number;
    janela_horas?: number;
    nao_rematar_dias?: number;
    cortes?: { opt_out?: number; recencia?: number };
    limitado?: boolean;
    limite?: number;
  } | null;
  fluxoSteps: Array<{ type: 'text' | 'image' | 'audio' | 'video'; content?: string; name?: string }>;
  mensagem: string;
  disparoImage: { name?: string } | null;
  intervalo: number;
  intervaloPassos: number;
  delayInicial: number;
  campanhaNome?: string | null;
  agendadoPara?: string | null;
  porDia?: number | null;
  janelaInicio?: string | null;
  janelaFim?: string | null;
}): ResumoRevisao {
  const totalContatos =
    dados.tipoEnvio === 'avulso'
      ? extrairTelefones(dados.telefoneAvulso || '').length
      : dados.tipoEnvio === 'massa'
        ? (dados.contatosImportados || []).length
        : (dados.publicoRemarketing?.contatos || []).length;
  const origemNumero = numeroDeOrigem(dados.mapaNumeros || {}, dados.instanceName);
  const origem = !(dados.instanceName || '').trim()
    ? '—'
    : origemNumero && origemNumero !== dados.instanceName.trim()
      ? `${dados.instanceName.trim()} · ${origemNumero}`
      : dados.instanceName.trim();
  const passos: PassoResumoRevisao[] = (dados.fluxoSteps || []).map((step) => {
    if (step.type === 'text') {
      const texto = (step.content || '').trim();
      return {
        tipo: 'texto' as const,
        resumo: texto.length > 80 ? `${texto.slice(0, 80)}…` : texto,
      };
    }
    if (step.type === 'audio') {
      return { tipo: 'audio' as const, resumo: step.name || 'Áudio' };
    }
    if (step.type === 'video') {
      return { tipo: 'video' as const, resumo: step.name || 'Vídeo' };
    }
    return { tipo: 'imagem' as const, resumo: step.name || 'Imagem' };
  });
  const temFluxo = passos.length > 0;
  // FASE 3 — remarketing: a revisão mostra de onde vem o público, não só
  // quantos são (mesma regra que o formulário já explica: 24h, nós por
  // último, fora opt-out e quem recebeu nos últimos 7 dias).
  const pub = dados.publicoRemarketing;
  const detalhePublico =
    dados.tipoEnvio === 'remarketing' && pub
      ? `Conversas abertas sem resposta há ${pub.janela_horas ?? 24}h — nós falamos por último. ${totalContatos} de ${pub.total ?? totalContatos} vão receber; fora do envio: ${pub.cortes?.opt_out ?? 0} pediu(ram) para parar e ${pub.cortes?.recencia ?? 0} já recebeu(ram) nos últimos ${pub.nao_rematar_dias ?? 7} dias.`
      : null;
  return {
    nome: (dados.nome || '').trim(),
    tipo: dados.tipoEnvio,
    tipoRotulo: ROTULOS_TIPO_ENVIO[dados.tipoEnvio],
    origem,
    totalContatos,
    campanha: (dados.campanhaNome || '').trim() || 'Sem campanha (avulso)',
    intervalo: dados.intervalo || 5,
    intervaloPassos: dados.intervaloPassos || 2,
    delayInicial: dados.delayInicial || 0,
    passos,
    mensagemUnica: !temFluxo && (dados.mensagem || '').trim() ? (dados.mensagem || '').trim() : null,
    imagemUnica: !temFluxo && dados.disparoImage?.name ? dados.disparoImage.name : null,
    detalhePublico,
    agendadoPara: formatarAgendadoPara(dados.agendadoPara),
    ritmoDiario: dados.porDia && dados.porDia > 0 ? `${dados.porDia} por dia` : null,
    janelaEnvio: formatarJanelaEnvio(dados.janelaInicio, dados.janelaFim),
  };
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
 * RETOMAR RASCUNHO — mapeia a linha completa de um `bulk_campaigns` salvo
 * como rascunho para o estado do formulário de Novo Disparo, sem tocar no
 * banco. É pura (testável): a busca da linha vive em `retomarRascunho`.
 *
 * - `tipo` inválido/ausente (rascunhos antigos) vira 'avulso';
 * - `numbers` aceita objetos {nome, telefone} (montarNumbers) ou strings;
 * - fluxo: passos de texto intactos; imagem com `url` é reaproveitada (o
 *   `prepararPassosDoFluxo` não sobe de novo); imagem com base64 vira
 *   preview data-URL;
 * - sem fluxo e com `imagem_url`, a imagem única volta como preview da URL
 *   (o upload só acontece de novo se o usuário trocar a imagem).
 */
export interface FormularioRetomado {
  tipoEnvio: 'avulso' | 'massa' | 'remarketing';
  novoDisparo: {
    nome: string;
    mensagem: string;
    instanceName: string;
    phone_from: string;
    intervalo: number;
    intervalo_passos: number;
    delay_inicial: number;
    promocao_id: string;
    telefone_avulso: string;
  };
  fluxoSteps: Array<{
    id: string;
    type: 'text' | 'image' | 'audio' | 'video';
    content?: string;
    base64?: string;
    preview?: string;
    mimetype?: string;
    name?: string;
    url?: string;
  }>;
  contatosImportados: Array<{ nome: string; telefone: string }>;
  disparoImage: { base64: string; preview: string; mimetype: string; name: string } | null;
  publicoRemarketing: {
    contatos: Array<{ nome: string; telefone: string }>;
    total: number;
    janela_horas: number;
    cortes?: any;
    nao_rematar_dias: number;
  } | null;
  campanhaId: string | null;
  imagemUrl: string | null;
  /** AGENDAMENTO FASE 2 — ritmo diário do rascunho (migration 111);
      null = sem ritmo. */
  porDia: number | null;
  /** AGENDAMENTO FASE 3 — janela de horário do rascunho (migration
      112), já normalizada para "HH:MM"; null = sem janela. */
  janelaInicio: string | null;
  janelaFim: string | null;
  rascunhoId: string;
}

function nomeArquivoDeUrl(url: string): string {
  const base = String(url || '').split('?')[0].split('/').filter(Boolean).pop() || '';
  try {
    return decodeURIComponent(base) || 'Imagem';
  } catch {
    return base || 'Imagem';
  }
}

export function mapearRascunhoParaFormulario(rascunho: any): FormularioRetomado {
  const tipoBruto = rascunho?.tipo;
  const tipoEnvio: 'avulso' | 'massa' | 'remarketing' =
    tipoBruto === 'massa' || tipoBruto === 'remarketing' ? tipoBruto : 'avulso';
  const numerosBrutos: any[] = Array.isArray(rascunho?.numbers) ? rascunho.numbers : [];
  const contatos = numerosBrutos
    .map((c: any) =>
      typeof c === 'string'
        ? { nome: '', telefone: c }
        : { nome: c?.nome || '', telefone: String(c?.telefone || '') },
    )
    .filter((c) => c.telefone.trim() !== '');
  const fluxoBruto = (() => {
    const f = rascunho?.fluxo_mensagens;
    if (Array.isArray(f)) return f;
    if (typeof f === 'string') {
      try {
        const parsed = JSON.parse(f);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  })();
  const fluxoSteps = fluxoBruto
    .map((step: any, idx: number) => {
      if (!step || typeof step !== 'object') return null;
      if (step.type === 'text') {
        return { id: `retomado-${idx}`, type: 'text' as const, content: step.content || '' };
      }
      if (step.type === 'image') {
        if (step.url) {
          return {
            id: `retomado-${idx}`,
            type: 'image' as const,
            url: step.url,
            preview: step.url,
            mimetype: step.mimetype || '',
            name: step.filename || step.name || nomeArquivoDeUrl(step.url),
          };
        }
        if (step.base64) {
          const base64Limpo = limparBase64(step.base64);
          return {
            id: `retomado-${idx}`,
            type: 'image' as const,
            base64: base64Limpo,
            preview: `data:${step.mimetype || 'image/jpeg'};base64,${base64Limpo}`,
            mimetype: step.mimetype || '',
            name: step.filename || step.name || 'Imagem',
          };
        }
        return null;
      }
      if (step.type === 'audio' || step.type === 'video') {
        // 12/12 — áudio/vídeo do rascunho: com url, a prévia é a própria
        // url (o player toca do Storage); com base64, vira data URL.
        const rotulo = step.type === 'audio' ? 'Áudio' : 'Vídeo';
        if (step.url) {
          return {
            id: `retomado-${idx}`,
            type: step.type as 'audio' | 'video',
            url: step.url,
            preview: step.url,
            mimetype: step.mimetype || '',
            name: step.filename || step.name || nomeArquivoDeUrl(step.url),
          };
        }
        if (step.base64) {
          const base64Limpo = limparBase64(step.base64);
          return {
            id: `retomado-${idx}`,
            type: step.type as 'audio' | 'video',
            base64: base64Limpo,
            preview: `data:${step.mimetype || (step.type === 'audio' ? 'audio/mpeg' : 'video/mp4')};base64,${base64Limpo}`,
            mimetype: step.mimetype || '',
            name: step.filename || step.name || rotulo,
          };
        }
        return null;
      }
      return null;
    })
    .filter(Boolean) as FormularioRetomado['fluxoSteps'];
  const temFluxo = fluxoSteps.length > 0;
  const imagemUrl: string | null = rascunho?.imagem_url || null;
  return {
    tipoEnvio,
    novoDisparo: {
      nome: rascunho?.name || '',
      mensagem: rascunho?.message || rascunho?.mensagem || '',
      instanceName: rascunho?.instancia || '',
      phone_from: '',
      intervalo: Number(rascunho?.intervalo) || 5,
      intervalo_passos: Number(rascunho?.intervalo_passos) || 2,
      delay_inicial: Number(rascunho?.delay_inicial) || 0,
      promocao_id: rascunho?.promocao_id || '',
      telefone_avulso: tipoEnvio === 'avulso' ? contatos.map((c) => c.telefone).join('\n') : '',
    },
    fluxoSteps,
    contatosImportados: tipoEnvio === 'massa' ? contatos : [],
    disparoImage:
      !temFluxo && imagemUrl
        ? { base64: '', preview: imagemUrl, mimetype: '', name: nomeArquivoDeUrl(imagemUrl) }
        : null,
    publicoRemarketing:
      tipoEnvio === 'remarketing'
        ? {
            contatos,
            total: contatos.length,
            janela_horas: rascunho?.regra?.janela_horas ?? 24,
            cortes: rascunho?.regra?.cortes,
            nao_rematar_dias: rascunho?.regra?.nao_rematar_dias ?? 7,
          }
        : null,
    campanhaId: rascunho?.campanha_id ?? null,
    imagemUrl,
    porDia: Number(rascunho?.por_dia) > 0 ? Number(rascunho?.por_dia) : null,
    janelaInicio: normalizarHora(rascunho?.janela_inicio),
    janelaFim: normalizarHora(rascunho?.janela_fim),
    rascunhoId: String(rascunho?.id || ''),
  };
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
  { valor: 'agendada', rotulo: 'Agendada' },
  { valor: 'running', rotulo: 'Em andamento' },
  { valor: 'completed', rotulo: 'Concluído' },
  { valor: 'failed', rotulo: 'Falhou' },
  { valor: 'paused', rotulo: 'Pausado' },
  { valor: 'cancelled', rotulo: 'Cancelado' },
] as const;

/**
 * FILTRO COMPLETO DOS DISPAROS (13/12/2026, pedido do João) — a lista
 * misturava massa, avulso e remarketing de qualquer sessão e época, e o
 * único filtro era o status (derivado por GRUPO). A barra nova filtra
 * por TIPO, STATUS, SESSÃO, PERÍODO e BUSCA, combinados (AND) e no
 * nível do DISPARO — é ele que tem tipo, sessão e data de criação:
 * um grupo aparece quando pelo menos um disparo dele casa com tudo, e
 * o detalhe do grupo mostra só os disparos que casaram. Sem nenhum
 * filtro ativo, a lista é exatamente a de antes (inclusive os grupos
 * sem disparos). Funções puras, testáveis.
 */
export type TipoFiltroDisparo = 'massa' | 'avulso' | 'remarketing';
export type PeriodoFiltroDisparo = 'hoje' | '7d' | '30d' | 'tudo';

export interface FiltrosDisparos {
  tipo: 'todos' | TipoFiltroDisparo;
  status: 'todos' | StatusDisparo;
  /** 'todas' ou o valor cru de bulk_campaigns.instancia */
  sessao: string;
  periodo: PeriodoFiltroDisparo;
  busca: string;
}

export const FILTROS_DISPAROS_INICIAL: FiltrosDisparos = {
  tipo: 'todos',
  status: 'todos',
  sessao: 'todas',
  periodo: 'tudo',
  busca: '',
};

/**
 * Tipo REAL do disparo (bulk_campaigns.tipo): 'massa' e 'remarketing'
 * se preservam; 'avulso', ausente (linhas antigas) ou desconhecido
 * viram 'avulso' — a convenção da tela e o DEFAULT da coluna no banco.
 */
export function tipoDoDisparo(disparo: { tipo?: string | null }): TipoFiltroDisparo {
  if (disparo?.tipo === 'massa' || disparo?.tipo === 'remarketing') return disparo.tipo;
  return 'avulso';
}

export function filtrosDisparosAtivos(f: FiltrosDisparos): boolean {
  return (
    f.tipo !== 'todos' ||
    f.status !== 'todos' ||
    f.sessao !== 'todas' ||
    f.periodo !== 'tudo' ||
    f.busca.trim() !== ''
  );
}

/** Texto comparável da busca: minúsculas e sem acentos ("Promoção" ~ "promocao"). */
export function textoBuscaDisparo(s?: string | null): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Dia civil (AAAA-MM-DD) em America/Sao_Paulo — o "hoje" do operador. */
export function diaEmSaoPaulo(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * O disparo entra no período? 'hoje' = mesmo dia civil de SP; '7d'/'30d'
 * = janela corrida para trás a partir de agora; 'tudo' = sempre.
 */
export function disparoNoPeriodo(
  criadoEm: string | null | undefined,
  periodo: PeriodoFiltroDisparo,
  agora: Date,
): boolean {
  if (periodo === 'tudo') return true;
  const t = new Date(criadoEm || '').getTime();
  if (Number.isNaN(t)) return false;
  if (periodo === 'hoje') return diaEmSaoPaulo(new Date(t)) === diaEmSaoPaulo(agora);
  const dias = periodo === '7d' ? 7 : 30;
  return t >= agora.getTime() - dias * 24 * 60 * 60 * 1000;
}

/** Um disparo casa com TODOS os filtros ativos (AND)? */
export function disparoCorrespondeFiltros(
  disparo: Disparo,
  nomeGrupo: string,
  f: FiltrosDisparos,
  agora: Date,
): boolean {
  if (f.tipo !== 'todos' && tipoDoDisparo(disparo) !== f.tipo) return false;
  if (f.status !== 'todos' && normalizarStatusDisparo(disparo.status) !== f.status) return false;
  if (f.sessao !== 'todas' && (disparo.instancia || '') !== f.sessao) return false;
  if (!disparoNoPeriodo(disparo.created_at, f.periodo, agora)) return false;
  const busca = textoBuscaDisparo(f.busca.trim());
  if (busca) {
    const noNome = textoBuscaDisparo(disparo.name).includes(busca);
    const noGrupo = textoBuscaDisparo(nomeGrupo).includes(busca);
    if (!noNome && !noGrupo) return false;
  }
  return true;
}

/**
 * Aplica os filtros sobre a lista já carregada: devolve os grupos com
 * os disparos filtrados (grupo sem nenhum disparo casando some) e os
 * totais para o contador ("N disparos"). Sem filtro ativo, devolve a
 * lista intacta.
 */
export function filtrarDisparos(
  campanhas: Campanha[],
  f: FiltrosDisparos,
  agora: Date = new Date(),
): { grupos: Campanha[]; totalDisparos: number; totalGeral: number } {
  const lista = campanhas || [];
  const totalGeral = lista.reduce((s, c) => s + (c.disparos?.length || 0), 0);
  if (!filtrosDisparosAtivos(f)) {
    return { grupos: lista, totalDisparos: totalGeral, totalGeral };
  }
  const grupos: Campanha[] = [];
  let totalDisparos = 0;
  for (const c of lista) {
    const dentro = (c.disparos || []).filter((d) =>
      disparoCorrespondeFiltros(d, c.nome || '', f, agora),
    );
    if (dentro.length > 0) {
      grupos.push({ ...c, disparos: dentro });
      totalDisparos += dentro.length;
    }
  }
  return { grupos, totalDisparos, totalGeral };
}

/**
 * Sessões presentes nos disparos carregados (opções do filtro de
 * sessão): as quatro conhecidas primeiro, na ordem do painel, e o
 * restante em ordem alfabética.
 */
export function sessoesDosDisparos(campanhas: Campanha[]): string[] {
  const conhecidas = ['STK-1', 'STK-2', 'STK-3', 'STK-ADM'];
  const achadas = new Set<string>();
  for (const c of campanhas || []) {
    for (const d of c.disparos || []) {
      const s = (d.instancia || '').trim();
      if (s) achadas.add(s);
    }
  }
  return [
    ...conhecidas.filter((s) => achadas.has(s)),
    ...Array.from(achadas)
      .filter((s) => !conhecidas.includes(s))
      .sort(),
  ];
}

/**
 * Aviso do novo disparo: dizer QUAL campo obrigatório falta.
 *
 * Antes era "Preencha todos os campos obrigatórios" — quem preenche o
 * nome primeiro não percebia que pulou o WhatsApp, que agora é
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
  rascunhoParaRetomarId,
  aoRetomarConsumido,
}: {
  /** 'massa'/'remarketing' = renderiza SÓ o Criar Disparo já na aba (tela de Disparo) */
  exibirSomenteCriar?: 'massa' | 'remarketing' | null;
  /** botão Fechar do modo em tela (volta pro disparo avulso) */
  aoFechar?: () => void;
  /** RETOMAR RASCUNHO — id do rascunho salvo a reabrir no diálogo de
      Novo Disparo, já preenchido (vem do Painel de Envios, via page.tsx) */
  rascunhoParaRetomarId?: string | null;
  /** chamado quando o pedido de retomar foi consumido (achado ou não) */
  aoRetomarConsumido?: () => void;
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
  // FILTRO COMPLETO (13/12) — tipo/status/sessão/período/busca num
  // estado só (ver FiltrosDisparos/filtrarDisparos). Substitui o antigo
  // filtro só por status derivado do grupo.
  const [filtros, setFiltros] = useState<FiltrosDisparos>(FILTROS_DISPAROS_INICIAL);
  // AJUSTE (08/12) — fluxo próprio de remarketing com escolha de campanha:
  // o diálogo de remarketing (showRemarketingDialog) não usa as abas do
  // Novo Disparo; `somenteRemarketing` esconde a lista de abas do corpo e
  // `escolhendoCampanhaRemarketing` mostra o seletor de campanha antes do
  // formulário (a campanha escolhida vai para `campanhaSelecionada`, que o
  // `criarDisparo()` já usa para vincular o disparo).
  const [showRemarketingDialog, setShowRemarketingDialog] = useState(false);
  const [somenteRemarketing, setSomenteRemarketing] = useState(false);
  const [escolhendoCampanhaRemarketing, setEscolhendoCampanhaRemarketing] = useState(false);
  // FASE 2 (08/12) — envio em um clique com revisão: `mostrarRevisao`
  // troca o formulário pelo resumo (estilo Meta Ads) dentro do mesmo
  // diálogo — "Voltar e revisar" só esconde o resumo, sem resetar nada.
  const [mostrarRevisao, setMostrarRevisao] = useState(false);
  // AGENDAMENTO FASE 1 (09/12) — "Quando enviar" dos campos comuns:
  // 'agora' é o comportamento de sempre; 'agendar' guarda a string do
  // input datetime-local (hora local do navegador) — a conversão para
  // UTC acontece só na gravação (criarDisparo).
  const [quandoEnviar, setQuandoEnviar] = useState<'agora' | 'agendar'>('agora');
  const [agendadoPara, setAgendadoPara] = useState('');
  // AGENDAMENTO FASE 2 (09/12) — "Ritmo de envio" dos campos comuns:
  // 'tudo' é o comportamento de sempre; 'aos_poucos' pede quantos
  // contatos por dia e grava `por_dia` — o worker pausa ao bater a
  // cota do dia e retoma no dia seguinte, até esgotar a lista.
  const [ritmoEnvio, setRitmoEnvio] = useState<'tudo' | 'aos_poucos'>('tudo');
  const [porDia, setPorDia] = useState('');
  // AGENDAMENTO FASE 3 (10/12) — "Janela de horário" dos campos
  // comuns: desligada é o comportamento de sempre; ligada, pede
  // início/fim e grava `janela_inicio`/`janela_fim` — o worker só
  // envia dentro da janela e aguarda fora dela, sem mudar o status.
  const [janelaAtiva, setJanelaAtiva] = useState(false);
  const [janelaInicio, setJanelaInicio] = useState('08:00');
  const [janelaFim, setJanelaFim] = useState('18:00');
  // AGENDAMENTO FASE 3 (10/12) — diálogo "Editar agendamento" (só
  // disparos 'agendada'): guarda o disparo em edição e os campos do
  // diálogo. O salvamento é um update direto em bulk_campaigns, o
  // mesmo caminho de pararDisparo — o worker promove pela coluna.
  const [editarAgendamentoDisparo, setEditarAgendamentoDisparo] = useState<any>(null);
  const [editarAgendadoPara, setEditarAgendadoPara] = useState('');
  const [editarPorDia, setEditarPorDia] = useState('');
  const [salvandoAgendamento, setSalvandoAgendamento] = useState(false);
  // RETOMAR RASCUNHO — id da linha sendo editada (null = criando do zero)
  // e a imagem única que ela já tinha (para não re-subir sem trocar).
  const [rascunhoEmEdicaoId, setRascunhoEmEdicaoId] = useState<string | null>(null);
  const [rascunhoImagemUrl, setRascunhoImagemUrl] = useState<string | null>(null);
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
  // MICRO-POLIMENTO (10/12) — o cliente Supabase era criado a cada
  // render (`createClient()` devolve um cliente novo): `loadCampanhas`
  // e `loadPromocoes` mudavam de identidade a cada render e os
  // useEffect que dependem deles disparavam `loadCampanhas()` sem parar
  // (loop de refetch). Memoizado, o cliente é um só por montagem e o
  // carregamento inicial roda uma vez; o auto-refresh de 5s continua
  // só enquanto houver disparo rodando.
  const supabase = useMemo(() => createClient(), []);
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
        .select('id, name, status, sent, failed, numbers, instancia, intervalo, intervalo_passos, delay_inicial, agendado_para, por_dia, janela_inicio, janela_fim, imagem_url, error_log, created_at, message, mensagem, meta')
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
  });
  
  // Fluxo de mensagens: array de passos { type: 'text'|'image'|'audio'|'video', content?: string, base64?: string, preview?: string, mimetype?: string, url?: string }
  const [fluxoSteps, setFluxoSteps] = useState<Array<{
    id: string;
    type: 'text' | 'image' | 'audio' | 'video';
    content?: string;
    base64?: string;
    preview?: string;
    mimetype?: string;
    name?: string;
    url?: string;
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

  // Handler para seleção de ÁUDIO/VÍDEO no fluxo (12/12): arquivo JÁ
  // GRAVADO anexado uma vez (igual à imagem). Teto de 16 MB — acima
  // disso o WhatsApp degrada/recusa; a rota /api/upload-media impõe o
  // mesmo teto no servidor.
  const handleFluxoMidiaSelect = (
    e: React.ChangeEvent<HTMLInputElement>,
    stepId: string,
    tipo: 'audio' | 'video',
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith(tipo === 'audio' ? 'audio/' : 'video/')) {
      toast.error(
        tipo === 'audio'
          ? 'Selecione um arquivo de áudio (MP3, OGG, M4A)'
          : 'Selecione um arquivo de vídeo (MP4, MOV)',
      );
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      toast.error('Arquivo muito grande. Máximo: 16MB');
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
  const adicionarPasso = (tipo: 'text' | 'image' | 'audio' | 'video') => {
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
            .select('id, name, status, sent, failed, campanha_id, instancia, created_at, error_log, numbers, agendado_para, por_dia, janela_inicio, janela_fim, entregues, lidos, tipo')
            .eq('campanha_id', campanha.id)
            .order('created_at', { ascending: false });
          return { ...campanha, disparos: disparos || [] };
        })
      );
      // 21/10 - DISPAROS AVULSOS (sem campanha): feitos direto na tela de
      // Disparo. Sem este agrupador, existiam no banco e sumiam daqui.
      const { data: avulsos } = await supabase
        .from('bulk_campaigns')
        .select('id, name, status, sent, failed, campanha_id, instancia, created_at, error_log, numbers, message, agendado_para, por_dia, janela_inicio, janela_fim, entregues, lidos, tipo')
        .is('campanha_id', null)
        .order('created_at', { ascending: false });
      // FASE 1 (08/12) — a "Disparos Diretos" some da lista (ver
      // organizarCampanhas): ela é técnica, não campanha de negócio.
      const organizadas = organizarCampanhas(campanhasComDisparos, avulsos || []);
      // MICRO-POLIMENTO (10/12) — esconder o Reenviar quando 100% das
      // falhas são "sem WhatsApp": uma única consulta aos logs dos
      // disparos parados com falhas, com a mesma regra da rota de
      // reenvio (ver `contarFalhasReenviaveis`). Se a consulta falhar,
      // o campo fica ausente e o botão mantém a regra antiga — a lista
      // de campanhas nunca depende disso.
      try {
        const candidatos = organizadas.flatMap((c: any) => c.disparos || [])
          .filter((d: any) =>
            ["completed", "failed", "cancelled", "paused"].includes(d.status || "") &&
            (d.failed || 0) > 0
          );
        if (candidatos.length > 0) {
          const { data: logs } = await supabase
            .from('disparo_logs')
            .select('campaign_id, contact_phone, step_type, detail, status')
            .in('campaign_id', candidatos.map((d: any) => d.id));
          if (logs) {
            const porDisparo = new Map<string, any[]>();
            for (const r of logs as any[]) {
              const lista = porDisparo.get(r.campaign_id) || [];
              lista.push(r);
              porDisparo.set(r.campaign_id, lista);
            }
            for (const d of candidatos) {
              d.falhas_reenviaveis = contarFalhasReenviaveis(porDisparo.get(d.id) || []);
            }
          }
        }
      } catch (e) {
        console.error('Erro ao calcular falhas reenviáveis:', e);
      }
      setCampanhas(organizadas);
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


  // FASE 1 (08/12) — derivados da organização: lista de nova tentativa.
  const novaTentativa = useMemo(() => listarNovaTentativa(campanhas), [campanhas]);
  // FILTRO COMPLETO (13/12) — a lista exibida sai de `filtrarDisparos`:
  // grupos com os disparos já filtrados + o total para o contador
  // ("N disparos"). Sem filtro ativo, é a lista carregada, intacta.
  const resultadoFiltro = useMemo(
    () => filtrarDisparos(campanhas, filtros),
    [campanhas, filtros],
  );
  const campanhasFiltradas = resultadoFiltro.grupos;
  const sessoesFiltro = useMemo(() => sessoesDosDisparos(campanhas), [campanhas]);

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

  // FASE 2 (08/12) — a validação do formulário saiu do `criarDisparo`
  // para o passo de revisão: o botão do rodapé valida e abre o resumo
  // (abrirRevisao); só o confirmar cria de fato. Sem isso, a revisão
  // criaria a campanha "Disparos Diretos" antes do usuário confirmar.
  const validarFormularioDisparo = (): boolean => {
    // 04/12 — aviso aponta o campo que falta (antes: genérico, e o
    // WhatsApp — primeiro do formulário — passava despercebido).
    const falta = campoObrigatorioFaltando(novoDisparo);
    if (falta) {
      toast.error(falta);
      return false;
    }

    // Verificar se tem fluxo OU mensagem antiga
    const temFluxo = fluxoSteps.length > 0;
    const temMensagem = novoDisparo.mensagem.trim().length > 0;

    if (!temFluxo && !temMensagem) {
      toast.error("Adicione um fluxo de mensagens ou escreva uma mensagem");
      return false;
    }

    // Validação por tipo de envio
    if (tipoEnvio === 'avulso') {
      // Vírgula, ponto-e-vírgula, tab, quebra de linha ou espaço entre números
      // completos — o jeito que sai de uma planilha colada (ver extrairTelefones).
      const numeros = extrairTelefones(novoDisparo.telefone_avulso);
      if (numeros.length === 0) {
        toast.error("Digite pelo menos um número de telefone válido");
        return false;
      }
    }

    if (tipoEnvio === 'massa' && contatosImportados.length === 0) {
      toast.error("Faça upload de uma planilha com contatos");
      return false;
    }

    if (tipoEnvio === 'remarketing') {
      if (!publicoRemarketing) {
        toast.error("Calcule o público de remarketing antes de criar");
        return false;
      }
      if (publicoRemarketing.contatos.length === 0) {
        toast.error("Ninguém está nessa condição agora (24h sem responder)");
        return false;
      }
    }

    // AGENDAMENTO FASE 1 — agendar exige data/hora escolhida e no
    // futuro (o input devolve hora local; new Date(...) lê como local).
    if (quandoEnviar === 'agendar') {
      if (!agendadoPara) {
        toast.error("Escolha a data e a hora do agendamento");
        return false;
      }
      if (new Date(agendadoPara).getTime() <= Date.now()) {
        toast.error("A data do agendamento precisa ser no futuro");
        return false;
      }
    }

    // AGENDAMENTO FASE 2 — ritmo "aos poucos" exige a cota diária:
    // número inteiro de contatos por dia, no mínimo 1.
    if (ritmoEnvio === 'aos_poucos') {
      const n = Number(porDia);
      if (!porDia.trim() || !Number.isInteger(n) || n < 1) {
        toast.error("Informe quantos contatos por dia (número inteiro, no mínimo 1)");
        return false;
      }
    }

    // AGENDAMENTO FASE 3 — janela ligada exige início e fim, com o
    // fim DEPOIS do início: janela que vira a meia-noite (ex.: 22:00
    // às 06:00) não é suportada nesta versão. Os inputs type=time
    // devolvem "HH:MM" — a comparação de string é a cronológica.
    if (janelaAtiva) {
      if (!janelaInicio || !janelaFim) {
        toast.error("Informe o início e o fim da janela de horário");
        return false;
      }
      if (janelaFim <= janelaInicio) {
        toast.error("O fim da janela precisa ser depois do início (janela que vira a meia-noite ainda não é suportada)");
        return false;
      }
    }

    // Validar passos do fluxo
    if (temFluxo) {
      for (const step of fluxoSteps) {
        if (step.type === 'text' && (!step.content || step.content.trim() === '')) {
          toast.error("Todos os passos de texto devem ter conteúdo");
          return false;
        }
        if (step.type === 'image' && !step.base64 && !step.url) {
          toast.error("Todos os passos de imagem devem ter uma imagem selecionada");
          return false;
        }
        if (step.type === 'audio' && !step.base64 && !step.url) {
          toast.error("Todos os passos de áudio devem ter um arquivo selecionado");
          return false;
        }
        if (step.type === 'video' && !step.base64 && !step.url) {
          toast.error("Todos os passos de vídeo devem ter um arquivo selecionado");
          return false;
        }
      }
    }

    return true;
  };

  // FASE 2 (08/12) — o botão do rodapé do formulário ("Revisar e
  // disparar"): valida e abre o resumo, sem criar nada ainda.
  const abrirRevisao = () => {
    if (validarFormularioDisparo()) setMostrarRevisao(true);
  };

  const criarDisparo = async (modo: 'enviar' | 'rascunho' | 'agendar') => {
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
    if (!campanhaAtiva) {
      toast.error("Não foi possível preparar a campanha do disparo. Tente de novo.");
      return;
    }

    // A validação já aconteceu no passo de revisão (abrirRevisao) — aqui
    // só falta o temFluxo, que o resto do fluxo usa.
    const temFluxo = fluxoSteps.length > 0;

    setSending(true);
    try {
      // Montar fluxo_mensagens — imagem SOBE pro Storage (a WAHA exige base64
      // puro/URL; gravar o blob com prefixo `data:` era o bug da imagem 422 KB)
      let fluxo_mensagens = null;
      if (temFluxo) {
        fluxo_mensagens = await prepararPassosDoFluxo(
          fluxoSteps.map(step => {
            if (step.type === 'text') {
              return { type: 'text' as const, content: step.content };
            }
            if (step.type === 'image') {
              return { type: 'image' as const, base64: step.base64, mimetype: step.mimetype, url: step.url };
            }
            // Áudio/vídeo (12/12): o filename viaja junto — é o nome que
            // o WhatsApp mostra e o que o robô usa no envio.
            return {
              type: step.type as 'audio' | 'video',
              base64: step.base64,
              mimetype: step.mimetype,
              url: step.url,
              filename: step.name,
            };
          }),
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
        ? extrairTelefones(novoDisparo.telefone_avulso)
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

      // Upload da imagem antiga (compatibilidade) — só sobe quando há
      // base64 novo; a imagem única de um rascunho retomado já está no
      // Storage e é reaproveitada sem upload (ver rascunhoImagemUrl).
      let imagem_url: string | null = null;
      if (disparoImage && disparoImage.base64) {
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
      } else if (rascunhoEmEdicaoId && disparoImage) {
        // RETOMAR RASCUNHO — imagem única que já estava no Storage: mantém
        // a URL sem subir de novo (se o usuário tirou a imagem, disparoImage
        // é null e a URL é limpa no update).
        imagem_url = rascunhoImagemUrl;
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

      // AGENDAMENTO FASE 1 (09/12) — no modo 'agendar', o disparo nasce
      // 'agendada' com `agendado_para` em UTC (o input é hora local do
      // navegador) e NÃO é promovido a 'running': quem promove é o
      // worker, no ciclo do agendador, quando o horário chega. Nos
      // outros modos os campos nem entram no body — sem a migration 109
      // aplicada, o envio imediato segue idêntico ao de hoje.
      if (modo === 'agendar') {
        body.status = 'agendada';
        body.agendado_para = new Date(agendadoPara).toISOString();
      }

      // AGENDAMENTO FASE 2 (09/12) — ritmo diário: só no modo "aos
      // poucos" o body ganha `por_dia`. Nos outros modos o campo nem
      // entra — sem a migration 111 aplicada, criar disparo segue
      // idêntico ao de hoje (mesmo cuidado da Fase 1). Vale combinado
      // com 'enviar', com 'agendar' e com 'rascunho': o ritmo é do
      // disparo, não do momento do envio.
      if (ritmoEnvio === 'aos_poucos') {
        body.por_dia = parseInt(porDia, 10);
      }

      // AGENDAMENTO FASE 3 (10/12) — janela de horário: só com a
      // janela ligada o body ganha `janela_inicio`/`janela_fim`
      // (mesmo cuidado das Fases 1/2: sem a migration 112, criar
      // disparo sem janela segue idêntico ao de hoje). Combina com
      // 'enviar', com 'agendar', com 'rascunho' e com o ritmo.
      if (janelaAtiva) {
        body.janela_inicio = janelaInicio;
        body.janela_fim = janelaFim;
      }

      // FASE 2 (08/12) — o disparo nasce 'rascunho' e o modo 'enviar'
      // promove para 'running' na sequência (enviarDisparo), reaproveitando
      // a rota /api/bulk/send. Se a promoção falhar, o rascunho recém-
      // criado é descartado para não deixar duplicata órfã — e o
      // formulário fica intacto para tentar de novo.
      // RETOMAR RASCUNHO — editando um rascunho salvo: atualiza a linha
      // dele em vez de inserir outra (sem duplicata). Os contadores não
      // são tocados no update (um rascunho nunca enviou nada). Se a linha
      // sumiu no meio do caminho (excluída em outra aba), cria de novo.
      let disparoId: string | null = rascunhoEmEdicaoId;
      if (disparoId) {
        const bodyAtualizar: any = { ...body };
        delete bodyAtualizar.sent;
        delete bodyAtualizar.failed;
        // AGENDAMENTO FASE 2 — no update de um rascunho retomado o
        // ritmo é regravado sempre (valor ou null): sem isso, desligar
        // o "aos poucos" num rascunho que nasceu com ritmo não
        // limparia a coluna. (No insert o campo só entra no modo
        // ritmo — ver a montagem do body.)
        bodyAtualizar.por_dia = ritmoEnvio === 'aos_poucos' ? parseInt(porDia, 10) : null;
        // AGENDAMENTO FASE 3 — idem para a janela: no update do
        // rascunho retomado ela é regravada sempre (valores ou null),
        // para desligar a janela no formulário limpar as colunas.
        bodyAtualizar.janela_inicio = janelaAtiva ? janelaInicio : null;
        bodyAtualizar.janela_fim = janelaAtiva ? janelaFim : null;
        const { data: atualizado, error: erroUpdate } = await supabase
          .from('bulk_campaigns')
          .update(bodyAtualizar)
          .eq('id', disparoId)
          .select('id')
          .single();
        if (erroUpdate && (erroUpdate as any).code !== 'PGRST116') throw erroUpdate;
        if (!atualizado?.id) disparoId = null;
      }
      if (!disparoId) {
        const { data: criado, error } = await supabase
          .from('bulk_campaigns')
          .insert([body])
          .select('id')
          .single();
        if (error) throw error;
        if (!criado?.id) throw new Error('insert sem id');
        disparoId = criado.id;
      }
      if (!disparoId) throw new Error('não foi possível preparar o disparo');

      if (modo === 'enviar') {
        const ok = await enviarDisparo(disparoId, true);
        if (!ok) {
          // Só descarta a linha quando ela nasceu agora: um rascunho
          // retomado já existia antes e continua salvo para tentar de novo.
          if (!rascunhoEmEdicaoId) {
            await supabase.from('bulk_campaigns').delete().eq('id', disparoId);
          }
          toast.error('Não foi possível iniciar o disparo. Confira os dados e tente de novo.');
          return;
        }
        toast.success(
          tipoEnvio === 'remarketing'
            ? `Remarketing iniciado! ${contatosFinais.length} conversa(s) — acompanhe em Visão Geral.`
            : `Disparo iniciado! ${contatosFinais.length} mensagem(ns) — acompanhe em Visão Geral.`,
        );
      } else if (modo === 'agendar') {
        toast.success(
          `Disparo agendado para ${formatarAgendadoPara(agendadoPara)} — o envio começa sozinho nesse horário.`,
        );
      } else {
        toast.success(
          rascunhoEmEdicaoId
            ? 'Rascunho atualizado! Ele continua no Painel de Envios (aba Visão Geral).'
            : 'Rascunho salvo! Ele está no Painel de Envios (aba Visão Geral).',
        );
      }

      setMostrarRevisao(false);
      resetarDialog();
      loadCampanhas();
    } catch (error) {
      console.error('Erro ao criar disparo:', error);
      toast.error("Não foi possível criar o disparo.");
    } finally {
      setSending(false);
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
    setMostrarRevisao(false);
    setQuandoEnviar('agora');
    setAgendadoPara('');
    setRitmoEnvio('tudo');
    setPorDia('');
    setJanelaAtiva(false);
    setJanelaInicio('08:00');
    setJanelaFim('18:00');
    setSomenteRemarketing(false);
    setEscolhendoCampanhaRemarketing(false);
    setNovoDisparo({ nome: '', mensagem: '', instanceName: '', phone_from: '', intervalo: 5, intervalo_passos: 2, delay_inicial: 0, promocao_id: '', telefone_avulso: '' });
    setDisparoImage(null);
    setFluxoSteps([]);
    setContatosImportados([]);
    setFileName('');
    setTipoEnvio('avulso');
    setPublicoRemarketing(null);
    setCarregandoPublico(false);
    setRascunhoEmEdicaoId(null);
    setRascunhoImagemUrl(null);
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

  // RETOMAR RASCUNHO — busca a linha completa do rascunho (o GET de lista
  // não traz `fluxo_mensagens`) e reabre o diálogo de Novo Disparo já
  // preenchido. A campanha vinculada vem numa busca pontual, para não
  // depender do `loadCampanhas` ter terminado.
  const retomarRascunho = async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('bulk_campaigns')
        .select('id, name, message, mensagem, numbers, tipo, regra, promocao_id, campanha_id, instancia, intervalo, intervalo_passos, delay_inicial, por_dia, janela_inicio, janela_fim, imagem_url, fluxo_mensagens, status')
        .eq('id', id)
        .single();
      if (error || !data) {
        toast.error('Não encontrei esse rascunho. Ele pode ter sido excluído.');
        return;
      }
      if (data.status !== 'rascunho' && data.status !== 'pending') {
        toast.error('Esse disparo já não é mais um rascunho.');
        return;
      }
      const form = mapearRascunhoParaFormulario(data);
      let campanha: Campanha | null = null;
      if (form.campanhaId) {
        const { data: c } = await supabase
          .from('campanhas')
          .select('*')
          .eq('id', form.campanhaId)
          .single();
        campanha = (c as Campanha) ?? null;
      }
      // O diálogo pode ter estado sujo de uma abertura anterior — limpa
      // tudo antes de preencher (o reset fecha os diálogos; reabrimos no fim).
      resetarDialog();
      setTipoEnvio(form.tipoEnvio);
      setNovoDisparo(form.novoDisparo);
      setFluxoSteps(form.fluxoSteps);
      setContatosImportados(form.contatosImportados);
      setDisparoImage(form.disparoImage);
      setPublicoRemarketing(form.publicoRemarketing);
      setCampanhaSelecionada(campanha);
      setRascunhoEmEdicaoId(form.rascunhoId);
      setRascunhoImagemUrl(form.imagemUrl);
      // AGENDAMENTO FASE 2 — o ritmo do rascunho volta para o
      // formulário: sem isso, retomar e reenviar perderia (ou
      // manteria sem mostrar) o `por_dia` gravado.
      setRitmoEnvio(form.porDia ? 'aos_poucos' : 'tudo');
      setPorDia(form.porDia ? String(form.porDia) : '');
      // AGENDAMENTO FASE 3 — a janela do rascunho também volta para
      // o formulário (mesmo cuidado da Fase 2 com o `por_dia`).
      setJanelaAtiva(!!(form.janelaInicio && form.janelaFim));
      setJanelaInicio(form.janelaInicio || '08:00');
      setJanelaFim(form.janelaFim || '18:00');
      setShowDisparoDialog(true);
    } catch (err) {
      console.error('Erro ao retomar rascunho:', err);
      toast.error('Não consegui abrir esse rascunho. Tente de novo.');
    }
  };

  // RETOMAR RASCUNHO — pedido vindo do Painel de Envios (via page.tsx):
  // quando o id chega, abre o rascunho e consome o pedido.
  useEffect(() => {
    if (!rascunhoParaRetomarId) return;
    let vivo = true;
    (async () => {
      await retomarRascunho(rascunhoParaRetomarId);
      if (vivo) aoRetomarConsumido?.();
    })();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rascunhoParaRetomarId]);


  // FASE 2 (08/12) — a UI não expõe mais o envio de rascunhos: o único
  // chamador é o fluxo de criação (criarDisparo, modo 'enviar'). O
  // `silencioso` deixa o fluxo de criação controlar o toast — e o
  // retorno booleano diz se deu para iniciar de fato.
  const enviarDisparo = async (disparoId: string, silencioso = false): Promise<boolean> => {
    if (!silencioso) setSending(true);
    try {
      const response = await fetch('/api/bulk/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId: disparoId })
      });
      const result = await response.json();
      if (result.success) {
        if (!silencioso) toast.success(result.message || "Mensagens sendo enviadas.");
        loadCampanhas();
        return true;
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      console.error('Erro ao enviar disparo:', error);
      if (!silencioso) toast.error("Não foi possível enviar o disparo.");
      return false;
    } finally {
      if (!silencioso) setSending(false);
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

  // AGENDAMENTO FASE 3 (10/12) — EDITAR AGENDAMENTO: o disparo ainda
  // está 'agendada' (não disparou), então mudar a data/hora é só um
  // update na linha — o MESMO caminho das outras ações da tela
  // (pararDisparo faz update direto em bulk_campaigns, sem rota nova).
  // O worker não muda: ele lê `agendado_para` a cada ciclo do
  // agendador e promove na nova hora. Se o disparo tem ritmo
  // (`por_dia`), a cota diária é editável junto no mesmo diálogo.
  const abrirEditarAgendamento = (disparo: any) => {
    setEditarAgendamentoDisparo(disparo);
    setEditarAgendadoPara(paraDatetimeLocal(disparo.agendado_para));
    setEditarPorDia(disparo.por_dia ? String(disparo.por_dia) : '');
  };

  const salvarAgendamento = async () => {
    if (!editarAgendamentoDisparo) return;
    // Mesma validação da criação (Fase 1): data escolhida e no futuro.
    if (!editarAgendadoPara) {
      toast.error("Escolha a data e a hora do agendamento");
      return;
    }
    if (new Date(editarAgendadoPara).getTime() <= Date.now()) {
      toast.error("A data do agendamento precisa ser no futuro");
      return;
    }
    const updates: any = {
      agendado_para: new Date(editarAgendadoPara).toISOString(),
    };
    // O ritmo só entra no update quando o disparo já nasceu com ele
    // (sem `por_dia` o campo nem aparece no diálogo).
    if (editarAgendamentoDisparo.por_dia) {
      const n = Number(editarPorDia);
      if (!editarPorDia.trim() || !Number.isInteger(n) || n < 1) {
        toast.error("Informe quantos contatos por dia (número inteiro, no mínimo 1)");
        return;
      }
      updates.por_dia = n;
    }
    setSalvandoAgendamento(true);
    try {
      const { error } = await supabase
        .from('bulk_campaigns')
        .update(updates)
        .eq('id', editarAgendamentoDisparo.id);
      if (error) throw error;
      toast.success(`Agendamento atualizado para ${formatarAgendadoPara(editarAgendadoPara)}`);
      // Se o detalhe deste disparo está aberto atrás do diálogo,
      // reflete a edição nele também (a lista recarrega logo abaixo).
      setDetalheDisparo((prev: any) =>
        prev && prev.id === editarAgendamentoDisparo.id ? { ...prev, ...updates } : prev,
      );
      setEditarAgendamentoDisparo(null);
      loadCampanhas();
    } catch (error) {
      console.error('Erro ao editar agendamento:', error);
      toast.error('Não foi possível atualizar o agendamento.');
    } finally {
      setSalvandoAgendamento(false);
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
      toast.success(mensagemReenvio(result));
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
      agendada: 'bg-blue-600 text-blue-100',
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
      rascunho: 'Rascunho', agendado: 'Agendado', agendada: 'Agendada',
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

          {/* FASE 2 (08/12) — revisão antes de confirmar (estilo Meta Ads):
              o resumo substitui o formulário dentro do mesmo diálogo. O
              "Voltar e revisar" só esconde o resumo — os dados continuam no
              formulário, intactos. */}
          {mostrarRevisao ? (
            <div className="space-y-4 mt-4">
              <div className="bg-gray-700/50 rounded-lg p-4">
                <h3 className="text-white font-semibold">Revise antes de enviar</h3>
                <p className="text-gray-400 text-sm mt-1">
                  {quandoEnviar === 'agendar'
                    ? 'Confira os dados — ao confirmar, o disparo fica agendado e começa sozinho na data escolhida. Dá para voltar e ajustar sem perder nada.'
                    : 'Confira os dados — o disparo começa assim que você confirmar. Dá para voltar e ajustar sem perder nada.'}
                </p>
              </div>
              {(() => {
                const resumo = montarResumoRevisao({
                  nome: novoDisparo.nome,
                  tipoEnvio,
                  instanceName: novoDisparo.instanceName,
                  mapaNumeros,
                  telefoneAvulso: novoDisparo.telefone_avulso,
                  contatosImportados,
                  publicoRemarketing,
                  fluxoSteps,
                  mensagem: novoDisparo.mensagem,
                  disparoImage,
                  intervalo: novoDisparo.intervalo,
                  intervaloPassos: novoDisparo.intervalo_passos,
                  delayInicial: novoDisparo.delay_inicial,
                  campanhaNome: campanhaSelecionada?.nome,
                  agendadoPara: quandoEnviar === 'agendar' ? agendadoPara : null,
                  porDia: ritmoEnvio === 'aos_poucos' ? parseInt(porDia, 10) || null : null,
                  janelaInicio: janelaAtiva ? janelaInicio : null,
                  janelaFim: janelaAtiva ? janelaFim : null,
                });
                return (
                  <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600 space-y-2">
                    <p className="text-gray-300 text-sm"><strong>Disparo:</strong> {resumo.nome}</p>
                    <p className="text-gray-300 text-sm"><strong>Tipo:</strong> {resumo.tipoRotulo}</p>
                    <p className="text-gray-300 text-sm"><strong>WhatsApp de origem:</strong> {resumo.origem}</p>
                    <p className="text-gray-300 text-sm"><strong>Contatos:</strong> {resumo.totalContatos} mensagem(ns)</p>
                    {/* FASE 3 — remarketing: de onde vem o público, na revisão. */}
                    {resumo.detalhePublico && (
                      <p className="text-gray-300 text-sm"><strong>Público:</strong> {resumo.detalhePublico}</p>
                    )}
                    <p className="text-gray-300 text-sm"><strong>Campanha:</strong> {resumo.campanha}</p>
                    {/* AGENDAMENTO FASE 1 — agendado: a data/hora aparece na revisão. */}
                    {resumo.agendadoPara && (
                      <p className="text-gray-300 text-sm"><strong>Agendado para:</strong> {resumo.agendadoPara}</p>
                    )}
                    {/* AGENDAMENTO FASE 2 — ritmo diário ativo aparece na revisão. */}
                    {resumo.ritmoDiario && (
                      <p className="text-gray-300 text-sm"><strong>Ritmo:</strong> {resumo.ritmoDiario}</p>
                    )}
                    {/* AGENDAMENTO FASE 3 — janela de horário ativa aparece na revisão. */}
                    {resumo.janelaEnvio && (
                      <p className="text-gray-300 text-sm"><strong>Janela:</strong> {resumo.janelaEnvio}</p>
                    )}
                    <p className="text-gray-300 text-sm">
                      <strong>Ritmo:</strong> 1 mensagem a cada {resumo.intervalo}s
                      {resumo.delayInicial > 0 ? `, aguardando ${resumo.delayInicial}s antes da primeira` : ''}
                      {resumo.passos.length > 0 ? `, ${resumo.intervaloPassos}s entre passos` : ''}
                    </p>
                    {resumo.passos.length > 0 ? (
                      <div>
                        <p className="text-gray-300 text-sm font-semibold mt-2">Fluxo de mensagens ({resumo.passos.length} passo(s)):</p>
                        <ul className="mt-1 space-y-1">
                          {resumo.passos.map((passo, idx) => (
                            <li key={idx} className="text-gray-400 text-sm">
                              {passo.tipo === 'texto' ? '📝' : passo.tipo === 'audio' ? '🎙️' : passo.tipo === 'video' ? '🎬' : '🖼️'} #{idx + 1} — {passo.resumo || '(vazio)'}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div>
                        <p className="text-gray-300 text-sm font-semibold mt-2">Mensagem única:</p>
                        <p className="text-gray-400 text-sm whitespace-pre-wrap mt-1">{resumo.mensagemUnica}</p>
                        {resumo.imagemUnica && (
                          <p className="text-gray-400 text-sm mt-1">🖼️ Imagem: {resumo.imagemUnica}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
              {quandoEnviar === 'agendar' ? (
                <Button onClick={() => criarDisparo('agendar')} disabled={sending} className="w-full bg-emerald-600 hover:bg-emerald-700">
                  <CalendarClock className="h-4 w-4 mr-2" /> Agendar disparo
                </Button>
              ) : (
                <Button onClick={() => criarDisparo('enviar')} disabled={sending} className="w-full bg-emerald-600 hover:bg-emerald-700">
                  <Send className="h-4 w-4 mr-2" /> Efetuar disparo
                </Button>
              )}
              <Button onClick={() => criarDisparo('rascunho')} disabled={sending} variant="outline" className="w-full border-gray-600 text-gray-200 hover:bg-gray-700">
                <Save className="h-4 w-4 mr-2" /> Salvar como rascunho
              </Button>
              <Button onClick={() => setMostrarRevisao(false)} disabled={sending} variant="ghost" className="w-full text-gray-300 hover:text-white">
                <ArrowLeft className="h-4 w-4 mr-2" /> Voltar e revisar
              </Button>
            </div>
          ) : (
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

              {/* AGENDAMENTO FASE 1 (09/12) — Quando enviar: fica nos
                  campos comuns, valendo para Avulso, Em Massa e
                  Remarketing. "Enviar agora" é o padrão e não muda nada
                  do fluxo atual; "Agendar para" pede data/hora e o
                  disparo nasce 'agendada' (o worker promove na hora). */}
              <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600 space-y-3">
                <Label className="text-gray-300">Quando enviar</Label>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={quandoEnviar === 'agora' ? 'default' : 'outline'}
                    onClick={() => setQuandoEnviar('agora')}
                    className={quandoEnviar === 'agora' ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
                  >
                    Enviar agora
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={quandoEnviar === 'agendar' ? 'default' : 'outline'}
                    onClick={() => setQuandoEnviar('agendar')}
                    className={quandoEnviar === 'agendar' ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
                  >
                    <CalendarClock className="h-4 w-4 mr-1" /> Agendar para
                  </Button>
                </div>
                {quandoEnviar === 'agendar' && (
                  <>
                    <Input
                      type="datetime-local"
                      value={agendadoPara}
                      onChange={(e) => setAgendadoPara(e.target.value)}
                      className="bg-gray-700 border-gray-600 text-white"
                    />
                    <p className="text-xs text-gray-500">
                      O disparo fica salvo como "Agendada" e o envio começa sozinho nesse horário.
                    </p>
                  </>
                )}
              </div>

              {/* AGENDAMENTO FASE 2 (09/12) — Ritmo de envio: também
                  nos campos comuns (Avulso, Em Massa e Remarketing).
                  "Enviar tudo de uma vez" é o padrão e não muda nada;
                  "Enviar aos poucos" pede a cota de contatos por dia e
                  grava `por_dia` — o worker pausa ao bater a cota e
                  retoma sozinho no dia seguinte, até acabar a lista.
                  Combina com "Enviar agora" e com "Agendar para": o
                  caso é a planilha grande (ex.: 1000 números na semana). */}
              <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600 space-y-3">
                <Label className="text-gray-300">Ritmo de envio</Label>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={ritmoEnvio === 'tudo' ? 'default' : 'outline'}
                    onClick={() => setRitmoEnvio('tudo')}
                    className={ritmoEnvio === 'tudo' ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
                  >
                    Enviar tudo de uma vez
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={ritmoEnvio === 'aos_poucos' ? 'default' : 'outline'}
                    onClick={() => setRitmoEnvio('aos_poucos')}
                    className={ritmoEnvio === 'aos_poucos' ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
                  >
                    Enviar aos poucos
                  </Button>
                </div>
                {ritmoEnvio === 'aos_poucos' && (
                  <>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      value={porDia}
                      onChange={(e) => setPorDia(e.target.value)}
                      placeholder="Contatos por dia (ex.: 40)"
                      className="bg-gray-700 border-gray-600 text-white"
                    />
                    <p className="text-xs text-gray-500">
                      O disparo envia até esse tanto de contatos por dia e continua sozinho no dia seguinte, até acabar a lista. Cada WhatsApp também tem um teto de segurança diário (padrão: 40 envios por dia, somando todos os disparos do mesmo número) — se a cota passar do teto, naquele dia vale o teto.
                    </p>
                  </>
                )}
              </div>

              {/* AGENDAMENTO FASE 3 (10/12) — Janela de horário:
                  também nos campos comuns (Avulso, Em Massa e
                  Remarketing). Desligada (padrão), vale qualquer
                  horário. Ligada, o disparo só envia entre o início
                  e o fim escolhidos — fora da janela ele aguarda e
                  retoma sozinho quando ela abre, sem mudar de
                  status. Combina com "Enviar agora", com "Agendar
                  para" e com o ritmo diário (a cota do dia só anda
                  dentro da janela). */}
              <div className="bg-gray-700/30 rounded-lg p-4 border border-gray-600 space-y-3">
                <Label className="text-gray-300">Janela de horário</Label>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={!janelaAtiva ? 'default' : 'outline'}
                    onClick={() => setJanelaAtiva(false)}
                    className={!janelaAtiva ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
                  >
                    Qualquer horário
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={janelaAtiva ? 'default' : 'outline'}
                    onClick={() => setJanelaAtiva(true)}
                    className={janelaAtiva ? 'bg-emerald-600 hover:bg-emerald-700' : 'border-gray-600 text-gray-300 hover:text-white'}
                  >
                    <Clock className="h-4 w-4 mr-1" /> Só dentro de um horário
                  </Button>
                </div>
                {janelaAtiva && (
                  <>
                    <div className="flex items-end gap-3">
                      <div className="space-y-1">
                        <Label className="text-gray-400 text-xs">Das</Label>
                        <Input
                          type="time"
                          value={janelaInicio}
                          onChange={(e) => setJanelaInicio(e.target.value)}
                          className="bg-gray-700 border-gray-600 text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-gray-400 text-xs">Até</Label>
                        <Input
                          type="time"
                          value={janelaFim}
                          onChange={(e) => setJanelaFim(e.target.value)}
                          className="bg-gray-700 border-gray-600 text-white"
                        />
                      </div>
                    </div>
                    <p className="text-xs text-gray-500">
                      Fora desse horário o disparo aguarda e continua sozinho quando a janela abre. Janelas que viram a meia-noite (ex.: 22:00 às 06:00) ainda não são suportadas — o fim precisa ser depois do início.
                    </p>
                  </>
                )}
              </div>

              {/* ABAS POR TIPO */}
              <TabsContent value="avulso" className="space-y-4 mt-0">
                {/* FASE 3 — o que é e quando usar. */}
                <ExplicacaoTipo tipo="avulso" />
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
                    Um por linha, separados por vírgula, ponto-e-vírgula ou tab — pode colar direto da planilha. Formato: código do país + DDD + número
                  </p>
                  {novoDisparo.telefone_avulso && (() => {
                    const numeros = extrairTelefones(novoDisparo.telefone_avulso);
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
                  <p className="text-gray-500 text-xs mb-2">Monte a sequência: texto → imagem → áudio → vídeo → etc.</p>
                  
                  {fluxoSteps.length > 0 ? (
                    <div className="space-y-2">
                      {fluxoSteps.map((step, idx) => (
                        <div key={step.id} className="bg-gray-700/50 rounded-lg p-3 border border-gray-600">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100' : step.type === 'audio' ? 'bg-amber-600 text-amber-100' : step.type === 'video' ? 'bg-rose-600 text-rose-100' : 'bg-purple-600 text-purple-100'}>
                                {step.type === 'text' ? '📝 Texto' : step.type === 'audio' ? '🎙️ Áudio' : step.type === 'video' ? '🎬 Vídeo' : '🖼️ Imagem'} #{idx + 1}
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
                          ) : step.type === 'image' ? (
                            <div>
                              {step.preview ? (
                                <div className="flex items-center gap-3 p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <img src={step.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg" />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                  </div>
                                  <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined, url: undefined } : s))} className="text-gray-400 hover:text-red-400">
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
                          ) : (
                            <div>
                              {step.preview ? (
                                <div className="p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <div className="flex items-center gap-3">
                                    <div className="flex-1 min-w-0">
                                      <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                    </div>
                                    <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined, url: undefined } : s))} className="text-gray-400 hover:text-red-400">
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>
                                  {step.type === 'audio' ? (
                                    <audio controls src={step.preview} className="w-full mt-2 h-8" />
                                  ) : (
                                    <video controls src={step.preview} className="w-full mt-2 max-h-44 rounded" />
                                  )}
                                </div>
                              ) : (
                                <label className="flex items-center gap-2 w-full p-3 border border-dashed border-gray-500 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors">
                                  {step.type === 'audio' ? <Mic className="h-5 w-5 text-gray-400" /> : <Video className="h-5 w-5 text-gray-400" />}
                                  <span className="text-sm text-gray-400">{step.type === 'audio' ? 'Selecionar áudio — MP3, OGG ou M4A (máx. 16MB)' : 'Selecionar vídeo — MP4 ou MOV (máx. 16MB)'}</span>
                                  <input type="file" accept={step.type === 'audio' ? '.mp3,.ogg,.m4a' : '.mp4,.mov'} className="hidden" onChange={(e) => handleFluxoMidiaSelect(e, step.id, step.type as 'audio' | 'video')} />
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
                    <button onClick={() => adicionarPasso('audio')} className="flex items-center gap-1 px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Áudio
                    </button>
                    <button onClick={() => adicionarPasso('video')} className="flex items-center gap-1 px-3 py-1.5 bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Vídeo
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
                {/* FASE 3 — o que é e quando usar. */}
                <ExplicacaoTipo tipo="massa" />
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
                      {/* FASE 3 — a prévia aparece na aba, junto dos contatos (não só no resumo lá embaixo). */}
                      <p className="text-emerald-400 text-sm mt-2"><strong>{contatosImportados.length}</strong> mensagens serão enviadas</p>
                    </div>
                  )}
                </div>
                
                {/* FLUXO DE MENSAGENS - Em Massa */}
                <div>
                  <Label className="text-gray-300">Fluxo de Mensagens</Label>
                  <p className="text-gray-500 text-xs mb-2">Monte a sequência: texto → imagem → áudio → vídeo → etc.</p>
                  
                  {fluxoSteps.length > 0 ? (
                    <div className="space-y-2">
                      {fluxoSteps.map((step, idx) => (
                        <div key={step.id} className="bg-gray-700/50 rounded-lg p-3 border border-gray-600">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100' : step.type === 'audio' ? 'bg-amber-600 text-amber-100' : step.type === 'video' ? 'bg-rose-600 text-rose-100' : 'bg-purple-600 text-purple-100'}>
                                {step.type === 'text' ? '📝 Texto' : step.type === 'audio' ? '🎙️ Áudio' : step.type === 'video' ? '🎬 Vídeo' : '🖼️ Imagem'} #{idx + 1}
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
                          ) : step.type === 'image' ? (
                            <div>
                              {step.preview ? (
                                <div className="flex items-center gap-3 p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <img src={step.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg" />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                  </div>
                                  <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined, url: undefined } : s))} className="text-gray-400 hover:text-red-400">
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
                          ) : (
                            <div>
                              {step.preview ? (
                                <div className="p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <div className="flex items-center gap-3">
                                    <div className="flex-1 min-w-0">
                                      <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                    </div>
                                    <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined, url: undefined } : s))} className="text-gray-400 hover:text-red-400">
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>
                                  {step.type === 'audio' ? (
                                    <audio controls src={step.preview} className="w-full mt-2 h-8" />
                                  ) : (
                                    <video controls src={step.preview} className="w-full mt-2 max-h-44 rounded" />
                                  )}
                                </div>
                              ) : (
                                <label className="flex items-center gap-2 w-full p-3 border border-dashed border-gray-500 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors">
                                  {step.type === 'audio' ? <Mic className="h-5 w-5 text-gray-400" /> : <Video className="h-5 w-5 text-gray-400" />}
                                  <span className="text-sm text-gray-400">{step.type === 'audio' ? 'Selecionar áudio — MP3, OGG ou M4A (máx. 16MB)' : 'Selecionar vídeo — MP4 ou MOV (máx. 16MB)'}</span>
                                  <input type="file" accept={step.type === 'audio' ? '.mp3,.ogg,.m4a' : '.mp4,.mov'} className="hidden" onChange={(e) => handleFluxoMidiaSelect(e, step.id, step.type as 'audio' | 'video')} />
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
                    <button onClick={() => adicionarPasso('audio')} className="flex items-center gap-1 px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Áudio
                    </button>
                    <button onClick={() => adicionarPasso('video')} className="flex items-center gap-1 px-3 py-1.5 bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Vídeo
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
                {/* FASE 3 — o que é e quando usar (a prévia do público já vem logo abaixo). */}
                <ExplicacaoTipo tipo="remarketing" />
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
                {/* FLUXO DE MENSAGENS */}
                <div>
                  <Label className="text-gray-300">Fluxo de Mensagens</Label>
                  <p className="text-gray-500 text-xs mb-2">Monte a sequência: texto → imagem → áudio → vídeo → etc.</p>
                  
                  {fluxoSteps.length > 0 ? (
                    <div className="space-y-2">
                      {fluxoSteps.map((step, idx) => (
                        <div key={step.id} className="bg-gray-700/50 rounded-lg p-3 border border-gray-600">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100' : step.type === 'audio' ? 'bg-amber-600 text-amber-100' : step.type === 'video' ? 'bg-rose-600 text-rose-100' : 'bg-purple-600 text-purple-100'}>
                                {step.type === 'text' ? '📝 Texto' : step.type === 'audio' ? '🎙️ Áudio' : step.type === 'video' ? '🎬 Vídeo' : '🖼️ Imagem'} #{idx + 1}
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
                          ) : step.type === 'image' ? (
                            <div>
                              {step.preview ? (
                                <div className="flex items-center gap-3 p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <img src={step.preview} alt="Preview" className="w-16 h-16 object-cover rounded-lg" />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                  </div>
                                  <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined, url: undefined } : s))} className="text-gray-400 hover:text-red-400">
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
                          ) : (
                            <div>
                              {step.preview ? (
                                <div className="p-2 bg-gray-700 rounded-lg border border-gray-500">
                                  <div className="flex items-center gap-3">
                                    <div className="flex-1 min-w-0">
                                      <p className="text-xs text-gray-300 truncate">{step.name}</p>
                                    </div>
                                    <button onClick={() => setFluxoSteps(prev => prev.map(s => s.id === step.id ? { ...s, base64: undefined, preview: undefined, name: undefined, url: undefined } : s))} className="text-gray-400 hover:text-red-400">
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>
                                  {step.type === 'audio' ? (
                                    <audio controls src={step.preview} className="w-full mt-2 h-8" />
                                  ) : (
                                    <video controls src={step.preview} className="w-full mt-2 max-h-44 rounded" />
                                  )}
                                </div>
                              ) : (
                                <label className="flex items-center gap-2 w-full p-3 border border-dashed border-gray-500 rounded-lg cursor-pointer hover:border-emerald-500 transition-colors">
                                  {step.type === 'audio' ? <Mic className="h-5 w-5 text-gray-400" /> : <Video className="h-5 w-5 text-gray-400" />}
                                  <span className="text-sm text-gray-400">{step.type === 'audio' ? 'Selecionar áudio — MP3, OGG ou M4A (máx. 16MB)' : 'Selecionar vídeo — MP4 ou MOV (máx. 16MB)'}</span>
                                  <input type="file" accept={step.type === 'audio' ? '.mp3,.ogg,.m4a' : '.mp4,.mov'} className="hidden" onChange={(e) => handleFluxoMidiaSelect(e, step.id, step.type as 'audio' | 'video')} />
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
                    <button onClick={() => adicionarPasso('audio')} className="flex items-center gap-1 px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Áudio
                    </button>
                    <button onClick={() => adicionarPasso('video')} className="flex items-center gap-1 px-3 py-1.5 bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 rounded-lg text-xs transition-colors">
                      <Plus className="h-3 w-3" /> Vídeo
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
                  const count = extrairTelefones(novoDisparo.telefone_avulso).length;
                  return count > 0 ? (
                    <p className="text-emerald-400 text-sm mt-1"><strong>{count}</strong> mensagens serão enviadas</p>
                  ) : null;
                })()}
              </div>

              {/* FASE 2 (08/12) — o rodapé não cria mais: valida e abre a
                  revisão. O disparo de fato só acontece no "Efetuar disparo"
                  da revisão (ou vira rascunho em "Salvar como rascunho"). */}
              <Button onClick={abrirRevisao} disabled={sending} className="w-full bg-emerald-600 hover:bg-emerald-700">
                {tipoEnvio === 'massa'
                  ? `Revisar e disparar (${contatosImportados.length} contatos)`
                  : tipoEnvio === 'remarketing'
                    ? `Revisar e disparar (${publicoRemarketing?.contatos.length ?? 0} contatos)`
                    : 'Revisar e disparar'}
              </Button>
            </div>
          </Tabs>
          )}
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
          {/* FILTRO COMPLETO (13/12) — tipo, status, sessão, período e
              busca combinados (AND) no nível do disparo; substitui a
              fileira de botões só de status da Fase 1. */}
          <div className="space-y-2" aria-label="Filtros dos disparos">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label className="text-xs text-gray-400">Tipo</Label>
                <Select
                  value={filtros.tipo}
                  onValueChange={(v) => setFiltros((f) => ({ ...f, tipo: v as FiltrosDisparos['tipo'] }))}
                >
                  <SelectTrigger className="w-[170px] bg-gray-800/50 border-gray-700 text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os tipos</SelectItem>
                    <SelectItem value="massa">Em massa</SelectItem>
                    <SelectItem value="avulso">Avulso</SelectItem>
                    <SelectItem value="remarketing">Remarketing</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-gray-400">Status</Label>
                <Select
                  value={filtros.status}
                  onValueChange={(v) => setFiltros((f) => ({ ...f, status: v as FiltrosDisparos['status'] }))}
                >
                  <SelectTrigger className="w-[170px] bg-gray-800/50 border-gray-700 text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FILTROS_STATUS.map((f) => (
                      <SelectItem key={f.valor} value={f.valor}>
                        {f.valor === 'todos' ? 'Todos os status' : f.rotulo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-gray-400">Sessão</Label>
                <Select
                  value={filtros.sessao}
                  onValueChange={(v) => setFiltros((f) => ({ ...f, sessao: v }))}
                >
                  <SelectTrigger className="w-[150px] bg-gray-800/50 border-gray-700 text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todas">Todas as sessões</SelectItem>
                    {sessoesFiltro.map((s) => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-gray-400">Período</Label>
                <Select
                  value={filtros.periodo}
                  onValueChange={(v) => setFiltros((f) => ({ ...f, periodo: v as FiltrosDisparos['periodo'] }))}
                >
                  <SelectTrigger className="w-[180px] bg-gray-800/50 border-gray-700 text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="tudo">Todo o período</SelectItem>
                    <SelectItem value="hoje">Hoje</SelectItem>
                    <SelectItem value="7d">Últimos 7 dias</SelectItem>
                    <SelectItem value="30d">Últimos 30 dias</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 flex-1 min-w-[220px]">
                <Label className="text-xs text-gray-400">Buscar</Label>
                <Input
                  value={filtros.busca}
                  onChange={(e) => setFiltros((f) => ({ ...f, busca: e.target.value }))}
                  placeholder="Nome do disparo ou da campanha…"
                  className="bg-gray-800/50 border-gray-700 text-white placeholder:text-gray-500"
                />
              </div>
              {filtrosDisparosAtivos(filtros) && (
                <Button
                  variant="outline"
                  onClick={() => setFiltros(FILTROS_DISPAROS_INICIAL)}
                  className="border-gray-600 text-gray-300 hover:text-white"
                >
                  Limpar filtros
                </Button>
              )}
            </div>
            <p className="text-sm text-gray-400" aria-live="polite">
              <b className="text-white">{resultadoFiltro.totalDisparos}</b>{' '}
              {resultadoFiltro.totalDisparos === 1 ? 'disparo' : 'disparos'}
              {filtrosDisparosAtivos(filtros) && (
                <> (de {resultadoFiltro.totalGeral} no total)</>
              )}
            </p>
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
                  <p className="text-gray-400 text-lg">Nenhum disparo com esses filtros</p>
                  <p className="text-gray-500 text-sm mt-1">Ajuste os filtros ou limpe tudo para ver os disparos</p>
                  <Button size="sm" variant="outline" onClick={() => setFiltros(FILTROS_DISPAROS_INICIAL)} className="mt-4 border-gray-600 text-gray-300 hover:text-white">
                    Limpar filtros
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
                                  <TableCell>
                                    {getStatusBadge(disparo.status)}
                                    {disparo.status === 'agendada' && disparo.agendado_para && (
                                      <p className="text-xs text-blue-300 mt-1 whitespace-nowrap">🗓 {formatarAgendadoPara(disparo.agendado_para)}</p>
                                    )}
                                    {/* AGENDAMENTO FASE 2 — selo do ritmo diário na lista. */}
                                    {disparo.por_dia ? (
                                      <p className="text-xs text-emerald-300 mt-1 whitespace-nowrap">📅 {disparo.por_dia}/dia</p>
                                    ) : null}
                                    {/* AGENDAMENTO FASE 3 — selo da janela de horário na lista. */}
                                    {formatarJanelaEnvio(disparo.janela_inicio, disparo.janela_fim) ? (
                                      <p className="text-xs text-sky-300 mt-1 whitespace-nowrap">🕐 {formatarJanelaEnvio(disparo.janela_inicio, disparo.janela_fim)}</p>
                                    ) : null}
                                  </TableCell>
                                  <TableCell className="text-gray-400 text-xs max-w-[150px] truncate" title={disparo.error_log || ''}>
                                    {disparo.error_log ? (
                                      <span className="text-red-400">{disparo.error_log.substring(0, 50)}{disparo.error_log.length > 50 ? '...' : ''}</span>
                                    ) : (
                                      <span className="text-gray-500">-</span>
                                    )}
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex gap-1">
                                      {/* FASE 2 (08/12) — sem botão Enviar aqui: o disparo
                                          acontece só no fluxo de criação (revisão →
                                          "Efetuar disparo"). O rascunho salvo aparece
                                          no Painel de Envios, sem envio por aqui. */}
                                      {/* AGENDAMENTO FASE 3 — editar o agendamento
                                          (data/hora e ritmo) de quem ainda não disparou. */}
                                      {disparo.status === 'agendada' && (
                                        <Button size="sm" variant="ghost" onClick={() => abrirEditarAgendamento(disparo)} title="Editar agendamento" className="text-blue-400 hover:text-blue-300">
                                          <Pencil className="h-4 w-4" />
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
                          <Badge className={step.type === 'text' ? 'bg-blue-600 text-blue-100 shrink-0' : step.type === 'audio' ? 'bg-amber-600 text-amber-100 shrink-0' : step.type === 'video' ? 'bg-rose-600 text-rose-100 shrink-0' : 'bg-purple-600 text-purple-100 shrink-0'}>
                            {step.type === 'text' ? '📝' : step.type === 'audio' ? '🎙️' : step.type === 'video' ? '🎬' : '🖼️'} #{idx + 1}
                          </Badge>
                          {step.type === 'text' ? (
                            <p className="text-gray-300 text-sm whitespace-pre-wrap">{step.content}</p>
                          ) : (
                            <span className="text-gray-400 text-sm">{step.type === 'audio' ? '[áudio]' : step.type === 'video' ? '[vídeo]' : '[imagem]'}{step.filename ? ` — ${step.filename}` : ''}</span>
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
                {detalheDisparo.status === 'agendada' && detalheDisparo.agendado_para && (
                  <p className="text-blue-300 text-xs">🗓 Agendado para: {formatarAgendadoPara(detalheDisparo.agendado_para)}</p>
                )}
                {/* AGENDAMENTO FASE 2 — ritmo diário no detalhe. */}
                {detalheDisparo.por_dia ? (
                  <p className="text-emerald-300 text-xs">📅 Ritmo diário: {detalheDisparo.por_dia} contatos por dia</p>
                ) : null}
                {/* AGENDAMENTO FASE 3 — janela de horário no detalhe. */}
                {formatarJanelaEnvio(detalheDisparo.janela_inicio, detalheDisparo.janela_fim) ? (
                  <p className="text-sky-300 text-xs">🕐 Janela de envio: {formatarJanelaEnvio(detalheDisparo.janela_inicio, detalheDisparo.janela_fim)}</p>
                ) : null}
                {/* AGENDAMENTO FASE 3 — editar o agendamento pelo detalhe. */}
                {detalheDisparo.status === 'agendada' && (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => abrirEditarAgendamento(detalheDisparo)} className="border-gray-600 text-gray-200 hover:bg-gray-700">
                      <Pencil className="h-4 w-4 mr-1" /> Editar agendamento
                    </Button>
                  </div>
                )}
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* AGENDAMENTO FASE 3 (10/12) — diálogo "Editar agendamento":
          aberto pela lista e pelo detalhe para disparos 'agendada'.
          Data/hora pré-preenchida com o agendamento atual; o ritmo
          (`por_dia`) só aparece quando o disparo nasceu com ele. */}
      <Dialog open={!!editarAgendamentoDisparo} onOpenChange={(open) => { if (!open) setEditarAgendamentoDisparo(null); }}>
        <DialogContent className="bg-gray-800 border-gray-700 text-white max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">Editar agendamento</DialogTitle>
          </DialogHeader>
          {editarAgendamentoDisparo && (
            <div className="space-y-4">
              <p className="text-gray-400 text-sm">{editarAgendamentoDisparo.name}</p>
              <div className="space-y-2">
                <Label className="text-gray-300">Data e hora do envio</Label>
                <Input
                  type="datetime-local"
                  value={editarAgendadoPara}
                  onChange={(e) => setEditarAgendadoPara(e.target.value)}
                  className="bg-gray-700 border-gray-600 text-white"
                />
                <p className="text-xs text-gray-500">
                  O disparo continua como "Agendada" e o envio começa sozinho no novo horário.
                </p>
              </div>
              {editarAgendamentoDisparo.por_dia ? (
                <div className="space-y-2">
                  <Label className="text-gray-300">Contatos por dia (ritmo)</Label>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    value={editarPorDia}
                    onChange={(e) => setEditarPorDia(e.target.value)}
                    className="bg-gray-700 border-gray-600 text-white"
                  />
                </div>
              ) : null}
              <div className="flex gap-2 justify-end">
                <Button variant="ghost" onClick={() => setEditarAgendamentoDisparo(null)} className="text-gray-300 hover:text-white">
                  Cancelar
                </Button>
                <Button onClick={salvarAgendamento} disabled={salvandoAgendamento} className="bg-emerald-600 hover:bg-emerald-700">
                  Salvar agendamento
                </Button>
              </div>
            </div>
          )}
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
              {/* FASE 3 — o que é e quando usar, antes de escolher a campanha. */}
              <p className="text-gray-400 text-sm">
                {EXPLICACAO_TIPO_ENVIO.remarketing.texto}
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