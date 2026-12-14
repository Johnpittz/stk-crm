/**
 * PDF do Relatório GFAT (fase Relatório, 2026-12-13).
 *
 * Renderiza o modelo de lib/gfat/relatorio.ts em jsPDF, no estilo do
 * relatório manual de referência: faixa da marca Sustentalski,
 * título, KPIs em destaque, conclusão, identificação, seções com
 * tabelas e anexo de memória de cálculo. Layout manual, mesmo padrão
 * de lib/usina/proposta-pdf.ts. Quem baixa é a aba (gf​at-tab).
 */
import { jsPDF } from "jspdf";
import type { RelatorioGfat } from "./relatorio";

const AZUL: [number, number, number] = [30, 74, 143];
const CINZA: [number, number, number] = [90, 90, 90];
const ESCURO: [number, number, number] = [25, 25, 25];

/** Helvetica do jsPDF não tem o glifo "≈" (sai como lixo) — usa "~". */
const txt = (s: string) => s.replaceAll("≈", "~");

export function gerarRelatorioPdf(relBruto: RelatorioGfat): jsPDF {
  const rel: RelatorioGfat = {
    ...relBruto,
    titulo: txt(relBruto.titulo),
    subtitulo: txt(relBruto.subtitulo),
    conclusao: txt(relBruto.conclusao),
    kpis: relBruto.kpis.map((k) => ({ rotulo: txt(k.rotulo), valor: txt(k.valor) })),
    identificacao: relBruto.identificacao.map((i) => ({
      campo: txt(i.campo),
      detalhe: txt(i.detalhe),
    })),
    secoes: relBruto.secoes.map((s) => ({
      titulo: txt(s.titulo),
      paragrafos: s.paragrafos.map(txt),
      tabela: s.tabela
        ? {
            cabecalho: s.tabela.cabecalho.map(txt),
            linhas: s.tabela.linhas.map((l) => ({ celulas: l.celulas.map(txt) })),
          }
        : undefined,
    })),
    memoria: relBruto.memoria.map((m) => ({
      calculo: txt(m.calculo),
      formula: txt(m.formula),
      resultado: txt(m.resultado),
    })),
  };
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const L = 16;
  const W = 210 - L * 2;
  let y = 20;

  const garantirEspaco = (altura: number) => {
    if (y + altura > 282) {
      doc.addPage();
      y = 16;
    }
  };

  const paragrafo = (texto: string, tamanho = 9.5) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(tamanho);
    doc.setTextColor(...CINZA);
    const linhas = doc.splitTextToSize(texto, W) as string[];
    for (const l of linhas) {
      garantirEspaco(5);
      doc.text(l, L, y);
      y += 4.6;
    }
    y += 1.5;
  };

  const tituloSecao = (texto: string) => {
    garantirEspaco(12);
    y += 3;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...AZUL);
    doc.text(texto, L, y);
    y += 2;
    doc.setDrawColor(...AZUL);
    doc.setLineWidth(0.3);
    doc.line(L, y, L + W, y);
    y += 5.5;
  };

  const tabela = (cabecalho: string[], linhas: string[][]) => {
    const n = cabecalho.length;
    // Primeira coluna larga (rótulos), demais dividem o restante.
    const larguras =
      n === 1
        ? [W]
        : [W * 0.46, ...Array.from({ length: n - 1 }, () => (W * 0.54) / (n - 1))];
    const desenhaCabecalho = () => {
      garantirEspaco(8);
      doc.setFillColor(...AZUL);
      doc.rect(L, y - 4.4, W, 6.4, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(255, 255, 255);
      let x = L + 1.5;
      cabecalho.forEach((c, i) => {
        doc.text(c, x, y);
        x += larguras[i];
      });
      y += 5.5;
    };
    desenhaCabecalho();
    doc.setFontSize(8.5);
    for (const linha of linhas) {
      // Altura pela célula mais longa
      const celulas = linha.map((c, i) =>
        doc.splitTextToSize(c, larguras[i] - 3) as string[],
      );
      const altura = Math.max(...celulas.map((c) => c.length)) * 4.4 + 2.4;
      if (y + altura > 282) {
        doc.addPage();
        y = 16;
        desenhaCabecalho();
      }
      doc.setFont("helvetica", "normal");
      doc.setTextColor(...ESCURO);
      celulas.forEach((partes, i) => {
        let x = L + 1.5;
        for (let j = 0; j < i; j++) x += larguras[j];
        partes.forEach((p, k) => doc.text(p, x, y + k * 4.2));
      });
      y += altura;
      doc.setDrawColor(232, 232, 232);
      doc.setLineWidth(0.2);
      doc.line(L, y - 0.8, L + W, y - 0.8);
    }
    y += 3;
  };

  // ─── Cabeçalho da marca ───
  doc.setFillColor(...AZUL);
  doc.rect(0, 0, 210, 15, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("SUSTENTalski", L, 9.8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("CONSULTORIA EM ENERGIA", L + 52, 9.8);
  y = 23;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...ESCURO);
  const tituloLinhas = doc.splitTextToSize(rel.titulo, W) as string[];
  for (const l of tituloLinhas) {
    doc.text(l, L, y);
    y += 6.5;
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...CINZA);
  const subLinhas = doc.splitTextToSize(rel.subtitulo, W) as string[];
  for (const l of subLinhas) {
    doc.text(l, L, y);
    y += 4.8;
  }
  y += 3;

  // ─── KPIs ───
  if (rel.kpis.length > 0) {
    garantirEspaco(16);
    const larguraKpi = W / rel.kpis.length;
    rel.kpis.forEach((kpi, i) => {
      const x = L + i * larguraKpi;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.setTextColor(...AZUL);
      doc.text(kpi.valor, x, y + 5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(...CINZA);
      const rot = doc.splitTextToSize(kpi.rotulo, larguraKpi - 4) as string[];
      rot.forEach((r, k) => doc.text(r, x, y + 10 + k * 3.6));
    });
    y += 20;
  }

  // ─── Conclusão ───
  doc.setFillColor(238, 242, 249);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const conclLinhas = doc.splitTextToSize(rel.conclusao, W - 10) as string[];
  const alturaConcl = conclLinhas.length * 4.8 + 6;
  garantirEspaco(alturaConcl);
  doc.rect(L, y - 4, W, alturaConcl, "F");
  doc.setTextColor(...ESCURO);
  conclLinhas.forEach((l, i) => doc.text(l, L + 4, y + 2 + i * 4.8));
  y += alturaConcl + 4;

  // ─── Identificação ───
  tituloSecao("Identificação e escopo");
  for (const item of rel.identificacao) {
    garantirEspaco(6);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...ESCURO);
    doc.text(item.campo, L, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...CINZA);
    const det = doc.splitTextToSize(item.detalhe, W - 58) as string[];
    det.forEach((d, i) => doc.text(d, L + 50, y + i * 4.6));
    y += Math.max(1, det.length) * 4.6 + 0.8;
  }

  // ─── Seções ───
  rel.secoes.forEach((secao, idx) => {
    tituloSecao(`${idx + 1}. ${secao.titulo}`);
    for (const p of secao.paragrafos) paragrafo(p);
    if (secao.tabela) {
      tabela(secao.tabela.cabecalho, secao.tabela.linhas.map((l) => l.celulas));
    }
  });

  // ─── Anexo: memória de cálculo ───
  if (rel.memoria.length > 0) {
    tituloSecao("Anexo — Memória de cálculo");
    paragrafo(
      "Índices derivados são sempre acompanhados da fórmula; arredondamentos podem gerar diferenças de centavos. Premissas: tarifas, bandeiras e CIP do próprio mês da fatura; o contrafactual mantém o consumo do ciclo e exclui os custos da geração própria, que não constam da fatura.",
    );
    tabela(
      ["Cálculo", "Fórmula", "Resultado"],
      rel.memoria.map((m) => [m.calculo, m.formula, m.resultado]),
    );
  }

  // ─── Rodapé ───
  garantirEspaco(10);
  y += 2;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(8);
  doc.setTextColor(...CINZA);
  paragrafo(
    "Relatório gerado pelo GFAT (STK CRM) a partir da leitura da fatura e de cálculos determinísticos. Valores calculados trazem fórmula e premissa no anexo. Documento de análise técnica — confirmar pontos sinalizados antes de qualquer contestação junto à distribuidora.",
    8,
  );

  return doc;
}
