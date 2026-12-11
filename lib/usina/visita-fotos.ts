/**
 * 11/12/2026 — USINA MÍNIMO ACEITÁVEL, bloco 4: FOTOS DA VISITA TÉCNICA.
 *
 * Regras puras das fotos do checklist (a aba em si e a rota de upload
 * usam daqui): quais itens aceitam foto, validação do arquivo, caminho
 * no Storage e o merge das fotos no objeto salvo da visita
 * (`cliente_pasta_linhas.dados.fotos`, sem migration).
 *
 * Os arquivos moram no bucket privado `faturas-contas` (o mesmo da
 * análise de conta), sob o prefixo `<clienteId>/visita/<item>/` — a
 * subida é feita pela rota /api/clientes/[id]/visita-fotos com a
 * service role, porque o bucket não aceita escrita do navegador.
 */

export interface FotoVisita {
  /** caminho do arquivo dentro do bucket. */
  caminho: string;
  /** nome original do arquivo (para exibir na lista). */
  nome: string;
  /** ISO de quando a foto foi anexada. */
  em: string;
}

/** mapa item do checklist → fotos anexadas. */
export type FotosVisita = Record<string, FotoVisita[]>;

/** itens do checklist que aceitam foto (medida/observações são texto). */
export const ITENS_COM_FOTO: string[] = [
  "fotos_telhado",
  "fotos_quadro",
  "foto_fachada",
  "ultima_conta",
];

export const TAMANHO_MAX_FOTO_BYTES = 10 * 1024 * 1024; // 10 MB

export function itemAceitaFoto(itemId: string): boolean {
  return ITENS_COM_FOTO.includes(itemId);
}

/** Erros de validação do arquivo (lista vazia = arquivo ok). */
export function validarArquivoFoto(arquivo: {
  type?: string | null;
  size?: number | null;
  name?: string | null;
}): string[] {
  const erros: string[] = [];
  const tipo = String(arquivo.type ?? "");
  const nome = String(arquivo.name ?? "");
  const ehImagem = tipo.startsWith("image/");
  const ehPdf = tipo === "application/pdf" || nome.toLowerCase().endsWith(".pdf");
  if (!ehImagem && !ehPdf) erros.push("Envie uma imagem (foto) ou um PDF.");
  const tamanho = Number(arquivo.size ?? 0);
  if (!(tamanho > 0)) erros.push("O arquivo está vazio.");
  else if (tamanho > TAMANHO_MAX_FOTO_BYTES)
    erros.push("Arquivo muito grande — o limite é 10 MB por foto.");
  return erros;
}

/** Caminho do arquivo no bucket: `<cliente>/visita/<item>/<ts>-<nome seguro>`. */
export function caminhoFotoVisita(
  clienteId: string,
  itemId: string,
  nomeArquivo: string,
  agora = Date.now()
): string {
  let seguro = (nomeArquivo || "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
  if (!/[A-Za-z0-9]/.test(seguro)) seguro = "foto.jpg";
  return `${clienteId}/visita/${itemId}/${agora}-${seguro}`;
}

/** O caminho pertence à visita DESTE cliente? (guarda da rota de leitura) */
export function caminhoEhDaVisita(clienteId: string, caminho: string): boolean {
  return typeof caminho === "string" && caminho.startsWith(`${clienteId}/visita/`);
}

function listaValida(valor: unknown): FotoVisita[] {
  if (!Array.isArray(valor)) return [];
  return valor.filter(
    (f): f is FotoVisita =>
      !!f &&
      typeof f === "object" &&
      typeof (f as FotoVisita).caminho === "string" &&
      typeof (f as FotoVisita).nome === "string"
  );
}

/** Lê o mapa de fotos de um `dados` salvo (tolerante a visita antiga). */
export function fotosDe(origem: unknown): FotosVisita {
  if (!origem || typeof origem !== "object") return {};
  const bruto = (origem as Record<string, unknown>)["fotos"];
  if (!bruto || typeof bruto !== "object") return {};
  const saida: FotosVisita = {};
  for (const [item, lista] of Object.entries(bruto as Record<string, unknown>)) {
    const fotos = listaValida(lista);
    if (fotos.length > 0) saida[item] = fotos;
  }
  return saida;
}

/** Acrescenta uma foto ao item (devolve um mapa novo, sem mutar o atual). */
export function adicionarFoto(
  fotos: FotosVisita,
  itemId: string,
  foto: FotoVisita
): FotosVisita {
  return { ...fotos, [itemId]: [...(fotos[itemId] ?? []), foto] };
}

/** Remove uma foto do item pelo caminho (devolve um mapa novo). */
export function removerFoto(
  fotos: FotosVisita,
  itemId: string,
  caminho: string
): FotosVisita {
  const restantes = (fotos[itemId] ?? []).filter((f) => f.caminho !== caminho);
  const saida = { ...fotos };
  if (restantes.length > 0) saida[itemId] = restantes;
  else delete saida[itemId];
  return saida;
}
