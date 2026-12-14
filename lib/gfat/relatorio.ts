/**
 * Relatório GFAT (fase Relatório, 2026-12-13) — modelo do documento.
 *
 * Estrutura e tom seguem o relatório manual de referência da sócia
 * (relatorio-fatura-dezembro-2025.pdf): cabeçalho com KPIs, conclusão
 * em uma frase, identificação, itens, índices, SCEE, tarifas,
 * contrafactual, financeiros, riscos, recomendações, limitações e
 * anexo de memória de cálculo. TODOS os números vêm do motor
 * determinístico (lib/gfat/gestao + calculos) — a IA só leu a fatura.
 *
 * Puro e testável: montarRelatorio devolve seções de texto/tabelas;
 * quem desenha o PDF é lib/gfat/relatorio-pdf.ts.
 */
import type { FaturaGfat } from "./fatura";
import { analisarGestao } from "./gestao";
import { totalRecuperar, economiaProjetada } from "./calculos";
import type { GfatAnalise } from "./tipos";

export interface LinhaTabela {
  celulas: string[];
}

export interface SecaoRelatorio {
  titulo: string;
  paragrafos: string[];
  tabela?: { cabecalho: string[]; linhas: LinhaTabela[] };
}

export interface RelatorioGfat {
  titulo: string;
  subtitulo: string;
  kpis: { rotulo: string; valor: string }[];
  conclusao: string;
  identificacao: { campo: string; detalhe: string }[];
  secoes: SecaoRelatorio[];
  memoria: { calculo: string; formula: string; resultado: string }[];
}

const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number, casas = 2) =>
  v.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
const pct = (v: number) => `${num(v)}%`;

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

export function rotuloCompetencia(comp: string | null | undefined): string {
  if (!comp) return "competência não identificada";
  const m = /^(\d{4})-(\d{2})$/.exec(comp);
  if (!m) return comp;
  const mes = MESES[Number(m[2]) - 1];
  return mes ? `${mes} de ${m[1]}` : comp;
}

export function montarRelatorio(
  analise: GfatAnalise,
  leitura: FaturaGfat,
  clienteNome?: string | null,
): RelatorioGfat {
  const g = analisarGestao(leitura);
  const recuperar = totalRecuperar(analise.ajustes);
  const economia = economiaProjetada(analise);
  const comp = leitura.competencia ?? analise.competencias[0] ?? null;
  const temGd = g.compensacao_pct !== null;
  const temFinanceiros = (g.juros_multa ?? 0) > 0;

  const titulo = `Relatório de análise da fatura de ${rotuloCompetencia(comp)}`;
  const subtitulo = temGd
    ? `Unidade consumidora do Grupo ${leitura.grupo ?? "—"} com compensação por rateio de usina (SCEE) — ${leitura.distribuidora ?? analise.distribuidora ?? ""}`
    : `Unidade consumidora do Grupo ${leitura.grupo ?? "—"} — ${leitura.distribuidora ?? analise.distribuidora ?? ""}`;

  const kpis: RelatorioGfat["kpis"] = [];
  if (temGd) kpis.push({ rotulo: "do consumo compensado por créditos", valor: pct(g.compensacao_pct!) });
  if (leitura.valor_total !== null) {
    kpis.push({ rotulo: "total a pagar da fatura", valor: brl(leitura.valor_total) });
  }
  if (temFinanceiros && g.composicao) {
    kpis.push({
      rotulo: "do total são juros e multa — alerta do mês",
      valor: pct(g.composicao.financeiros_pct),
    });
  }
  if (recuperar > 0) {
    kpis.push({ rotulo: "a recuperar (retroativo identificado)", valor: brl(recuperar) });
  }

  let conclusao: string;
  if (temGd && temFinanceiros) {
    conclusao =
      `Conclusão em uma frase: em ${rotuloCompetencia(comp)} a compensação pela usina foi de ${pct(g.compensacao_pct!)} do consumo` +
      (g.fornecimento_mais_ip !== null ? ` e fornecimento + CIP somaram ${brl(g.fornecimento_mais_ip)}` : "") +
      `, mas o benefício foi parcialmente anulado por ${brl(g.juros_multa!)} de juros e multa` +
      (recuperar > 0
        ? `; a auditoria identificou ainda ${brl(recuperar)} a recuperar da distribuidora.`
        : `; não há indício de erro de cálculo da distribuidora nesta fatura.`);
  } else if (recuperar > 0) {
    conclusao =
      `Conclusão em uma frase: a auditoria identificou ${brl(recuperar)} cobrados a maior nesta fatura` +
      ` (recuperáveis em até 60 meses, REN 1.000), com economia projetada de ${brl(economia.mensal)}/mês após as correções.`;
  } else {
    conclusao =
      `Conclusão em uma frase: a fatura de ${rotuloCompetencia(comp)} é aritmeticamente consistente e não apresenta indício de erro de cálculo da distribuidora` +
      (temGd ? `; a compensação por créditos foi de ${pct(g.compensacao_pct!)} do consumo.` : ".");
  }

  const identificacao: RelatorioGfat["identificacao"] = [
    { campo: "Referência analisada", detalhe: rotuloCompetencia(comp) },
    { campo: "Distribuidora", detalhe: leitura.distribuidora ?? analise.distribuidora ?? "—" },
    { campo: "Unidade consumidora", detalhe: leitura.uc ?? analise.uc ?? "—" },
    { campo: "Titular", detalhe: leitura.titular ?? clienteNome ?? "—" },
    { campo: "Classificação", detalhe: leitura.classe_subclasse ?? "—" },
    {
      campo: "Período de faturamento",
      detalhe: leitura.dias_periodo !== null ? `${leitura.dias_periodo} dias` : "—",
    },
    {
      campo: "Consumo do ciclo",
      detalhe: leitura.consumo_total_kwh !== null ? `${num(leitura.consumo_total_kwh, 0)} kWh` : "—",
    },
    {
      campo: "Finalidade",
      detalhe:
        "Análise técnica de auditoria e gestão da fatura, gerada pelo GFAT (STK CRM) a partir da leitura da fatura e de cálculos determinísticos reproduzidos no anexo.",
    },
  ];
  if (temGd && leitura.uc_geradora) {
    identificacao.splice(3, 0, {
      campo: "UC geradora (SCEE)",
      detalhe: leitura.uc_geradora,
    });
  }

  const secoes: SecaoRelatorio[] = [];

  // ── Itens da fatura ──────────────────────────────────────────────
  if (leitura.itens_fatura.length > 0 || leitura.itens_financeiros.length > 0) {
    const linhas: LinhaTabela[] = leitura.itens_fatura.map((i) => ({
      celulas: [
        i.descricao,
        i.quantidade_kwh !== null ? num(i.quantidade_kwh, 0) : "—",
        i.preco_unitario !== null ? num(i.preco_unitario, 6) : "—",
        brl(i.valor),
      ],
    }));
    if (g.subtotal_fornecimento !== null) {
      linhas.push({ celulas: ["Subtotal de fornecimento", "", "", brl(g.subtotal_fornecimento)] });
    }
    if (leitura.valor_iluminacao_publica !== null) {
      linhas.push({
        celulas: ["Contribuição de iluminação pública (CIP)", "", "", brl(leitura.valor_iluminacao_publica)],
      });
    }
    for (const f of leitura.itens_financeiros) {
      linhas.push({ celulas: [f.descricao, "", "", brl(f.valor)] });
    }
    if (leitura.valor_total !== null) {
      linhas.push({ celulas: ["Total a pagar", "", "", brl(leitura.valor_total)] });
    }
    const paragrafos: string[] = [];
    if (g.composicao) {
      paragrafos.push(
        `Composição do total: fornecimento ${pct(g.composicao.fornecimento_pct)}, CIP ${pct(g.composicao.ip_pct)} e itens financeiros ${pct(g.composicao.financeiros_pct)}.`,
      );
    }
    if (temFinanceiros && g.financeiros_sobre_energia_pct !== null) {
      paragrafos.push(
        `Leitura gerencial: juros e multa de ${brl(g.juros_multa!)} equivalem a ${pct(g.financeiros_sobre_energia_pct)} de todo o custo de energia do mês (fornecimento + CIP${g.fornecimento_mais_ip !== null ? ` = ${brl(g.fornecimento_mais_ip)}` : ""}). Eliminar juros e multa vale, neste perfil de fatura, tanto quanto a própria conta de energia.`,
      );
    }
    secoes.push({
      titulo: "Leitura item a item: para onde foi o total",
      paragrafos,
      tabela: { cabecalho: ["Item", "Qtd (kWh)", "Preço (R$/kWh)", "Valor (R$)"], linhas },
    });
  }

  // ── Painel de índices ────────────────────────────────────────────
  {
    const linhas: LinhaTabela[] = [];
    const add = (indice: string, valor: string | null, leituraTxt: string) => {
      if (valor !== null) linhas.push({ celulas: [indice, valor, leituraTxt] });
    };
    add(
      "Consumo do ciclo",
      leitura.consumo_total_kwh !== null && leitura.dias_periodo !== null
        ? `${num(leitura.consumo_total_kwh, 0)} kWh / ${leitura.dias_periodo} dias`
        : null,
      "Conforme leituras da fatura",
    );
    add("Consumo médio diário", g.consumo_dia_kwh !== null ? `${num(g.consumo_dia_kwh)} kWh/dia` : null, "Consumo ÷ dias do período");
    add("Potência média equivalente", g.potencia_media_kw !== null ? `${num(g.potencia_media_kw)} kW` : null, "Média — não é demanda de pico");
    add("Compensação do consumo", g.compensacao_pct !== null ? pct(g.compensacao_pct) : null, "Créditos utilizados ÷ consumo");
    add(
      "Não compensado",
      g.nao_compensado_kwh !== null && g.compensacao_pct !== null
        ? `${num(g.nao_compensado_kwh, 0)} kWh (${pct(100 - g.compensacao_pct)})`
        : null,
      "Consumo sem cobertura de créditos",
    );
    add("Saldo final / consumo", g.saldo_sobre_consumo_pct !== null ? pct(g.saldo_sobre_consumo_pct) : null, "Reserva de créditos para o próximo ciclo");
    add("Custo efetivo na distribuidora", g.custo_efetivo_kwh !== null ? `R$ ${num(g.custo_efetivo_kwh, 5)}/kWh` : null, "Total ÷ consumo (com itens financeiros)");
    add("Custo sem itens financeiros", g.custo_sem_financeiros_kwh !== null ? `R$ ${num(g.custo_sem_financeiros_kwh, 5)}/kWh` : null, "(Fornecimento + CIP) ÷ consumo");
    if (linhas.length > 0) {
      secoes.push({
        titulo: "Painel de índices",
        paragrafos: [],
        tabela: { cabecalho: ["Índice", "Valor", "Leitura"], linhas },
      });
    }
  }

  // ── SCEE e rateio ────────────────────────────────────────────────
  if (temGd) {
    const linhas: LinhaTabela[] = [];
    const add = (rotulo: string, valor: string | null) => {
      if (valor !== null) linhas.push({ celulas: [rotulo, valor] });
    };
    add("Geração da UC geradora no ciclo", leitura.geracao_ciclo_kwh !== null ? `${num(leitura.geracao_ciclo_kwh)} kWh` : null);
    add("Rateio cadastrado para esta UC", leitura.rateio_percentual !== null ? pct(leitura.rateio_percentual) : null);
    add("Excedente recebido", leitura.excedente_recebido_kwh !== null ? `${num(leitura.excedente_recebido_kwh)} kWh` : null);
    add("Crédito utilizado na fatura", leitura.energia_compensada_kwh !== null ? `${num(leitura.energia_compensada_kwh, 0)} kWh` : null);
    add("Saldo final de créditos", leitura.saldo_creditos_kwh !== null ? `${num(leitura.saldo_creditos_kwh)} kWh` : null);
    add("Rateio mínimo teórico", g.rateio_minimo_pct !== null ? pct(g.rateio_minimo_pct) : null);
    add("Geração mínima ao rateio atual", g.geracao_minima_kwh !== null ? `${num(g.geracao_minima_kwh, 0)} kWh` : null);
    add("Margem de geração sobre o mínimo", g.margem_geracao_kwh !== null ? `${num(g.margem_geracao_kwh, 0)} kWh` : null);
    const paragrafos: string[] = [];
    if (g.saldo_sobre_consumo_pct !== null && g.saldo_sobre_consumo_pct < 10) {
      paragrafos.push(
        `Margem estreita: o saldo de ${leitura.saldo_creditos_kwh !== null ? num(leitura.saldo_creditos_kwh) + " kWh" : "créditos"} é de apenas ${pct(g.saldo_sobre_consumo_pct)} do consumo mensal${g.saldo_dias !== null ? ` (≈ ${num(g.saldo_dias)} dia de consumo)` : ""}. Critério de gestão sugerido (não é regra regulatória): alertar sempre que o saldo projetado ficar abaixo de 10% do consumo médio mensal — neste mês, já estaria em alerta.`,
      );
    }
    if (g.saldo_valor_min !== null && g.saldo_valor_max !== null) {
      paragrafos.push(
        `O saldo tem valor econômico indicativo entre ${brl(g.saldo_valor_min)} (à tarifa SCEE da fatura) e cerca de ${brl(g.saldo_valor_max)} (tarifa cheia + bandeiras do mês), dependente de uso futuro, tarifa e regras de compensação.`,
      );
    }
    secoes.push({
      titulo: "SCEE e rateio: a margem entre o mínimo e a conta cheia",
      paragrafos,
      tabela: { cabecalho: ["Grandeza do ciclo", "Valor"], linhas },
    });
  }

  // ── Tarifas ──────────────────────────────────────────────────────
  if (g.tarifa_cheia !== null || g.tarifa_scee !== null) {
    const paragrafos: string[] = [];
    if (g.credito_vs_cheia_pct !== null) {
      paragrafos.push(
        `O crédito valeu ${pct(g.credito_vs_cheia_pct)} da tarifa cheia — diferença de R$ ${num(g.tarifa_cheia! - g.tarifa_scee!, 6)}/kWh. Sem a memória tarifária da distribuidora, essa diferença não deve ser rotulada como Fio A, Fio B ou qualquer componente específico.`,
      );
    }
    if (leitura.valor_controverso !== null && leitura.valor_controverso > 0) {
      paragrafos.push(
        `Valor controverso judicial de ${brl(leitura.valor_controverso)}: a fatura registra determinação judicial correspondente a tributo calculado sobre o consumo SCEE/injeção. Deve ser tratado como ponto a confirmar com a distribuidora e com assessoria jurídica — não como crédito garantido nem como economia realizada.`,
      );
    }
    secoes.push({
      titulo: "Tarifas, bandeiras e tributos",
      paragrafos,
      tabela: {
        cabecalho: ["Preço", "R$/kWh (com tributos)"],
        linhas: [
          ...(g.tarifa_cheia !== null
            ? [{ celulas: ["Consumo não compensado (tarifa cheia)", num(g.tarifa_cheia, 6)] }]
            : []),
          ...(g.tarifa_scee !== null
            ? [{ celulas: ["Consumo/injeção SCEE (valor do crédito)", num(g.tarifa_scee, 6)] }]
            : []),
          ...(g.bandeiras_unitario !== null
            ? [{ celulas: ["Adicionais de bandeira (soma do mês)", num(g.bandeiras_unitario, 6)] }]
            : []),
        ],
      },
    });
  }

  // ── Contrafactual sem GD ─────────────────────────────────────────
  if (g.contrafactual_sem_gd !== null && g.economia_gd !== null) {
    secoes.push({
      titulo: "Contrafactual sem GD: o tamanho do benefício tarifário",
      paragrafos: [
        `Sem nenhum crédito, às tarifas do próprio mês: ≈ ${brl(g.contrafactual_sem_gd)}. Com o rateio, fornecimento + CIP foram ${g.fornecimento_mais_ip !== null ? brl(g.fornecimento_mais_ip) : "—"} — economia tarifária aproximada de ${brl(g.economia_gd)}${g.economia_gd_pct !== null ? ` (${pct(g.economia_gd_pct)})` : ""}.`,
        "É um contrafactual tarifário, não lucro líquido: exclui investimento, operação, manutenção, seguros e impostos da geração própria, além dos itens financeiros do mês. Serve para dimensionar o valor do crédito nesta UC.",
      ],
      tabela: {
        cabecalho: ["Cenário", "Fornecimento + CIP (R$)"],
        linhas: [
          { celulas: ["Sem créditos, às tarifas do mês", `≈ ${brl(g.contrafactual_sem_gd)}`] },
          { celulas: ["Real, com rateio próprio", g.fornecimento_mais_ip !== null ? brl(g.fornecimento_mais_ip) : "—"] },
          { celulas: ["Economia tarifária aproximada", `≈ ${brl(g.economia_gd)}`] },
        ],
      },
    });
  }

  // ── Auditoria GFAT (ajustes) ─────────────────────────────────────
  {
    const paragrafos: string[] = [];
    if (recuperar > 0) {
      paragrafos.push(
        `A auditoria identificou ${brl(recuperar)} cobrados a maior (soma das diferenças cobrado × correto dos ajustes abaixo), recuperáveis em até 60 meses conforme a REN 1.000. Economia projetada após as correções: ${brl(economia.mensal)}/mês (${brl(economia.anual)}/ano). Protocolo: ${analise.protocolo.status}${analise.protocolo.numero ? ` nº ${analise.protocolo.numero}` : ""}.`,
      );
    } else {
      paragrafos.push(
        "A fatura é aritmeticamente consistente com as regras da base GFAT e não apresenta indício de erro cobrável da distribuidora: retroativo a recuperar de R$ 0,00 nesta análise.",
      );
    }
    secoes.push({
      titulo: "Auditoria GFAT: erros e valores a recuperar",
      paragrafos,
      tabela:
        analise.ajustes.length > 0
          ? {
              cabecalho: ["Ajuste", "Cobrado (R$)", "Correto (R$)", "Diferença (R$)"],
              linhas: analise.ajustes.map((a) => ({
                celulas: [
                  a.descricao,
                  brl(a.valor_cobrado),
                  brl(a.valor_correto),
                  brl(a.valor_cobrado - a.valor_correto + (a.correcao_juros ?? 0)),
                ],
              })),
            }
          : undefined,
    });
  }

  // ── Itens financeiros e risco ────────────────────────────────────
  if (temFinanceiros || leitura.debito_anterior_valor !== null) {
    const paragrafos: string[] = [];
    if (temFinanceiros) {
      paragrafos.push(
        `Juros e multa somaram ${brl(g.juros_multa!)}${g.total_financeiros !== null && g.total_financeiros !== g.juros_multa ? `, dentro de ${brl(g.total_financeiros)} de itens financeiros no total` : ""}. Regularizar débitos e instituir débito automático ou lembretes: neste perfil, um mês de atraso custa o equivalente a uma fatura inteira de energia.`,
      );
    }
    if (leitura.debito_anterior_valor !== null) {
      paragrafos.push(
        `A fatura notifica débito anterior${leitura.debito_anterior_referencia ? ` (${leitura.debito_anterior_referencia})` : ""} de ${brl(leitura.debito_anterior_valor)} ("desconsidere se foi pago"), com risco de suspensão do fornecimento. Verificar o pagamento e conciliar os vencimentos das UCs do cliente num único calendário.`,
      );
    }
    secoes.push({ titulo: "Itens financeiros e risco de suspensão", paragrafos });
  }

  // ── Riscos e sensibilidades ──────────────────────────────────────
  {
    const linhas: LinhaTabela[] = [];
    if (temGd && g.margem_geracao_kwh !== null) {
      linhas.push({
        celulas: [
          `Queda de geração > ${num(g.margem_geracao_kwh, 0)} kWh/ciclo ou alta equivalente de consumo`,
          "Consumo não compensado à tarifa cheia + bandeiras",
        ],
      });
    }
    if (temGd && g.saldo_sobre_consumo_pct !== null && g.saldo_sobre_consumo_pct < 10) {
      linhas.push({
        celulas: [
          `Saldo de créditos baixo (${pct(g.saldo_sobre_consumo_pct)} do consumo)`,
          "Sem colchão para meses de baixa geração ou leitura mais longa",
        ],
      });
    }
    if (temGd && g.economia_gd !== null) {
      linhas.push({
        celulas: [
          "Mudança/retirada do rateio",
          `Perda de ≈ ${brl(g.economia_gd)}/mês de benefício tarifário, se sem substituto equivalente`,
        ],
      });
    }
    if (temFinanceiros) {
      linhas.push({
        celulas: [
          "Atraso de pagamento",
          "Juros/multa da ordem do valor da fatura de energia + risco de suspensão",
        ],
      });
    }
    if (leitura.valor_controverso !== null && leitura.valor_controverso > 0) {
      linhas.push({
        celulas: [
          "Valor controverso judicial em aberto",
          `${brl(leitura.valor_controverso)} — confirmar enquadramento e desfecho com a distribuidora e assessoria jurídica`,
        ],
      });
    }
    if (linhas.length > 0) {
      secoes.push({
        titulo: "Riscos e sensibilidades",
        paragrafos: [],
        tabela: { cabecalho: ["Risco", "Efeito nesta UC"], linhas },
      });
    }
  }

  // ── Recomendações ────────────────────────────────────────────────
  {
    const linhas: LinhaTabela[] = [];
    if (temFinanceiros || leitura.debito_anterior_valor !== null) {
      linhas.push({
        celulas: ["Imediato", "Regularizar débitos e confirmar a correção de juros/multa; ativar débito automático/lembretes", "Juros/multa = R$ 0 nos ciclos seguintes"],
      });
    }
    if (temGd) {
      linhas.push({
        celulas: ["Imediato", `Não alterar o rateio${leitura.rateio_percentual !== null ? ` de ${pct(leitura.rateio_percentual)}` : ""} sem estudo comparativo entre UCs e plano de transição`, "Decisão registrada com valor do crédito por UC"],
      });
      linhas.push({
        celulas: ["Curto prazo", "Monitoramento mensal: geração, consumo, excedente, saldo, percentual e expiração; alerta se saldo projetado < 10% do consumo médio", "Compensação ≥ 99% ou desvio explicado"],
      });
    }
    if (recuperar > 0) {
      linhas.push({
        celulas: ["Imediato", `Protocolar a recuperação de ${brl(recuperar)} junto à distribuidora (REN 1.000, até 60 meses)`, "Protocolo aberto e acompanhado na ficha do cliente"],
      });
    }
    linhas.push({
      celulas: ["Médio prazo", "Diagnóstico de eficiência: perfil horário, refrigeração, climatização, iluminação e standby; simular tarifa branca só com curva de carga real", "kWh/dia e R$/mês economizados, medidos"],
    });
    secoes.push({
      titulo: "Recomendações em plano estruturado",
      paragrafos: [],
      tabela: { cabecalho: ["Horizonte", "Ações", "Entregável / indicador"], linhas },
    });
  }

  // ── Limitações ───────────────────────────────────────────────────
  secoes.push({
    titulo: "Limitações e dados faltantes",
    paragrafos: [
      "Uma fatura não mostra perfil horário, demanda de pico, fator de potência (quando não impresso), qualidade de tensão além dos limites impressos, nem carga instalada. Sem o histórico de faturas, médias e retroativos de demanda são estimativas de conferência, não valores fechados. A decomposição tarifária (TE/TUSD e componentes) exige a memória da distribuidora; este relatório não a estima. Custos da geração própria (investimento, operação, manutenção) não constam da fatura — sem eles, não há custo total da energia nem retorno do investimento.",
    ],
  });

  // ── Conclusão ────────────────────────────────────────────────────
  secoes.push({ titulo: "Conclusão", paragrafos: [conclusao] });

  return {
    titulo,
    subtitulo,
    kpis,
    conclusao,
    identificacao,
    secoes,
    memoria: g.memoria,
  };
}
