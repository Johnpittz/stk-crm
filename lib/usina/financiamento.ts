/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 2: FINANCIAMENTO GENÉRICO.
 *
 * Simulação simples (sem integração com banco): o vendedor digita taxa,
 * prazo e carência e a parcela sai pela tabela Price. Serve para a
 * proposta mostrar à vista × financiado; as condições reais são as do
 * banco/parceiro no fechamento.
 *
 * PREMISSA DA CARÊNCIA (documentada de propósito): a carência SÓ
 * posterga o início das parcelas — durante a carência não há parcela e
 * o saldo NÃO é capitalizado (não rende juros). É uma simplificação
 * favorável ao cliente; bancos reais costumam capitalizar os juros da
 * carência no saldo, o que aumentaria um pouco a parcela. Se um dia
 * houver condições de um banco específico, a premissa muda aqui.
 *
 * Fórmula Price: parcela = P · i / (1 − (1+i)^−n); com i = 0, P/n.
 */

export interface EntradaFinanciamento {
  /** valor financiado, em R$. */
  valorR: number;
  /** taxa de juros ao mês, em % (ex.: 1,49 = 1,49%/mês). */
  taxaMesPct: number;
  /** número de parcelas mensais. */
  prazoMeses: number;
  /** meses sem parcela antes da 1ª (padrão 0). */
  carenciaMeses?: number;
}

export interface ResultadoFinanciamento {
  /** parcela mensal (R$, 2 casas); 0 quando há erro. */
  parcelaR: number;
  /** soma de todas as parcelas (R$, 2 casas). */
  totalPagoR: number;
  /** totalPago − valor financiado (R$, 2 casas). */
  totalJurosR: number;
  /** mês (a partir de hoje) em que cai a 1ª parcela = carência + 1. */
  primeiraParcelaMes: number;
  erros: string[];
}

const moeda = (v: number) => Math.round(v * 100) / 100;

export function simularFinanciamento(
  entrada: EntradaFinanciamento
): ResultadoFinanciamento {
  const erros: string[] = [];
  const valor = Number(entrada.valorR);
  const taxa = Number(entrada.taxaMesPct);
  const prazo = Number(entrada.prazoMeses);
  const carencia = Number(entrada.carenciaMeses ?? 0);

  if (!(valor > 0)) erros.push("Informe o valor a financiar (maior que zero).");
  if (!(taxa >= 0)) erros.push("Informe a taxa de juros ao mês (0 ou maior).");
  if (!(Number.isInteger(prazo) && prazo >= 1))
    erros.push("Informe o prazo em meses (inteiro, 1 ou mais).");
  if (!(Number.isInteger(carencia) && carencia >= 0))
    erros.push("Informe a carência em meses (inteiro, 0 ou mais).");
  if (erros.length === 0 && carencia >= prazo)
    erros.push("A carência deve ser menor que o prazo.");

  if (erros.length > 0) {
    return { parcelaR: 0, totalPagoR: 0, totalJurosR: 0, primeiraParcelaMes: 0, erros };
  }

  const i = taxa / 100;
  const parcelaBruta =
    i === 0 ? valor / prazo : (valor * i) / (1 - Math.pow(1 + i, -prazo));
  const parcelaR = moeda(parcelaBruta);
  const totalPagoR = moeda(parcelaR * prazo);
  return {
    parcelaR,
    totalPagoR,
    totalJurosR: moeda(totalPagoR - valor),
    primeiraParcelaMes: carencia + 1,
    erros,
  };
}
