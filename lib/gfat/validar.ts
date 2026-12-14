/**
 * Normalização e validação de uma análise GFAT — padrão da casa
 * (mesmo espírito de normalizarLinha/validarLinha em
 * lib/clientes/linhas.ts): puro, erros em pt-BR, a UI valida antes de
 * salvar e a página grava `dados` direto no Supabase.
 *
 * Modelo de dados no registro (cliente_pasta_linhas.dados):
 *   { formato: "gfat", titulo, segmento, distribuidora?, uc?,
 *     competencias: ["2026-10"], custo_atual_medio, custo_corrigido,
 *     ajustes: [...], protocolo: { numero?, status, aberto_em?,
 *     observacoes? }, observacoes? }
 * Registros SEM formato "gfat" são as faturas base legadas — esta lib
 * nunca os interpreta como análise.
 */
import { ehSegmentoGfat } from "./catalogo";
import {
  STATUS_PROTOCOLO,
  type AjusteGfat,
  type GfatAnalise,
  type GrupoAjuste,
  type StatusProtocolo,
} from "./tipos";

/** Número brasileiro ("1.234,56", "R$ 89,90") ou number → number|null. */
export function paraNumeroGfat(valor: unknown): number | null {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  const bruto = String(valor ?? "").trim();
  if (!bruto) return null;
  let limpo = bruto.replace(/[R$\s]/g, "");
  if (limpo.includes(",")) {
    limpo = limpo.replace(/\./g, "").replace(",", ".");
  }
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

function texto(valor: unknown): string {
  return String(valor ?? "").trim();
}

function grupoValido(valor: unknown): GrupoAjuste | undefined {
  if (valor === null || valor === undefined || valor === "" || valor === "nc") return null;
  const n = Number(valor);
  if (Number.isInteger(n) && n >= 1 && n <= 7) return n as GrupoAjuste;
  return undefined; // inválido (diferente de "não classificado")
}

function normalizarAjuste(bruto: Record<string, unknown>): AjusteGfat {
  const grupo = grupoValido(bruto.grupo);
  const ajuste: AjusteGfat = {
    // grupo inválido cai como não classificado no dado normalizado,
    // mas validarGfat acusa o erro a partir do bruto — ver validarAjuste.
    grupo: grupo === undefined ? null : grupo,
    descricao: texto(bruto.descricao),
    valor_cobrado: paraNumeroGfat(bruto.valor_cobrado) ?? 0,
    valor_correto: paraNumeroGfat(bruto.valor_correto) ?? 0,
  };
  const tipoErro = texto(bruto.tipo_erro);
  if (tipoErro) ajuste.tipo_erro = tipoErro;
  const correcao = paraNumeroGfat(bruto.correcao_juros);
  if (correcao !== null) ajuste.correcao_juros = correcao;
  const obs = texto(bruto.observacoes);
  if (obs) ajuste.observacoes = obs;
  return ajuste;
}

/** Monta a análise normalizada a partir de um objeto bruto (form ou banco). */
export function normalizarGfat(bruto: Record<string, unknown>): GfatAnalise {
  const protocoloBruto =
    bruto.protocolo && typeof bruto.protocolo === "object"
      ? (bruto.protocolo as Record<string, unknown>)
      : {};
  const statusBruto = texto(protocoloBruto.status);
  const status: StatusProtocolo = (STATUS_PROTOCOLO as readonly string[]).includes(statusBruto)
    ? (statusBruto as StatusProtocolo)
    : "Não protocolado";

  const competenciasBrutas = Array.isArray(bruto.competencias)
    ? bruto.competencias
    : typeof bruto.competencias === "string"
      ? bruto.competencias.split(",")
      : [];
  const competencias = competenciasBrutas.map((c) => texto(c)).filter(Boolean);

  const ajustesBrutos = Array.isArray(bruto.ajustes) ? bruto.ajustes : [];

  const analise: GfatAnalise = {
    titulo: texto(bruto.titulo),
    segmento: ehSegmentoGfat(bruto.segmento) ? bruto.segmento : "comercial",
    competencias,
    custo_atual_medio: paraNumeroGfat(bruto.custo_atual_medio) ?? 0,
    custo_corrigido: paraNumeroGfat(bruto.custo_corrigido) ?? 0,
    ajustes: ajustesBrutos
      .filter((a) => a && typeof a === "object")
      .map((a) => normalizarAjuste(a as Record<string, unknown>)),
    protocolo: { status },
  };
  const distribuidora = texto(bruto.distribuidora);
  if (distribuidora) analise.distribuidora = distribuidora;
  const uc = texto(bruto.uc);
  if (uc) analise.uc = uc;
  const obs = texto(bruto.observacoes);
  if (obs) analise.observacoes = obs;

  const numero = texto(protocoloBruto.numero);
  if (numero) analise.protocolo.numero = numero;
  const abertoEm = texto(protocoloBruto.aberto_em);
  if (abertoEm) analise.protocolo.aberto_em = abertoEm;
  const obsProtocolo = texto(protocoloBruto.observacoes);
  if (obsProtocolo) analise.protocolo.observacoes = obsProtocolo;

  // Leitura da fatura (fase Relatório): preserva o objeto como veio —
  // quem produz é o parser do GFAT; aqui só não perdemos o campo.
  if (bruto.leitura && typeof bruto.leitura === "object") {
    analise.leitura = bruto.leitura as GfatAnalise["leitura"];
  }

  return analise;
}

function validarAjuste(bruto: Record<string, unknown>, indice: number, erros: string[]): void {
  const rotulo = `Ajuste ${indice + 1}`;
  if (grupoValido(bruto.grupo) === undefined) {
    erros.push(`${rotulo}: grupo inválido (use um dos 7 grupos ou "não classificado").`);
  }
  if (!texto(bruto.descricao)) erros.push(`${rotulo}: descrição é obrigatória.`);
  const cobrado = paraNumeroGfat(bruto.valor_cobrado);
  if (cobrado === null) erros.push(`${rotulo}: valor cobrado é obrigatório.`);
  else if (cobrado < 0) erros.push(`${rotulo}: valor cobrado não pode ser negativo.`);
  const correto = paraNumeroGfat(bruto.valor_correto);
  if (correto === null) erros.push(`${rotulo}: valor correto é obrigatório.`);
  else if (correto < 0) erros.push(`${rotulo}: valor correto não pode ser negativo.`);
  const correcao = paraNumeroGfat(bruto.correcao_juros);
  if (correcao !== null && correcao < 0) {
    erros.push(`${rotulo}: correção/juros não pode ser negativo.`);
  }
}

/** Valida o objeto bruto (form) e devolve os erros em pt-BR. */
export function validarGfat(bruto: Record<string, unknown>): string[] {
  const erros: string[] = [];
  if (!texto(bruto.titulo)) erros.push("Título da análise é obrigatório.");
  if (!ehSegmentoGfat(bruto.segmento)) erros.push("Segmento inválido.");

  const atual = paraNumeroGfat(bruto.custo_atual_medio);
  if (atual === null) erros.push("Custo atual médio é obrigatório.");
  else if (atual < 0) erros.push("Custo atual médio não pode ser negativo.");
  const corrigido = paraNumeroGfat(bruto.custo_corrigido);
  if (corrigido === null) erros.push("Custo corrigido é obrigatório.");
  else if (corrigido < 0) erros.push("Custo corrigido não pode ser negativo.");
  if (atual !== null && corrigido !== null && corrigido > atual) {
    erros.push("Custo corrigido não pode ser maior que o custo atual médio.");
  }

  const protocoloBruto =
    bruto.protocolo && typeof bruto.protocolo === "object"
      ? (bruto.protocolo as Record<string, unknown>)
      : {};
  const status = texto(protocoloBruto.status);
  if (status && !(STATUS_PROTOCOLO as readonly string[]).includes(status)) {
    erros.push("Status do protocolo inválido.");
  }

  const ajustesBrutos = Array.isArray(bruto.ajustes) ? bruto.ajustes : [];
  ajustesBrutos.forEach((a, i) => {
    if (a && typeof a === "object") validarAjuste(a as Record<string, unknown>, i, erros);
  });

  return erros;
}

/** O registro é uma análise GFAT (e não uma fatura base legada)? */
export function ehAnaliseGfat(dados: Record<string, unknown> | null | undefined): boolean {
  return !!dados && dados.formato === "gfat";
}

/** Serializa a análise para gravar em cliente_pasta_linhas.dados. */
export function dadosDeAnalise(analise: GfatAnalise): Record<string, unknown> {
  return {
    formato: "gfat",
    titulo: analise.titulo,
    segmento: analise.segmento,
    distribuidora: analise.distribuidora ?? "",
    uc: analise.uc ?? "",
    competencias: analise.competencias,
    custo_atual_medio: analise.custo_atual_medio,
    custo_corrigido: analise.custo_corrigido,
    ajustes: analise.ajustes,
    protocolo: analise.protocolo,
    observacoes: analise.observacoes ?? "",
    ...(analise.leitura ? { leitura: analise.leitura } : {}),
  };
}

/** Lê uma análise a partir dos dados gravados do registro. */
export function analiseDeDados(dados: Record<string, unknown>): GfatAnalise {
  return normalizarGfat(dados);
}
