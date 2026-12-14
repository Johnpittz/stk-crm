"use client";
/**
 * ABA Gestão de Fatura = GFAT (13/12/2026) — substitui a lista simples
 * que vivia aqui (TabGestaoFatura, mantida em tabs-linhas.tsx).
 *
 * O painel mostra, no mesmo lugar da ficha do cliente:
 * - ANÁLISES GFAT: um registro por análise (dados.formato === "gfat" em
 *   cliente_pasta_linhas), consolidando várias competências, com os 7
 *   grupos de ajustes da base, cartões Retroativo × Projetado e a
 *   seção de protocolo na distribuidora.
 * - FATURAS BASE: os registros legados da linha (competência/valor/
 *   consumo/situação, inclusive os criados automaticamente pela fatura
 *   anexada) — SOMENTE LEITURA nesta fase: nada é apagado nem alterado,
 *   e a média dos valores sugere o custo atual médio de uma análise nova.
 *
 * A página (cliente/[id]) faz o Supabase e repassa onSalvar/onExcluir —
 * o mesmo contrato da TabGestaoFatura antiga.
 */
import { useRef, useState } from "react";
import { Plus, Pencil, Trash2, Save, X, ChevronDown, ChevronUp, FileSearch, FileDown } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatarValor, formatarCompetencia, type LinhaRegistro } from "@/lib/clientes/linhas";
import { GRUPOS_GFAT, SEGMENTOS_GFAT, buscarSegmento } from "@/lib/gfat/catalogo";
import {
  custoMedioFaturasBase,
  diferencaAjuste,
  economiaProjetada,
  totalCorrecaoJuros,
  totalRecuperar,
  totalRetroativo,
  totaisPorGrupo,
} from "@/lib/gfat/calculos";
import {
  analiseDeDados,
  dadosDeAnalise,
  ehAnaliseGfat,
  normalizarGfat,
  paraNumeroGfat,
  validarGfat,
} from "@/lib/gfat/validar";
import { STATUS_PROTOCOLO, type AjusteGfat, type GfatAnalise } from "@/lib/gfat/tipos";
import type { FaturaGfat } from "@/lib/gfat/fatura";
import { montarRelatorio } from "@/lib/gfat/relatorio";
import { gerarRelatorioPdf } from "@/lib/gfat/relatorio-pdf";
import {
  classificarLote,
  montarAnaliseDeLeitura,
  segmentoDaClasse,
  type ItemLote,
} from "@/lib/gfat/lote";
import { montarEvolucao } from "@/lib/gfat/evolucao";
import type { SinalGfat } from "@/lib/gfat/analisar";

interface Props {
  registros: LinhaRegistro[];
  onSalvar: (dados: Record<string, unknown>, id?: string) => void | Promise<void>;
  onExcluir: (id: string) => void | Promise<void>;
  /** Cliente da ficha — necessário pro "Ler fatura (GFAT)" (rota própria). */
  clienteId?: string;
}

const INPUT =
  "w-full h-9 px-3 rounded-lg border border-white/10 bg-[#0f1b30] text-white text-sm " +
  "focus:outline-none focus:border-[#3B64CF]/60 placeholder:text-white/30";
const SELECT_TRIGGER =
  "w-full h-9 rounded-lg border border-white/10 bg-[#0f1b30] text-white text-sm";
const BTN =
  "flex items-center gap-1.5 h-8 px-3 text-sm rounded-lg font-medium transition-colors";
const LABEL = "block text-xs text-white/60 mb-1";

interface AjusteForm {
  grupo: string; // "1".."7" ou "nc" (não classificado)
  descricao: string;
  tipo_erro: string;
  valor_cobrado: string;
  valor_correto: string;
  correcao_juros: string;
  observacoes: string;
}

interface AnaliseForm {
  titulo: string;
  segmento: string;
  distribuidora: string;
  uc: string;
  competencias: string;
  custo_atual_medio: string;
  custo_corrigido: string;
  protocolo_numero: string;
  protocolo_status: string;
  protocolo_aberto_em: string;
  protocolo_observacoes: string;
  observacoes: string;
  ajustes: AjusteForm[];
}

const AJUSTE_VAZIO: AjusteForm = {
  grupo: "nc",
  descricao: "",
  tipo_erro: "",
  valor_cobrado: "",
  valor_correto: "",
  correcao_juros: "",
  observacoes: "",
};

function formDeAnalise(analise: GfatAnalise): AnaliseForm {
  return {
    titulo: analise.titulo,
    segmento: analise.segmento,
    distribuidora: analise.distribuidora ?? "",
    uc: analise.uc ?? "",
    competencias: analise.competencias.join(", "),
    custo_atual_medio: analise.custo_atual_medio ? String(analise.custo_atual_medio) : "",
    custo_corrigido: analise.custo_corrigido ? String(analise.custo_corrigido) : "",
    protocolo_numero: analise.protocolo.numero ?? "",
    protocolo_status: analise.protocolo.status,
    protocolo_aberto_em: analise.protocolo.aberto_em ?? "",
    protocolo_observacoes: analise.protocolo.observacoes ?? "",
    observacoes: analise.observacoes ?? "",
    ajustes: analise.ajustes.map((a) => ({
      grupo: a.grupo === null ? "nc" : String(a.grupo),
      descricao: a.descricao,
      tipo_erro: a.tipo_erro ?? "",
      valor_cobrado: String(a.valor_cobrado),
      valor_correto: String(a.valor_correto),
      correcao_juros: a.correcao_juros !== undefined ? String(a.correcao_juros) : "",
      observacoes: a.observacoes ?? "",
    })),
  };
}

function brutoDoForm(form: AnaliseForm): Record<string, unknown> {
  return {
    titulo: form.titulo,
    segmento: form.segmento,
    distribuidora: form.distribuidora,
    uc: form.uc,
    competencias: form.competencias,
    custo_atual_medio: form.custo_atual_medio,
    custo_corrigido: form.custo_corrigido,
    ajustes: form.ajustes.map((a) => ({
      grupo: a.grupo === "nc" ? "nc" : Number(a.grupo),
      descricao: a.descricao,
      tipo_erro: a.tipo_erro,
      valor_cobrado: a.valor_cobrado,
      valor_correto: a.valor_correto,
      correcao_juros: a.correcao_juros,
      observacoes: a.observacoes,
    })),
    protocolo: {
      numero: form.protocolo_numero,
      status: form.protocolo_status,
      aberto_em: form.protocolo_aberto_em,
      observacoes: form.protocolo_observacoes,
    },
    observacoes: form.observacoes,
  };
}

function Campo({
  id,
  label,
  children,
  span,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
  span?: boolean;
}) {
  return (
    <div className={span ? "sm:col-span-2" : ""}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** Formulário de criar/editar uma análise GFAT (cabeçalho + ajustes + protocolo). */
function FormAnalise({
  form,
  setForm,
  erros,
  onSalvar,
  onCancelar,
  sinais = [],
  onUsarSinal,
  onDescartarSinal,
}: {
  form: AnaliseForm;
  setForm: (f: AnaliseForm) => void;
  erros: string[];
  onSalvar: () => void;
  onCancelar: () => void;
  /** Sinais da leitura própria do GFAT ("Ler fatura") aguardando conferência. */
  sinais?: SinalGfat[];
  onUsarSinal?: (indice: number) => void;
  onDescartarSinal?: (indice: number) => void;
}) {
  const set = (patch: Partial<AnaliseForm>) => setForm({ ...form, ...patch });
  const setAjuste = (i: number, patch: Partial<AjusteForm>) =>
    setForm({
      ...form,
      ajustes: form.ajustes.map((a, j) => (j === i ? { ...a, ...patch } : a)),
    });

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Campo id="gfat-titulo" label="Título da análise" span>
          <input
            id="gfat-titulo"
            className={INPUT}
            value={form.titulo}
            onChange={(e) => set({ titulo: e.target.value })}
            placeholder="Ex.: GFAT 2025 — auditoria das faturas do ano"
          />
        </Campo>
        <Campo id="gfat-segmento" label="Segmento">
          <Select value={form.segmento} onValueChange={(v) => set({ segmento: v })}>
            <SelectTrigger id="gfat-segmento" className={SELECT_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SEGMENTOS_GFAT.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.rotulo}
                  {s.economiaTipica ? ` (economia típica ${s.economiaTipica})` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Campo>
        <Campo id="gfat-distribuidora" label="Distribuidora">
          <input
            id="gfat-distribuidora"
            className={INPUT}
            value={form.distribuidora}
            onChange={(e) => set({ distribuidora: e.target.value })}
          />
        </Campo>
        <Campo id="gfat-uc" label="UC (Unidade Consumidora)">
          <input
            id="gfat-uc"
            className={INPUT}
            value={form.uc}
            onChange={(e) => set({ uc: e.target.value })}
          />
        </Campo>
        <Campo id="gfat-competencias" label="Competências (separadas por vírgula)">
          <input
            id="gfat-competencias"
            className={INPUT}
            value={form.competencias}
            onChange={(e) => set({ competencias: e.target.value })}
            placeholder="2026-09, 2026-10"
          />
        </Campo>
        <Campo id="gfat-custo-atual" label="Custo atual médio (R$/mês)">
          <input
            id="gfat-custo-atual"
            className={INPUT}
            value={form.custo_atual_medio}
            onChange={(e) => set({ custo_atual_medio: e.target.value })}
            placeholder="R$ 0,00"
          />
        </Campo>
        <Campo id="gfat-custo-corrigido" label="Custo corrigido (R$/mês)">
          <input
            id="gfat-custo-corrigido"
            className={INPUT}
            value={form.custo_corrigido}
            onChange={(e) => set({ custo_corrigido: e.target.value })}
            placeholder="R$ 0,00"
          />
        </Campo>
        <Campo id="gfat-observacoes" label="Observações" span>
          <input
            id="gfat-observacoes"
            className={INPUT}
            value={form.observacoes}
            onChange={(e) => set({ observacoes: e.target.value })}
          />
        </Campo>
      </div>

      <div className="space-y-3">
        <p className="text-sm font-medium text-white">Ajustes</p>
        {form.ajustes.map((ajuste, i) => {
          const diferenca = diferencaAjuste({
            grupo: ajuste.grupo === "nc" ? null : (Number(ajuste.grupo) as 1),
            descricao: ajuste.descricao,
            valor_cobrado: paraNumeroGfat(ajuste.valor_cobrado) ?? 0,
            valor_correto: paraNumeroGfat(ajuste.valor_correto) ?? 0,
          });
          return (
            <div key={i} className="rounded-lg border border-white/10 bg-white/[0.02] p-3 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-white/50">Ajuste {i + 1}</p>
                <button
                  onClick={() =>
                    setForm({ ...form, ajustes: form.ajustes.filter((_, j) => j !== i) })
                  }
                  className={`${BTN} border border-white/10 text-red-400/70 hover:text-red-400`}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remover ajuste
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Campo id={`gfat-ajuste-${i}-grupo`} label="Grupo">
                  <Select value={ajuste.grupo} onValueChange={(v) => setAjuste(i, { grupo: v })}>
                    <SelectTrigger id={`gfat-ajuste-${i}-grupo`} className={SELECT_TRIGGER}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GRUPOS_GFAT.map((g) => (
                        <SelectItem key={g.id} value={String(g.id)}>
                          {g.id} — {g.nome}
                        </SelectItem>
                      ))}
                      <SelectItem value="nc">Não classificado (classificar depois)</SelectItem>
                    </SelectContent>
                  </Select>
                </Campo>
                <Campo id={`gfat-ajuste-${i}-descricao`} label="Descrição" span>
                  <input
                    id={`gfat-ajuste-${i}-descricao`}
                    className={INPUT}
                    value={ajuste.descricao}
                    onChange={(e) => setAjuste(i, { descricao: e.target.value })}
                  />
                </Campo>
                <Campo id={`gfat-ajuste-${i}-tipo-erro`} label="Tipo de erro">
                  <input
                    id={`gfat-ajuste-${i}-tipo-erro`}
                    className={INPUT}
                    value={ajuste.tipo_erro}
                    onChange={(e) => setAjuste(i, { tipo_erro: e.target.value })}
                    placeholder="Ex.: Tarifa incorreta"
                  />
                </Campo>
                <Campo id={`gfat-ajuste-${i}-cobrado`} label="Valor cobrado (R$)">
                  <input
                    id={`gfat-ajuste-${i}-cobrado`}
                    className={INPUT}
                    value={ajuste.valor_cobrado}
                    onChange={(e) => setAjuste(i, { valor_cobrado: e.target.value })}
                  />
                </Campo>
                <Campo id={`gfat-ajuste-${i}-correto`} label="Valor correto (R$)">
                  <input
                    id={`gfat-ajuste-${i}-correto`}
                    className={INPUT}
                    value={ajuste.valor_correto}
                    onChange={(e) => setAjuste(i, { valor_correto: e.target.value })}
                  />
                </Campo>
                <Campo id={`gfat-ajuste-${i}-correcao`} label="Correção/Juros (R$)">
                  <input
                    id={`gfat-ajuste-${i}-correcao`}
                    className={INPUT}
                    value={ajuste.correcao_juros}
                    onChange={(e) => setAjuste(i, { correcao_juros: e.target.value })}
                  />
                </Campo>
                <div>
                  <p className={LABEL}>Diferença (R$)</p>
                  <p className="h-9 flex items-center text-sm text-white">
                    {formatarValor(diferenca)}
                  </p>
                </div>
                <Campo id={`gfat-ajuste-${i}-obs`} label="Observações" span>
                  <input
                    id={`gfat-ajuste-${i}-obs`}
                    className={INPUT}
                    value={ajuste.observacoes}
                    onChange={(e) => setAjuste(i, { observacoes: e.target.value })}
                  />
                </Campo>
              </div>
            </div>
          );
        })}
        <button
          onClick={() => setForm({ ...form, ajustes: [...form.ajustes, { ...AJUSTE_VAZIO }] })}
          className={`${BTN} border border-white/10 text-white/70 hover:text-white`}
        >
          <Plus className="h-4 w-4" /> Adicionar ajuste
        </button>
      </div>

      {sinais.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-white">Conferências sugeridas pela leitura</p>
          <p className="text-xs text-white/40">
            A leitura da fatura apontou estes pontos, mas sem valor fechado: confira cada um e
            transforme em ajuste (com os valores que você confirmar) ou descarte.
          </p>
          {sinais.map((sinal, i) => (
            <div key={i} className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 space-y-2">
              <p className="text-sm text-white">
                {sinal.grupo ? `Grupo ${sinal.grupo} — ` : ""}
                {sinal.titulo}
              </p>
              <p className="text-xs text-white/50">{sinal.descricao}</p>
              <div className="flex gap-2">
                <button
                  onClick={() => onUsarSinal?.(i)}
                  className={`${BTN} border border-white/10 text-white/80 hover:text-white`}
                >
                  <Plus className="h-3.5 w-3.5" /> Adicionar como ajuste
                </button>
                <button
                  onClick={() => onDescartarSinal?.(i)}
                  className={`${BTN} border border-white/10 text-white/50 hover:text-white`}
                >
                  <X className="h-3.5 w-3.5" /> Descartar
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-3">
        <p className="text-sm font-medium text-white">Protocolo na distribuidora</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Campo id="gfat-protocolo-numero" label="Número do protocolo">
            <input
              id="gfat-protocolo-numero"
              className={INPUT}
              value={form.protocolo_numero}
              onChange={(e) => set({ protocolo_numero: e.target.value })}
            />
          </Campo>
          <Campo id="gfat-protocolo-status" label="Status do protocolo">
            <Select
              value={form.protocolo_status}
              onValueChange={(v) => set({ protocolo_status: v })}
            >
              <SelectTrigger id="gfat-protocolo-status" className={SELECT_TRIGGER}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_PROTOCOLO.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Campo>
          <Campo id="gfat-protocolo-aberto" label="Aberto em">
            <input
              id="gfat-protocolo-aberto"
              type="date"
              className={INPUT}
              value={form.protocolo_aberto_em}
              onChange={(e) => set({ protocolo_aberto_em: e.target.value })}
            />
          </Campo>
          <Campo id="gfat-protocolo-obs" label="Observações do protocolo">
            <input
              id="gfat-protocolo-obs"
              className={INPUT}
              value={form.protocolo_observacoes}
              onChange={(e) => set({ protocolo_observacoes: e.target.value })}
            />
          </Campo>
        </div>
      </div>

      {erros.length > 0 && (
        <ul className="space-y-1" data-testid="erros">
          {erros.map((e) => (
            <li key={e} className="text-xs text-red-400">
              ⚠ {e}
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        <button onClick={onSalvar} className={`${BTN} bg-[#3B64CF] text-white hover:bg-[#3357b8]`}>
          <Save className="h-3.5 w-3.5" /> Salvar
        </button>
        <button
          onClick={onCancelar}
          className={`${BTN} border border-white/10 text-white/60 hover:text-white`}
        >
          <X className="h-3.5 w-3.5" /> Cancelar
        </button>
      </div>
    </div>
  );
}

/** Cartão de resumo de uma análise (Retroativo × Projetado). */
function ResumoAnalise({ analise }: { analise: GfatAnalise }) {
  const eco = economiaProjetada(analise);
  const cartoes = [
    {
      rotulo: "Retroativo a recuperar",
      valor: formatarValor(totalRecuperar(analise.ajustes)),
      detalhe: `Diferenças ${formatarValor(totalRetroativo(analise.ajustes))} + correção/juros ${formatarValor(totalCorrecaoJuros(analise.ajustes))}`,
    },
    {
      rotulo: "Economia projetada / mês",
      valor: formatarValor(eco.mensal),
      detalhe: `${eco.percentual.toLocaleString("pt-BR")}% do custo atual médio`,
    },
    {
      rotulo: "Economia projetada / ano",
      valor: formatarValor(eco.anual),
      detalhe: "Economia mensal × 12",
    },
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {cartoes.map((c) => (
        <div key={c.rotulo} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[11px] uppercase tracking-wide text-white/40 mb-1">{c.rotulo}</p>
          <p className="text-base font-semibold text-white">{c.valor}</p>
          <p className="text-[11px] text-white/40 mt-1">{c.detalhe}</p>
        </div>
      ))}
    </div>
  );
}

/** Tabela de ajustes agrupada pelos 7 grupos (+ não classificados). */
function TabelaAjustes({ analise }: { analise: GfatAnalise }) {
  const totais = totaisPorGrupo(analise.ajustes).filter((t) => t.quantidade > 0);
  if (totais.length === 0) {
    return <p className="text-sm text-white/40">Nenhum ajuste lançado nesta análise.</p>;
  }
  return (
    <div className="space-y-3">
      {totais.map((total) => {
        const nome =
          total.grupo === null
            ? "Não classificados"
            : `${total.grupo} — ${GRUPOS_GFAT.find((g) => g.id === total.grupo)?.nome ?? ""}`;
        const ajustes = analise.ajustes.filter((a) => a.grupo === total.grupo);
        return (
          <div key={nome} className="rounded-lg border border-white/10">
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-white/10 bg-white/[0.03]">
              <p className="text-sm font-medium text-white">{nome}</p>
              <span className="ml-auto text-sm text-white/80">
                Subtotal: {formatarValor(total.diferenca)}
              </span>
            </div>
            <div className="divide-y divide-white/5">
              {ajustes.map((a, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="text-sm text-white">{a.descricao}</span>
                  {a.tipo_erro && <span className="text-xs text-white/40">{a.tipo_erro}</span>}
                  <span className="ml-auto text-xs text-white/50">
                    Cobrado {formatarValor(a.valor_cobrado)} × Correto {formatarValor(a.valor_correto)}
                  </span>
                  <span className="text-sm text-white/90">{formatarValor(diferencaAjuste(a))}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Segmento sugerido a partir da classe/subclasse lida da fatura. */
export function GfatTab({ registros, onSalvar, onExcluir, clienteId }: Props) {
  const analisesRegs = registros.filter((r) => ehAnaliseGfat(r.dados));
  const gruposEvolucao = montarEvolucao(analisesRegs.map((r) => analiseDeDados(r.dados)));
  const faturasBase = registros.filter((r) => !ehAnaliseGfat(r.dados));
  const custoSugerido = custoMedioFaturasBase(faturasBase.map((r) => r.dados?.valor));

  const [editando, setEditando] = useState(false);
  const [editId, setEditId] = useState<string | undefined>(undefined);
  const [form, setForm] = useState<AnaliseForm | null>(null);
  const [erros, setErros] = useState<string[]>([]);
  const [expandida, setExpandida] = useState<string | null>(null);
  // Leitura completa da fatura (fase Relatório): viaja com o formulário
  // e é gravada junto da análise — é ela que alimenta o PDF do relatório.
  const [leituraAtual, setLeituraAtual] = useState<FaturaGfat | null>(null);
  // Leitura própria do GFAT: sinais aguardando conferência no formulário
  const [sinais, setSinais] = useState<SinalGfat[]>([]);
  const [lendoFatura, setLendoFatura] = useState(false);
  const [erroLeitura, setErroLeitura] = useState<string | null>(null);
  // Lote (várias faturas): progresso da leitura sequencial, itens em
  // revisão aguardando o "salvar", falhas individuais e salvamento.
  const [progressoLote, setProgressoLote] = useState<{ atual: number; total: number } | null>(null);
  const [lote, setLote] = useState<ItemLote[] | null>(null);
  const [falhasLote, setFalhasLote] = useState<string[]>([]);
  const [salvandoLote, setSalvandoLote] = useState(false);
  const [salvosLote, setSalvosLote] = useState<number | null>(null);
  const inputFaturaRef = useRef<HTMLInputElement>(null);

  function abrirNova() {
    setForm({
      titulo: "",
      segmento: "comercial",
      distribuidora: "",
      uc: "",
      competencias: "",
      custo_atual_medio: custoSugerido !== null ? String(custoSugerido) : "",
      // Corrigido nasce igual ao atual (economia zero): quem lança a
      // análise abaixa o valor se houver economia projetada — sem
      // isso, salvar um diagnóstico sem economia esbarrava no
      // "Custo corrigido é obrigatório" (visto no teste real de
      // 2026-12-13).
      custo_corrigido: custoSugerido !== null ? String(custoSugerido) : "",
      protocolo_numero: "",
      protocolo_status: "Não protocolado",
      protocolo_aberto_em: "",
      protocolo_observacoes: "",
      observacoes: "",
      ajustes: [],
    });
    setErros([]);
    setSinais([]);
    setLeituraAtual(null);
    setEditId(undefined);
    setEditando(true);
  }

  /**
   * "Ler fatura (GFAT)": sobe o arquivo pra rota PRÓPRIA do GFAT, que
   * lê a fatura e roda as regras da base GFAT. Nada é salvo aqui — a
   * leitura só abre o formulário pré-preenchido (ajustes quantificados
   * viram linhas; sinais viram conferências sugeridas) e o usuário
   * confirma antes de salvar.
   */
  /** UMA leitura na rota própria do GFAT (usada pelo fluxo único e pelo lote). */
  async function lerUmaFatura(file: File) {
    const {
      data: { session },
    } = await createClient().auth.getSession();
    const token = session?.access_token;
    if (!token) throw new Error("Sessão expirada. Entre de novo.");
    const fd = new FormData();
    fd.append("arquivo", file);
    const res = await fetch(`/api/clientes/${clienteId}/gfat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(json?.error || "Não consegui ler a fatura — tente de novo.");
    }
    return json as {
      fatura: FaturaGfat;
      ajustes?: unknown;
      sinais?: SinalGfat[];
    };
  }

  async function lerFatura(file: File) {
    if (!clienteId) {
      setErroLeitura("Cliente não identificado — a leitura da fatura não está disponível aqui.");
      return;
    }
    setLendoFatura(true);
    setErroLeitura(null);
    try {
      const json = await lerUmaFatura(file);
      const fatura = json.fatura as FaturaGfat;
      setLeituraAtual(fatura);
      const ajustesLidos = (Array.isArray(json.ajustes) ? json.ajustes : []) as {
        grupo: number | null;
        descricao: string;
        tipo_erro?: string;
        valor_cobrado: number;
        valor_correto: number;
        correcao_juros?: number;
        observacoes?: string;
      }[];
      const custoAtualLido =
        fatura.valor_total !== null && fatura.valor_total !== undefined
          ? String(fatura.valor_total)
          : custoSugerido !== null
            ? String(custoSugerido)
            : "";
      setForm({
        titulo: fatura.competencia
          ? `GFAT — fatura ${fatura.competencia}`
          : "GFAT — leitura de fatura",
        segmento: segmentoDaClasse(fatura.classe_subclasse),
        distribuidora: fatura.distribuidora ?? "",
        uc: fatura.uc ?? "",
        competencias: fatura.competencia ?? "",
        custo_atual_medio: custoAtualLido,
        // Igual ao atual por padrão (economia zero, sem inventar
        // redução): o usuário abaixa se a análise projetar economia.
        // Sem isso, fatura limpa (0 ajustes) não salvava sem digitar
        // o mesmo valor na mão.
        custo_corrigido: custoAtualLido,
        protocolo_numero: "",
        protocolo_status: "Não protocolado",
        protocolo_aberto_em: "",
        protocolo_observacoes: "",
        observacoes: "",
        ajustes: ajustesLidos.map((a) => ({
          grupo: a.grupo === null || a.grupo === undefined ? "nc" : String(a.grupo),
          descricao: a.descricao ?? "",
          tipo_erro: a.tipo_erro ?? "",
          valor_cobrado: String(a.valor_cobrado ?? ""),
          valor_correto: String(a.valor_correto ?? ""),
          correcao_juros:
            a.correcao_juros !== undefined && a.correcao_juros !== null
              ? String(a.correcao_juros)
              : "",
          observacoes: a.observacoes ?? "",
        })),
      });
      setSinais(Array.isArray(json.sinais) ? (json.sinais as SinalGfat[]) : []);
      setErros([]);
      setEditId(undefined);
      setEditando(true);
    } catch (e) {
      setErroLeitura(
        (e as Error)?.message ||
          "Não consegui ler a fatura. Você pode criar a análise manualmente."
      );
    } finally {
      setLendoFatura(false);
    }
  }

  /**
   * Lote: lê vários arquivos em sequência (um POST por arquivo na
   * mesma rota), classifica contra o que já está salvo e abre a
   * revisão — nada é salvo até o "Salvar selecionadas".
   */
  async function lerLote(files: File[]) {
    if (!clienteId) {
      setErroLeitura("Cliente não identificado — a leitura da fatura não está disponível aqui.");
      return;
    }
    setErroLeitura(null);
    setSalvosLote(null);
    setFalhasLote([]);
    setLote(null);
    const lidos: { fatura: FaturaGfat; ajustes: AjusteGfat[] }[] = [];
    const falhas: string[] = [];
    for (let i = 0; i < files.length; i++) {
      setProgressoLote({ atual: i + 1, total: files.length });
      try {
        const json = await lerUmaFatura(files[i]);
        const ajustes = (Array.isArray(json.ajustes) ? json.ajustes : []) as AjusteGfat[];
        lidos.push({ fatura: json.fatura, ajustes });
      } catch (e) {
        falhas.push(`${files[i].name}: ${(e as Error)?.message || "não consegui ler"}`);
      }
    }
    setProgressoLote(null);
    setFalhasLote(falhas);
    if (lidos.length > 0) {
      const existentes = analisesRegs.map((r) => analiseDeDados(r.dados));
      setLote(classificarLote(lidos, existentes));
    } else if (falhas.length > 0) {
      setErroLeitura("Nenhuma fatura do lote pôde ser lida.");
    }
  }

  function alternarItemLote(indice: number) {
    setLote((atual) =>
      atual
        ? atual.map((item, i) => (i === indice ? { ...item, selecionado: !item.selecionado } : item))
        : atual,
    );
  }

  /** Salva as análises selecionadas do lote, uma por mês. */
  async function salvarLote() {
    if (!lote) return;
    setSalvandoLote(true);
    let salvos = 0;
    try {
      for (const item of lote) {
        if (!item.selecionado) continue;
        const analise = montarAnaliseDeLeitura(item.fatura, item.ajustes);
        await onSalvar(dadosDeAnalise(analise));
        salvos++;
      }
      setSalvosLote(salvos);
      setLote(null);
    } finally {
      setSalvandoLote(false);
    }
  }

  function usarSinal(indice: number) {
    const sinal = sinais[indice];
    if (!sinal || !form) return;
    setForm({
      ...form,
      ajustes: [
        ...form.ajustes,
        {
          ...AJUSTE_VAZIO,
          grupo: sinal.grupo === null ? "nc" : String(sinal.grupo),
          descricao: sinal.titulo,
          observacoes: sinal.descricao,
        },
      ],
    });
    setSinais(sinais.filter((_, j) => j !== indice));
  }

  function descartarSinal(indice: number) {
    setSinais(sinais.filter((_, j) => j !== indice));
  }

  function abrirEditar(reg: LinhaRegistro) {
    const analise = analiseDeDados(reg.dados);
    setForm(formDeAnalise(analise));
    setLeituraAtual(analise.leitura ?? null);
    setErros([]);
    setSinais([]);
    setEditId(reg.id);
    setEditando(true);
  }

  async function salvar() {
    if (!form) return;
    const bruto = brutoDoForm(form);
    const errs = validarGfat(bruto);
    if (errs.length > 0) {
      setErros(errs);
      return;
    }
    const analise = normalizarGfat(bruto);
    if (leituraAtual) analise.leitura = leituraAtual;
    await onSalvar(dadosDeAnalise(analise), editId);
    setEditando(false);
    setErros([]);
  }

  /** Baixa o relatório de gestão em PDF (análises com leitura salva). */
  function baixarRelatorio(reg: LinhaRegistro) {
    const analise = analiseDeDados(reg.dados);
    if (!analise.leitura) return;
    const rel = montarRelatorio(analise, analise.leitura);
    const doc = gerarRelatorioPdf(rel);
    const comp = analise.leitura.competencia ?? analise.competencias[0] ?? "fatura";
    doc.save(`relatorio-gfat-${comp}.pdf`);
  }

  if (editando && form) {
    return (
      <FormAnalise
        form={form}
        setForm={setForm}
        erros={erros}
        onSalvar={salvar}
        onCancelar={() => setEditando(false)}
        sinais={sinais}
        onUsarSinal={usarSinal}
        onDescartarSinal={descartarSinal}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-white/60">
            GFAT — o resultado financeiro da auditoria: quanto recuperar (retroativo) e quanto
            economizar daqui pra frente (projetado).
          </p>
          <button
            onClick={abrirNova}
            className={`${BTN} ml-auto bg-[#3B64CF] text-white hover:bg-[#3357b8]`}
          >
            <Plus className="h-4 w-4" /> Nova análise
          </button>
          {clienteId && (
            <>
              <input
                ref={inputFaturaRef}
                type="file"
                multiple
                accept="image/*,application/pdf"
                className="hidden"
                aria-label="Arquivo da fatura para leitura GFAT"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length === 1) void lerFatura(files[0]);
                  else if (files.length > 1) void lerLote(files);
                }}
              />
              <button
                onClick={() => inputFaturaRef.current?.click()}
                disabled={lendoFatura || progressoLote !== null}
                className={`${BTN} border border-white/10 text-white/80 hover:text-white disabled:opacity-50`}
              >
                <FileSearch className="h-4 w-4" />{" "}
                {progressoLote
                  ? `Lendo faturas ${progressoLote.atual} de ${progressoLote.total}...`
                  : lendoFatura
                    ? "Lendo fatura..."
                    : "Ler fatura(s) (GFAT)"}
              </button>
            </>
          )}
        </div>
        {erroLeitura && (
          <p className="text-sm text-red-400">
            {erroLeitura} A criação manual continua disponível em "Nova análise".
          </p>
        )}

        {salvosLote !== null && (
          <p className="text-sm text-emerald-400">
            Lote salvo: {salvosLote} {salvosLote === 1 ? "análise criada" : "análises criadas"}, uma
            por mês. Cada card tem seu relatório para baixar.
          </p>
        )}
        {falhasLote.length > 0 && (
          <div className="rounded-lg border border-red-400/20 bg-red-400/5 p-3">
            <p className="text-sm text-red-300">
              {falhasLote.length} arquivo(s) do lote não puderam ser lidos:
            </p>
            <ul className="mt-1 list-disc pl-5 text-xs text-red-300/80">
              {falhasLote.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </div>
        )}

        {lote && (
          <div className="rounded-xl border border-[#3B64CF]/40 bg-[#3B64CF]/5 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-white">
                Revisão do lote — {lote.length} fatura(s) lida(s), uma análise por mês
              </p>
              <div className="ml-auto flex gap-2">
                <button
                  onClick={() => void salvarLote()}
                  disabled={salvandoLote || lote.every((i) => !i.selecionado)}
                  className={`${BTN} bg-[#3B64CF] text-white hover:bg-[#3357b8] disabled:opacity-50`}
                >
                  <Save className="h-3.5 w-3.5" />{" "}
                  {salvandoLote
                    ? "Salvando..."
                    : `Salvar selecionadas (${lote.filter((i) => i.selecionado).length})`}
                </button>
                <button
                  onClick={() => setLote(null)}
                  disabled={salvandoLote}
                  className={`${BTN} border border-white/10 text-white/70 hover:text-white disabled:opacity-50`}
                >
                  <X className="h-3.5 w-3.5" /> Descartar lote
                </button>
              </div>
            </div>
            <ul className="space-y-2">
              {lote.map((item, i) => (
                <li
                  key={i}
                  className="flex flex-wrap items-start gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2"
                >
                  <input
                    type="checkbox"
                    checked={item.selecionado}
                    onChange={() => alternarItemLote(i)}
                    className="mt-1 h-4 w-4 accent-[#3B64CF]"
                    aria-label={`Salvar fatura ${item.fatura.competencia ?? i + 1}`}
                  />
                  <div className="min-w-0">
                    <p className="text-sm text-white">
                      {item.fatura.competencia
                        ? formatarCompetencia(item.fatura.competencia)
                        : "Competência não identificada"}
                      {item.fatura.uc ? ` · UC ${item.fatura.uc}` : ""}
                      {item.fatura.valor_total !== null
                        ? ` · ${formatarValor(item.fatura.valor_total)}`
                        : ""}
                      {item.ajustes.length > 0
                        ? ` · ${item.ajustes.length} ajuste(s)`
                        : " · sem ajustes"}
                    </p>
                    {item.avisos.map((a, j) => (
                      <p key={j} className="text-xs text-amber-300">
                        {a}
                      </p>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {gruposEvolucao.map((grupo) => (
          <div
            key={grupo.uc}
            className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-2"
          >
            <p className="text-sm font-medium text-white">
              Evolução mensal — UC {grupo.uc}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-white/70">
                <thead>
                  <tr className="border-b border-white/10 text-white/50">
                    <th className="py-1 pr-3 font-medium">Mês</th>
                    <th className="py-1 pr-3 font-medium">Consumo</th>
                    <th className="py-1 pr-3 font-medium">Total</th>
                    <th className="py-1 pr-3 font-medium">Compensação</th>
                    <th className="py-1 pr-3 font-medium">Saldo créditos</th>
                    <th className="py-1 pr-3 font-medium">Juros+multa</th>
                    <th className="py-1 font-medium">A recuperar</th>
                  </tr>
                </thead>
                <tbody>
                  {grupo.linhas.map((l) => (
                    <tr key={l.competencia} className="border-b border-white/5">
                      <td className="py-1 pr-3 text-white">{formatarCompetencia(l.competencia)}</td>
                      <td className="py-1 pr-3">
                        {l.consumo_kwh !== null
                          ? `${l.consumo_kwh.toLocaleString("pt-BR")} kWh`
                          : "—"}
                      </td>
                      <td className="py-1 pr-3">
                        {l.valor_total !== null ? formatarValor(l.valor_total) : "—"}
                      </td>
                      <td className="py-1 pr-3">
                        {l.compensacao_pct !== null
                          ? `${l.compensacao_pct.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`
                          : "—"}
                      </td>
                      <td className="py-1 pr-3">
                        {l.saldo_creditos_kwh !== null
                          ? `${l.saldo_creditos_kwh.toLocaleString("pt-BR")} kWh`
                          : "—"}
                      </td>
                      <td className="py-1 pr-3">
                        {l.juros_multa !== null && l.juros_multa > 0
                          ? formatarValor(l.juros_multa)
                          : "—"}
                      </td>
                      <td className="py-1">
                        {l.retroativo > 0 ? formatarValor(l.retroativo) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}

        {analisesRegs.length === 0 ? (
          <p className="text-sm text-white/40 py-6 text-center">
            Nenhuma análise GFAT ainda. Crie a primeira análise consolidando as faturas do cliente.
          </p>
        ) : (
          analisesRegs.map((reg) => {
            const analise = analiseDeDados(reg.dados);
            const aberta = expandida === reg.id;
            return (
              <div
                key={reg.id}
                className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-white">{analise.titulo}</p>
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/60">
                    {buscarSegmento(analise.segmento).rotulo}
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/60">
                    Protocolo: {analise.protocolo.status}
                    {analise.protocolo.numero ? ` ${analise.protocolo.numero}` : ""}
                  </span>
                  <div className="ml-auto flex gap-2">
                    <button
                      onClick={() => setExpandida(aberta ? null : reg.id)}
                      className={`${BTN} border border-white/10 text-white/70 hover:text-white`}
                    >
                      {aberta ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}{" "}
                      Ajustes
                    </button>
                    {analise.leitura && (
                      <button
                        onClick={() => baixarRelatorio(reg)}
                        className={`${BTN} border border-white/10 text-white/70 hover:text-white`}
                      >
                        <FileDown className="h-3.5 w-3.5" /> Baixar relatório
                      </button>
                    )}
                    <button
                      onClick={() => abrirEditar(reg)}
                      className={`${BTN} border border-white/10 text-white/70 hover:text-white`}
                    >
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </button>
                    <button
                      onClick={() => onExcluir(reg.id)}
                      className={`${BTN} border border-white/10 text-red-400/70 hover:text-red-400`}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Excluir
                    </button>
                  </div>
                </div>
                {(analise.distribuidora || analise.uc || analise.competencias.length > 0) && (
                  <p className="text-xs text-white/50">
                    {[
                      analise.distribuidora,
                      analise.uc ? `UC ${analise.uc}` : "",
                      analise.competencias.length > 0
                        ? `Competências: ${analise.competencias
                            .map((c) => formatarCompetencia(c))
                            .join(", ")}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                <ResumoAnalise analise={analise} />
                {aberta && <TabelaAjustes analise={analise} />}
              </div>
            );
          })
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-white">Faturas base</p>
        <p className="text-xs text-white/40">
          Registros lançados nesta aba (inclusive os que caem automaticamente da fatura anexada na
          ficha). Somente leitura aqui — nada é apagado nem alterado
          {custoSugerido !== null
            ? `; a média delas (${formatarValor(custoSugerido)}) pré-preenche o custo atual médio de uma análise nova.`
            : "."}
        </p>
        {faturasBase.length === 0 ? (
          <p className="text-sm text-white/40">Nenhuma fatura base registrada.</p>
        ) : (
          <div className="space-y-2">
            {faturasBase.map((reg) => (
              <div
                key={reg.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
              >
                <span className="text-sm font-medium text-white">
                  {formatarCompetencia(reg.dados?.competencia)}
                </span>
                <span className="text-sm text-white/80">{formatarValor(reg.dados?.valor)}</span>
                {reg.dados?.consumo_kwh !== null && reg.dados?.consumo_kwh !== undefined && (
                  <span className="text-xs text-white/50">{String(reg.dados.consumo_kwh)} kWh</span>
                )}
                {Boolean(reg.dados?.situacao) && (
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/60">
                    {String(reg.dados.situacao)}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
