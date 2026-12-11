/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 4: regras puras das fotos
 * da visita técnica (itens com foto, validação, caminho no bucket e
 * merge no mapa salvo em cliente_pasta_linhas.dados.fotos).
 */
import { describe, it, expect } from "vitest";
import {
  ITENS_COM_FOTO,
  itemAceitaFoto,
  validarArquivoFoto,
  caminhoFotoVisita,
  caminhoEhDaVisita,
  fotosDe,
  adicionarFoto,
  removerFoto,
  TAMANHO_MAX_FOTO_BYTES,
} from "./visita-fotos";

describe("itens com foto", () => {
  it("telhado, quadro, fachada e conta aceitam foto; medida/observações não", () => {
    expect(ITENS_COM_FOTO).toEqual([
      "fotos_telhado",
      "fotos_quadro",
      "foto_fachada",
      "ultima_conta",
    ]);
    expect(itemAceitaFoto("fotos_telhado")).toBe(true);
    expect(itemAceitaFoto("medida_telhado")).toBe(false);
    expect(itemAceitaFoto("observacoes_local")).toBe(false);
  });
});

describe("validarArquivoFoto", () => {
  it("aceita imagem e PDF dentro do limite", () => {
    expect(validarArquivoFoto({ type: "image/jpeg", size: 500_000, name: "a.jpg" })).toEqual([]);
    expect(validarArquivoFoto({ type: "application/pdf", size: 500_000, name: "conta.pdf" })).toEqual([]);
    // alguns navegadores mandam type vazio para PDF: o nome salva
    expect(validarArquivoFoto({ type: "", size: 100, name: "conta.PDF" })).toEqual([]);
  });

  it("rejeita tipo estranho, arquivo vazio e arquivo gigante", () => {
    expect(validarArquivoFoto({ type: "text/plain", size: 100, name: "x.txt" }).length).toBeGreaterThan(0);
    expect(validarArquivoFoto({ type: "image/png", size: 0, name: "x.png" }).length).toBeGreaterThan(0);
    expect(
      validarArquivoFoto({ type: "image/png", size: TAMANHO_MAX_FOTO_BYTES + 1, name: "x.png" }).length
    ).toBeGreaterThan(0);
  });
});

describe("caminhoFotoVisita", () => {
  it("monta o caminho sob o prefixo da visita do cliente e saneia o nome", () => {
    const c = caminhoFotoVisita("cli-1", "fotos_telhado", "foto telhado #1.jpg", 123);
    expect(c).toBe("cli-1/visita/fotos_telhado/123-foto_telhado__1.jpg");
    expect(caminhoEhDaVisita("cli-1", c)).toBe(true);
    expect(caminhoEhDaVisita("cli-2", c)).toBe(false);
    expect(caminhoEhDaVisita("cli-1", "cli-1/123-conta.pdf")).toBe(false);
  });
});

describe("mapa de fotos (fotosDe/adicionarFoto/removerFoto)", () => {
  const F1 = { caminho: "cli-1/visita/fotos_telhado/1-a.jpg", nome: "a.jpg", em: "2026-12-11T10:00:00.000Z" };
  const F2 = { caminho: "cli-1/visita/fotos_telhado/2-b.jpg", nome: "b.jpg", em: "2026-12-11T10:01:00.000Z" };

  it("adicionarFoto não muta o mapa atual e acumula por item", () => {
    const vazio = {};
    const um = adicionarFoto(vazio, "fotos_telhado", F1);
    const dois = adicionarFoto(um, "fotos_telhado", F2);
    expect(vazio).toEqual({});
    expect(um.fotos_telhado).toEqual([F1]);
    expect(dois.fotos_telhado).toEqual([F1, F2]);
  });

  it("removerFoto tira só a foto indicada e some com o item vazio", () => {
    const fotos = adicionarFoto(adicionarFoto({}, "fotos_telhado", F1), "fotos_telhado", F2);
    const sem1 = removerFoto(fotos, "fotos_telhado", F1.caminho);
    expect(sem1.fotos_telhado).toEqual([F2]);
    const semTodas = removerFoto(sem1, "fotos_telhado", F2.caminho);
    expect(semTodas).toEqual({});
  });

  it("fotosDe relê o que foi salvo e ignora lixo", () => {
    const dados = {
      fotos: {
        fotos_telhado: [F1, { caminho: 42 }, null, "solto"],
        foto_fachada: "não é lista",
      },
    };
    expect(fotosDe(dados)).toEqual({ fotos_telhado: [F1] });
    expect(fotosDe(null)).toEqual({});
    expect(fotosDe({})).toEqual({});
    expect(fotosDe({ fotos: null })).toEqual({});
  });
});
