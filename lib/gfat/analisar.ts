/**
 * Motor de regras do GFAT — analisa UMA fatura lida (FaturaGfat) e
 * devolve AJUSTES quantificados + SINAIS de conferência manual.
 *
 * Regras SOMENTE da base GFAT (BASE_GFat.docx), conservadoras:
 * - AJUSTE (com valor_cobrado × valor_correto) só nasce quando a base
 *   dá a conta direta a partir da própria fatura — sem histórico, sem
 *   tabela externa, sem chute.
 * - SINAL é um convite de conferência: aponta o que olhar, SEM valor
 *   inventado. Quem confere transforma em ajuste manual ou descarta.
 * - NENHUM item [CONFIRMAR] da complementação da base (curso Energês)
 *   vira regra aqui.
 */
import type { FaturaGfat } from "./fatura";
import type { AjusteGfat, GrupoAjuste } from "./tipos";

export interface SinalGfat {
  grupo: GrupoAjuste;
  titulo: string;
  descricao: string;
}

export interface ResultadoAnaliseGfat {
  ajustes: AjusteGfat[];
  sinais: SinalGfat[];
}

function texto(v: string | null | undefined): string {
  return (v ?? "").toLowerCase();
}

function tem(v: string | null | undefined, ...trechos: string[]): boolean {
  const t = texto(v);
  return trechos.some((trecho) => t.includes(trecho));
}

function brl(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function num(v: number): string {
  return v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

/**
 * Titular é prefeitura/município? A base (bloco Iluminação Pública):
 * "Poder Público ≠ Prefeitura" — IP é serviço municipal, só pode ser
 * atribuída à Prefeitura. Sem titular lido, não dá para decidir.
 */
function titularEhPrefeitura(f: FaturaGfat): boolean | null {
  if (!f.titular) return null;
  return tem(f.titular, "prefeitura", "municipio", "município", "municipal");
}

/** B optante aparece na classe/modalidade quando a fatura o declara. */
function ehBOptante(f: FaturaGfat): boolean {
  return tem(f.classe_subclasse, "optante") || tem(f.modalidade, "optante");
}

export function analisarFaturaGfat(fatura: FaturaGfat): ResultadoAnaliseGfat {
  const ajustes: AjusteGfat[] = [];
  const sinais: SinalGfat[] = [];
  const f = fatura;

  // ─── Grupo 7 — Iluminação pública indevida ────────────────────────
  // Base, bloco "RELAÇÃO DE ILUMINAÇÃO PÚBLICA NO GFAT": o desconto
  // nasce quando a UC não deveria pagar IP — rural pagando IP
  // (indevido), industrial pagando IP, filantrópico com IP indevida e
  // UC de poder público cujo titular NÃO é a prefeitura ("não existe
  // IP terceirizada na fatura de outro ente"). Nesses casos a conta
  // direta é: correto = 0. Quando a fatura não permite decidir (ex.:
  // poder público sem titular lido), vira SINAL, nunca ajuste.
  const ip = f.valor_iluminacao_publica;
  if (ip !== null && ip > 0) {
    const classe = f.classe_subclasse;
    const segmentoIndevido =
      tem(classe, "rural") || tem(classe, "industrial") || tem(classe, "filantr");
    const poderPublico = tem(classe, "poder público", "poder publico");
    if (segmentoIndevido) {
      ajustes.push({
        grupo: 7,
        descricao: "Iluminação pública cobrada de UC que não deveria pagar IP",
        tipo_erro: "Iluminação pública indevida",
        valor_cobrado: ip,
        valor_correto: 0,
        observacoes:
          `Classe/subclasse "${f.classe_subclasse}" — pela base GFAT, IP é ` +
          "serviço municipal e não incide nesta UC. Conferir a lei municipal antes de protocolar.",
      });
    } else if (poderPublico) {
      const prefeitura = titularEhPrefeitura(f);
      if (prefeitura === false) {
        ajustes.push({
          grupo: 7,
          descricao: "Iluminação pública em UC de poder público que não é da prefeitura",
          tipo_erro: "Iluminação pública indevida",
          valor_cobrado: ip,
          valor_correto: 0,
          observacoes:
            `Titular "${f.titular}" não é prefeitura/município — pela base GFAT, ` +
            "IP só pode ser atribuída à Prefeitura (serviço municipal).",
        });
      } else if (prefeitura === null) {
        sinais.push({
          grupo: 7,
          titulo: "Iluminação pública em poder público — conferir o titular",
          descricao:
            "A fatura cobra iluminação pública de uma UC de poder público, mas o titular " +
            "não foi lido: se o titular não for a prefeitura, a cobrança é indevida " +
            "(base GFAT: IP é serviço municipal e não existe IP terceirizada).",
        });
      }
      // titular É prefeitura → cobrança é a regra; nada a apontar.
    }
  }

  // ─── Grupo 1 — Energia reativa excedente ──────────────────────────
  // Base, Grupo 1 (consumo) + complementação consolidada da base:
  // "Grupo B não pode ser cobrado de energia reativa (fatura de B que
  // cobra reativo = indevida)" — exceção: B OPTANTE, que paga o
  // excedente. Logo: Grupo B (sem sinal de optante) com reativo
  // cobrado → ajuste direto (correto = 0). Com dúvida de optante,
  // SINAL. No Grupo A, FP < 0,92 gera a multa de reativo (base, ajuste
  // "Correção do Fator de Potência", impacto 2–4%): a correção é
  // PROJETADA (banco de capacitores elimina a penalidade futura), sem
  // ajuste retroativo automático → SINAL.
  const reativo = f.valor_reativo_cobrado;
  if (reativo !== null && reativo > 0) {
    if (f.grupo === "B") {
      if (ehBOptante(f)) {
        sinais.push({
          grupo: 1,
          titulo: "Energia reativa cobrada em Grupo B optante — conferir",
          descricao:
            `A fatura cobra ${brl(reativo)} de energia reativa. Grupo B comum não paga ` +
            "reativo excedente, mas o B optante paga (base GFAT) — confirmar o enquadramento antes de lançar o ajuste.",
        });
      } else {
        ajustes.push({
          grupo: 1,
          descricao: "Energia reativa excedente cobrada de consumidor Grupo B",
          tipo_erro: "Reativo indevido em Grupo B",
          valor_cobrado: reativo,
          valor_correto: 0,
          observacoes:
            "Pela base GFAT, consumidor Grupo B não é cobrado de energia reativa excedente (exceto B optante).",
        });
      }
    } else if (
      f.grupo === "A" &&
      f.fator_potencia !== null &&
      f.fator_potencia < 0.92
    ) {
      sinais.push({
        grupo: 1,
        titulo: "Fator de potência abaixo de 0,92 — multa de reativo recorrente",
        descricao:
          `FP lido ${num(f.fator_potencia)} com ${brl(reativo)} de reativo cobrado. ` +
          "Pela base GFAT, corrigir o FP (banco de capacitores/controlador) elimina a " +
          "penalidade nas próximas faturas — oportunidade PROJETADA (2% a 4%); o retroativo exige o histórico das faturas.",
      });
    }
  }

  // ─── Grupo 5 — Período de faturamento fora do padrão ──────────────
  // Base, Grupo 5: "Faturas de 40 dias ou 20 dias (fora padrão de 30
  // dias)" distorcem o valor. A base sugere a normalização para 30
  // dias, mas cravar o valor correto exige o histórico do ciclo —
  // então é SINAL, com a conta proporcional apenas como referência.
  if (f.dias_periodo !== null && (f.dias_periodo <= 25 || f.dias_periodo >= 35)) {
    const proporcional =
      f.valor_total !== null && f.dias_periodo > 0
        ? ` Como referência, o total proporcional a 30 dias seria ≈ ${brl(
            (f.valor_total * 30) / f.dias_periodo
          )} (sobre o total lido de ${brl(f.valor_total)}).`
        : "";
    sinais.push({
      grupo: 5,
      titulo: `Período de faturamento de ${f.dias_periodo} dias — fora do padrão de 30`,
      descricao:
        "Período fora do padrão distorce a tarifa e simula consumo maior (base GFAT, Grupo 5)." +
        proporcional +
        " Conferir o ciclo completo antes de lançar qualquer ajuste.",
    });
  }

  // ─── Grupo 2 — Demanda: reenquadramento e ultrapassagem ───────────
  // Base, ajuste "Reenquadramento de Demanda Contratada" (impacto
  // 5–10%): Economia (%) = (Demanda contratada − Demanda média
  // registrada) / Demanda contratada × 100. Uma fatura só mostra UM
  // mês — a média e o retroativo pedem o histórico de 12 meses, então
  // é SINAL com a estimativa da fórmula, nunca ajuste automático.
  // Ultrapassagem: a tolerância da base é de 5% sobre a contratada.
  const contratada = f.demanda_contratada_kw;
  const registrada = f.demanda_registrada_kw;
  if (contratada !== null && registrada !== null && contratada > 0) {
    if (registrada < contratada) {
      const economia = ((contratada - registrada) / contratada) * 100;
      sinais.push({
        grupo: 2,
        titulo: "Demanda contratada acima da registrada — reenquadramento",
        descricao:
          `Contratada ${num(contratada)} kW × registrada ${num(registrada)} kW neste mês: ` +
          `sobra de ${num(economia)}% pela fórmula da base ((contratada − registrada) / contratada × 100). ` +
          "Confirmar com a média de 12 meses antes de reduzir a demanda contratada (a ANEEL permite uma redução a cada 12 meses).",
      });
    } else if (registrada > contratada * 1.05) {
      sinais.push({
        grupo: 2,
        titulo: "Demanda registrada acima da tolerância — ultrapassagem",
        descricao:
          `Registrada ${num(registrada)} kW supera a contratada ${num(contratada)} kW em mais ` +
          "de 5% (tolerância da base GFAT): conferir a cobrança de demanda de ultrapassagem nesta fatura e no histórico.",
      });
    }
  }

  // ─── Grupo 3 — Bandeira tarifária: conferência do mês ─────────────
  // Base, Grupo 3: "Bandeira tarifária incorreta (ex.: amarela aplicada
  // quando não vigente)" é erro clássico. O sistema NÃO tem a tabela
  // de bandeiras vigentes por mês — sem ela, inventar o correto seria
  // chute. Então é sempre SINAL de conferência, nunca ajuste.
  if (f.bandeira_cobrada || (f.valor_bandeira_cobrado !== null && f.valor_bandeira_cobrado > 0)) {
    sinais.push({
      grupo: 3,
      titulo: "Bandeira tarifária — conferir a vigente no mês",
      descricao:
        `A fatura indica bandeira "${f.bandeira_cobrada ?? "não lida"}"` +
        (f.valor_bandeira_cobrado !== null
          ? ` com adicional de ${brl(f.valor_bandeira_cobrado)}`
          : "") +
        ". Conferir com a bandeira oficialmente vigente na competência antes de lançar ajuste (base GFAT, Grupo 3).",
    });
  }
  // ICMS (Grupo 3): a base manda corrigir "ICMS calculado sobre base
  // errada", mas a fatura isolada não traz a base de cálculo correta
  // para comparar — sem dado comparativo objetivo, NENHUM sinal é
  // emitido (regra conservadora, de propósito).

  // ─── Grupo 7 — Serviços e encargos genéricos ──────────────────────
  // Base, Grupo 7: glosam-se serviços NÃO solicitados ("serviços
  // diversos" sem solicitação, religação não realizada, taxas
  // duplicadas). Uma fatura só não prova que o serviço não foi
  // solicitado — então cada item genérico/religação é SINAL por item.
  for (const item of f.itens_servicos) {
    const d = texto(item.descricao);
    const generico =
      d.includes("serviços diversos") ||
      d.includes("servicos diversos") ||
      d.includes("outros serviços") ||
      d.includes("outros servicos") ||
      d === "serviços" ||
      d === "servicos" ||
      d === "serviço" ||
      d === "servico";
    const religacao = d.includes("religa");
    if (generico || religacao) {
      sinais.push({
        grupo: 7,
        titulo: religacao
          ? `Religação cobrada (${brl(item.valor)}) — foi solicitada/realizada?`
          : `Serviço genérico cobrado (${brl(item.valor)}) — detalhar`,
        descricao:
          `Item "${item.descricao}" de ${brl(item.valor)} na fatura. ` +
          "Pela base GFAT (Grupo 7), serviço não solicitado ou não realizado é glosado — " +
          "confirmar com o cliente se foi solicitado antes de lançar o ajuste.",
      });
    }
  }

  // ─── Grupos 1/3 — GD: Fio B e tributos sobre a compensada ────────
  // Base, bloco GD: erros clássicos de quem tem usina são "cobrança
  // indevida de TUSD Fio B" e "tributação aplicada sobre o que deveria
  // ser compensado". Conferir exige a regra do estado/ano da
  // compensação — SINAL de conferência, sem ajuste automático.
  if (
    f.energia_compensada_kwh !== null &&
    f.energia_compensada_kwh > 0 &&
    f.valor_fio_b !== null &&
    f.valor_fio_b > 0
  ) {
    sinais.push({
      grupo: 3,
      titulo: "GD: conferir Fio B e tributos sobre a energia compensada",
      descricao:
        `Energia compensada de ${num(f.energia_compensada_kwh)} kWh com Fio B de ${brl(f.valor_fio_b)}. ` +
        "Pela base GFAT, os erros típicos de GD são Fio B cobrado a maior e tributo sobre o que " +
        "deveria ser compensado — conferir a regra vigente (Lei 14.300 e isenções do estado) antes de ajustar.",
    });
  }

  // ─── Grupo 3 — Modalidade tarifária (Verde × Azul) ────────────────
  // Base, ajuste "Adequação da Modalidade Tarifária" (impacto 3–8%):
  // a recomendação nasce de SIMULAÇÃO comparativa com as tarifas das
  // duas modalidades — a fatura isolada não traz as tarifas, então é
  // SINAL quando a fatura do Grupo A mede ponta e fora-ponta.
  if (
    f.grupo === "A" &&
    f.consumo_ponta_kwh !== null &&
    f.consumo_fora_ponta_kwh !== null
  ) {
    sinais.push({
      grupo: 3,
      titulo: "Modalidade tarifária — simular Verde × Azul",
      descricao:
        `Consumo de ponta ${num(f.consumo_ponta_kwh)} kWh × fora-ponta ${num(
          f.consumo_fora_ponta_kwh
        )} kWh. ` +
        "Pela base GFAT, comparar o custo atual com o da modalidade oposta (Verde × Azul) usando as " +
        "tarifas vigentes — a economia típica é de 3% a 8%, mas só a simulação com tarifas confirma.",
    });
  }

  return { ajustes, sinais };
}
