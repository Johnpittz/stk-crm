/**
 * Motor de GESTÃO do GFAT (fase Relatório, 2026-12-13) — determinístico.
 *
 * A IA só LÊ a fatura (lib/gfat/fatura). Todos os índices deste módulo
 * são calculados por código, com fórmula explícita, a partir dos
 * campos lidos — é o que garante que o nosso relatório bata com o
 * relatório manual de referência (a memória de cálculo dela é a
 * especificação). Campo que falta → índice null, nunca chute.
 */
import type { FaturaGfat, ItemFatura } from "./fatura";

export interface LinhaMemoria {
  calculo: string;
  formula: string;
  resultado: string;
}

export interface GestaoFatura {
  /** Há base mínima (consumo + total) para qualquer índice. */
  tem_dados: boolean;
  consumo_dia_kwh: number | null;
  potencia_media_kw: number | null;
  /** Soma das linhas de fornecimento (injeção entra negativa). */
  subtotal_fornecimento: number | null;
  /** Soma de TODOS os itens financeiros. */
  total_financeiros: number | null;
  /** Só juros + multa (o "vazamento" clássico por atraso). */
  juros_multa: number | null;
  fornecimento_mais_ip: number | null;
  composicao: {
    fornecimento_pct: number;
    ip_pct: number;
    financeiros_pct: number;
  } | null;
  custo_efetivo_kwh: number | null;
  custo_sem_financeiros_kwh: number | null;
  /** Juros+multa ÷ (fornecimento + IP), em %. */
  financeiros_sobre_energia_pct: number | null;
  tarifa_cheia: number | null;
  tarifa_scee: number | null;
  credito_vs_cheia_pct: number | null;
  bandeiras_unitario: number | null;
  // SCEE / GD
  compensacao_pct: number | null;
  nao_compensado_kwh: number | null;
  excedente_sobre_consumo_pct: number | null;
  saldo_sobre_consumo_pct: number | null;
  saldo_dias: number | null;
  rateio_minimo_pct: number | null;
  geracao_minima_kwh: number | null;
  margem_geracao_kwh: number | null;
  saldo_valor_min: number | null;
  saldo_valor_max: number | null;
  // Contrafactual sem GD
  contrafactual_sem_gd: number | null;
  economia_gd: number | null;
  economia_gd_pct: number | null;
  memoria: LinhaMemoria[];
}

const n = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function acharItem(itens: ItemFatura[], ...trechos: string[]): ItemFatura | null {
  for (const item of itens) {
    const d = norm(item.descricao);
    if (trechos.every((t) => d.includes(t))) return item;
  }
  return null;
}

function fmt(v: number, casas = 2): string {
  return v.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
}

export function analisarGestao(f: FaturaGfat): GestaoFatura {
  const memoria: LinhaMemoria[] = [];
  const consumo = f.consumo_total_kwh;
  const dias = f.dias_periodo;
  const total = f.valor_total;
  const ip = f.valor_iluminacao_publica ?? 0;
  const tem_dados = n(consumo) && consumo > 0 && n(total);

  const consumo_dia = tem_dados && n(dias) && dias > 0 ? consumo / dias : null;
  if (consumo_dia !== null) {
    memoria.push({
      calculo: "Consumo médio diário",
      formula: `${fmt(consumo!)} ÷ ${dias}`,
      resultado: `${fmt(consumo_dia)} kWh/dia`,
    });
  }
  const potencia_media = consumo_dia !== null ? consumo_dia / 24 : null;
  if (potencia_media !== null) {
    memoria.push({
      calculo: "Potência média equivalente",
      formula: `${fmt(consumo_dia!)} ÷ 24 h`,
      resultado: `${fmt(potencia_media)} kW`,
    });
  }

  const subtotal_fornecimento =
    f.itens_fatura.length > 0
      ? f.itens_fatura.reduce((s, i) => s + i.valor, 0)
      : null;
  const total_financeiros =
    f.itens_financeiros.length > 0
      ? f.itens_financeiros.reduce((s, i) => s + i.valor, 0)
      : null;
  const juros_multa =
    f.itens_financeiros.length > 0
      ? f.itens_financeiros
          .filter((i) => /juro|multa/i.test(i.descricao))
          .reduce((s, i) => s + i.valor, 0)
      : null;
  const fornecimento_mais_ip =
    subtotal_fornecimento !== null ? subtotal_fornecimento + ip : null;

  const composicao =
    subtotal_fornecimento !== null && n(total) && total > 0
      ? {
          fornecimento_pct: (subtotal_fornecimento / total) * 100,
          ip_pct: (ip / total) * 100,
          financeiros_pct: ((total_financeiros ?? 0) / total) * 100,
        }
      : null;
  if (composicao && subtotal_fornecimento !== null) {
    memoria.push({
      calculo: "Composição do total",
      formula: `${fmt(subtotal_fornecimento)} / ${fmt(ip)} / ${fmt(total_financeiros ?? 0)} ÷ ${fmt(total!)}`,
      resultado: `${fmt(composicao.fornecimento_pct)}% / ${fmt(composicao.ip_pct)}% / ${fmt(composicao.financeiros_pct)}%`,
    });
  }

  const custo_efetivo = tem_dados ? total / consumo : null;
  if (custo_efetivo !== null) {
    memoria.push({
      calculo: "Custo efetivo na distribuidora",
      formula: `${fmt(total!)} ÷ ${fmt(consumo!)}`,
      resultado: `R$ ${fmt(custo_efetivo, 5)}/kWh`,
    });
  }
  const custo_sem_financeiros =
    fornecimento_mais_ip !== null && n(consumo) && consumo > 0
      ? fornecimento_mais_ip / consumo
      : null;
  if (custo_sem_financeiros !== null) {
    memoria.push({
      calculo: "Custo sem itens financeiros",
      formula: `${fmt(fornecimento_mais_ip!)} ÷ ${fmt(consumo!)}`,
      resultado: `R$ ${fmt(custo_sem_financeiros, 5)}/kWh`,
    });
  }
  const financeiros_sobre_energia =
    juros_multa !== null && fornecimento_mais_ip !== null && fornecimento_mais_ip > 0
      ? (juros_multa / fornecimento_mais_ip) * 100
      : null;
  if (financeiros_sobre_energia !== null) {
    memoria.push({
      calculo: "Juros+multa sobre a energia do mês",
      formula: `${fmt(juros_multa!)} ÷ ${fmt(fornecimento_mais_ip!)}`,
      resultado: `${fmt(financeiros_sobre_energia)}%`,
    });
  }

  // Tarifas a partir das próprias linhas da fatura.
  const itemNaoCompensado = acharItem(f.itens_fatura, "consumo", "nao compensado") ??
    acharItem(f.itens_fatura, "consumo", "não compensado");
  const itemConsumoPuro =
    itemNaoCompensado ??
    f.itens_fatura.find((i) => {
      const d = norm(i.descricao);
      return d.includes("consumo") && !d.includes("scee") && !d.includes("bandeira");
    }) ??
    null;
  const tarifa_cheia = itemConsumoPuro?.preco_unitario ?? null;
  const itemScee = f.itens_fatura.find((i) => {
    const d = norm(i.descricao);
    return d.includes("consumo scee") || (d.includes("scee") && !d.includes("injet") && !d.includes("injec"));
  });
  const tarifa_scee = itemScee?.preco_unitario ?? null;
  const itensBandeira = f.itens_fatura.filter((i) => norm(i.descricao).includes("bandeira"));
  const bandeiras_unitario =
    itensBandeira.length > 0
      ? itensBandeira.reduce((s, i) => s + (i.preco_unitario ?? 0), 0)
      : null;
  const credito_vs_cheia =
    tarifa_scee !== null && tarifa_cheia !== null && tarifa_cheia > 0
      ? (tarifa_scee / tarifa_cheia) * 100
      : null;
  if (credito_vs_cheia !== null) {
    memoria.push({
      calculo: "Crédito SCEE × tarifa cheia",
      formula: `${fmt(tarifa_scee!, 6)} ÷ ${fmt(tarifa_cheia!, 6)}`,
      resultado: `${fmt(credito_vs_cheia)}%`,
    });
  }

  // SCEE / GD
  const compensada = f.energia_compensada_kwh;
  const temGd = n(compensada) && compensada > 0 && n(consumo) && consumo > 0;
  const compensacao_pct = temGd ? (compensada / consumo) * 100 : null;
  if (compensacao_pct !== null) {
    memoria.push({
      calculo: "Compensação do consumo",
      formula: `${fmt(compensada!)} ÷ ${fmt(consumo!)}`,
      resultado: `${fmt(compensacao_pct)}%`,
    });
  }
  const nao_compensado = temGd ? consumo - compensada : null;
  const excedente = f.excedente_recebido_kwh;
  const excedente_sobre_consumo =
    temGd && n(excedente) ? (excedente / consumo) * 100 : null;
  const saldo = f.saldo_creditos_kwh;
  const saldo_sobre_consumo = temGd && n(saldo) ? (saldo / consumo) * 100 : null;
  if (saldo_sobre_consumo !== null) {
    memoria.push({
      calculo: "Saldo de créditos sobre o consumo",
      formula: `${fmt(saldo!)} ÷ ${fmt(consumo!)}`,
      resultado: `${fmt(saldo_sobre_consumo)}%`,
    });
  }
  const saldo_dias =
    temGd && n(saldo) && consumo_dia !== null && consumo_dia > 0
      ? saldo / consumo_dia
      : null;
  const geracao = f.geracao_ciclo_kwh;
  const rateio_minimo =
    temGd && n(geracao) && geracao > 0 ? (compensada / geracao) * 100 : null;
  if (rateio_minimo !== null) {
    memoria.push({
      calculo: "Rateio mínimo teórico",
      formula: `${fmt(compensada!)} ÷ ${fmt(geracao!)}`,
      resultado: `${fmt(rateio_minimo)}%`,
    });
  }
  const rateio = f.rateio_percentual;
  const geracao_minima =
    temGd && n(rateio) && rateio > 0 ? compensada / (rateio / 100) : null;
  if (geracao_minima !== null) {
    memoria.push({
      calculo: `Geração mínima ao rateio de ${fmt(rateio!)}%`,
      formula: `${fmt(compensada!)} ÷ ${fmt(rateio! / 100, 2)}`,
      resultado: `${fmt(geracao_minima)} kWh`,
    });
  }
  const margem_geracao =
    geracao_minima !== null && n(geracao) ? geracao - geracao_minima : null;
  if (margem_geracao !== null) {
    memoria.push({
      calculo: "Margem de geração sobre o mínimo",
      formula: `${fmt(geracao!)} − ${fmt(geracao_minima!)}`,
      resultado: `${fmt(margem_geracao)} kWh`,
    });
  }
  const saldo_valor_min = temGd && n(saldo) && tarifa_scee !== null ? saldo * tarifa_scee : null;
  const saldo_valor_max =
    temGd && n(saldo) && tarifa_cheia !== null
      ? saldo * (tarifa_cheia + (bandeiras_unitario ?? 0))
      : null;
  if (saldo_valor_min !== null && saldo_valor_max !== null) {
    memoria.push({
      calculo: "Valor do saldo de créditos (faixa)",
      formula: `${fmt(saldo!)} × ${fmt(tarifa_scee!, 6)} ; ${fmt(saldo!)} × ${fmt(tarifa_cheia! + (bandeiras_unitario ?? 0), 6)}`,
      resultado: `R$ ${fmt(saldo_valor_min)} a R$ ${fmt(saldo_valor_max)}`,
    });
  }

  // Contrafactual sem GD (tarifas do próprio mês, premissas do relatório de referência)
  const contrafactual =
    temGd && tarifa_cheia !== null && n(consumo)
      ? consumo * tarifa_cheia + consumo * (bandeiras_unitario ?? 0) + ip
      : null;
  if (contrafactual !== null) {
    memoria.push({
      calculo: "Contrafactual sem créditos (fornecimento + CIP)",
      formula: `${fmt(consumo!)} × ${fmt(tarifa_cheia!, 6)} + ${fmt(consumo!)} × ${fmt(bandeiras_unitario ?? 0, 6)} + ${fmt(ip)}`,
      resultado: `≈ R$ ${fmt(contrafactual)}`,
    });
  }
  const economia_gd =
    contrafactual !== null && fornecimento_mais_ip !== null
      ? contrafactual - fornecimento_mais_ip
      : null;
  const economia_gd_pct =
    economia_gd !== null && contrafactual !== null && contrafactual > 0
      ? (economia_gd / contrafactual) * 100
      : null;
  if (economia_gd !== null) {
    memoria.push({
      calculo: "Economia tarifária da compensação",
      formula: `${fmt(contrafactual!)} − ${fmt(fornecimento_mais_ip!)}`,
      resultado: `≈ R$ ${fmt(economia_gd)} (${fmt(economia_gd_pct ?? 0)}%)`,
    });
  }

  return {
    tem_dados: !!tem_dados,
    consumo_dia_kwh: consumo_dia,
    potencia_media_kw: potencia_media,
    subtotal_fornecimento: subtotal_fornecimento,
    total_financeiros: total_financeiros,
    juros_multa: juros_multa,
    fornecimento_mais_ip: fornecimento_mais_ip,
    composicao,
    custo_efetivo_kwh: custo_efetivo,
    custo_sem_financeiros_kwh: custo_sem_financeiros,
    financeiros_sobre_energia_pct: financeiros_sobre_energia,
    tarifa_cheia,
    tarifa_scee,
    credito_vs_cheia_pct: credito_vs_cheia,
    bandeiras_unitario: bandeiras_unitario,
    compensacao_pct,
    nao_compensado_kwh: nao_compensado,
    excedente_sobre_consumo_pct: excedente_sobre_consumo,
    saldo_sobre_consumo_pct: saldo_sobre_consumo,
    saldo_dias,
    rateio_minimo_pct: rateio_minimo,
    geracao_minima_kwh: geracao_minima,
    margem_geracao_kwh: margem_geracao,
    saldo_valor_min,
    saldo_valor_max,
    contrafactual_sem_gd: contrafactual,
    economia_gd,
    economia_gd_pct,
    memoria,
  };
}
