/**
 * Guarda de formulários do STK CRM (22/10, pedido do João):
 *  - ENTER salva em qualquer local de cadastro/inserção (o sistema inteiro,
 *    inclusive Marketing);
 *  - aviso "Você tem alterações não salvas. Deseja sair sem salvar?" antes
 *    de sair da página com dados digitados.
 *
 * As regras de decisão são puras (recebem a "forma" do elemento) para serem
 * testáveis sem navegador.
 */

/** Textos de botão que contam como ação de salvar/criar. */
const REGEX_SALVAR =
  /^(salvar|criar|enviar|gravar|cadastrar|registrar|adicionar|confirmar|publicar|gerar|gerar proposta|enviar disparo|iniciar|começar|enviar mensagem|responder|atualizar|concluir|finalizar|aplicar|adicionar ao funil|novo disparo)/i;

const REGEX_BUSCA = /\b(buscar|pesquisar|filtrar|procurar)\b/i;

const TIPOS_QUE_NAO_DIGITAM = [
  "checkbox", "radio", "button", "submit", "file", "range", "color",
  "image", "reset",
];

export type ElemLike = {
  tagName?: string;
  type?: string;
  placeholder?: string;
  ariaLabel?: string;
  textContent?: string | null;
  isContentEditable?: boolean;
};

/** Campo de busca/filtro: o Enter dele filtra (comportamento nativo), nunca salva. */
export function ehBusca(el: ElemLike): boolean {
  if ((el.type || "").toLowerCase() === "search") return true;
  const rotulo = `${el.placeholder || ""} ${el.ariaLabel || ""}`;
  return REGEX_BUSCA.test(rotulo);
}

/**
 * 07/11 — exceção data-sem-guard: mudança aqui NÃO é "dado a salvar"
 * (ex.: filtro da galeria, renomear inline). Sem isso, trocar um filtro
 * sujava a página e o clique em "Disparar" esbarrava no aviso
 * "Suas alterações não foram salvas" — falso positivo no fluxo principal.
 */
export function ehExcecaoGuard(el: ElemLike): boolean {
  const node = el as unknown as {
    hasAttribute?: (a: string) => boolean;
    closest?: (s: string) => unknown;
  };
  if (node.hasAttribute?.("data-sem-guard")) return true;
  return !!node.closest?.("[data-sem-guard]");
}

/** O Enter neste elemento deve disparar o salvar? */
export function ehEnterSalvavel(el: ElemLike): boolean {
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA") return false;      // quebra linha (listas do lote etc.)
  if (tag === "BUTTON" || tag === "A") return false;
  if (el.isContentEditable) return false;
  if (tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  if (TIPOS_QUE_NAO_DIGITAM.includes((el.type || "").toLowerCase())) return false;
  if (ehBusca(el)) return false;
  return true;
}

/** Este elemento é um botão de salvar/criar/…? */
export function ehBotaoSalvar(el: ElemLike): boolean {
  const tag = (el.tagName || "").toUpperCase();
  if (tag !== "BUTTON") return false;
  const texto = (el.textContent || "").replace(/\s+/g, " ").trim();
  if (!texto) return false;
  return REGEX_SALVAR.test(texto);
}

/** Este elemento é o fechador (×) de um modal? */
export function ehFechadorDeModal(el: ElemLike): boolean {
  const tag = (el.tagName || "").toUpperCase();
  if (tag !== "BUTTON") return false;
  const rotulo = el.ariaLabel || "";
  if (/\bclose\b|fechar/i.test(rotulo)) return true;
  const texto = (el.textContent || "").trim();
  return texto === "\u00d7" || texto.toLowerCase() === "x";
}

/** Avisa ao fechar modal com dados digitados; devolve true se pode fechar. */
export function podeFecharModal(
  temDadosDigitados: boolean,
  confirmar: (msg: string) => boolean,
  aviso: string,
): boolean {
  if (!temDadosDigitados) return true;
  return confirmar(aviso);
}

/** Acha o botão de salvar dentro de um contêiner (form, card, modal…). */
export function acharBotaoSalvar(
  container: { querySelectorAll: (sel: string) => ArrayLike<ElemLike> },
): ElemLike | null {
  const els = container.querySelectorAll(
    'button, input[type="submit"], [role="button"]',
  );
  for (let i = 0; i < els.length; i++) {
    if (ehBotaoSalvar(els[i])) return els[i];
  }
  return null;
}

/** Nó (ou dublê de teste) com as operações de DOM que a decisão de clique usa. */
export type NoDecisao = {
  contains?: (outro: Node | null) => boolean;
  closest?: (seletor: string) => unknown;
};

/**
 * 08/12 — decide se um pointerdown deve abrir o aviso "Suas alterações
 * não foram salvas". Só pergunta quando há tentativa real de fechar o
 * diálogo sujo: clique fora dele (overlay/fundo), com o formulário sujo.
 *
 * Falso positivo corrigido: o conteúdo flutuante do Radix (ex.: as opções
 * do Select, renderizadas num portal `[data-radix-popper-content-wrapper]`
 * FORA do `[role="dialog"]`) NÃO é clique fora — o usuário está interagindo
 * com o formulário, não tentando fechar. Antes, clicar numa opção do Select
 * de WhatsApp/Promoção abria o aviso a todo momento no Novo Disparo.
 */
export function devePerguntarFechamento(
  alvo: NoDecisao | null,
  dialogoSujo: NoDecisao | null,
): boolean {
  if (!dialogoSujo || !alvo) return false;
  if (dialogoSujo.contains?.(alvo as unknown as Node | null)) return false;
  if (alvo.closest?.('[role="dialog"]')) return false;
  if (alvo.closest?.("[data-radix-popper-content-wrapper]")) return false;
  return true;
}

/**
 * Seletores de camadas flutuantes do Radix que ficam ACIMA do diálogo
 * (dropdown do Select, popover, menu). Enquanto uma delas está aberta, o
 * pointerdown/Escape pertence a ela — é o Radix quem deve fechar o
 * dropdown, não a guarda.
 */
const SELETOR_CAMADA_FLUTUANTE =
  '[data-radix-popper-content-wrapper], [role="listbox"], [role="menu"], [data-radix-popover-content]';

/**
 * 08/12 — há uma camada flutuante aberta no documento? Sem isso, o aviso
 * "Suas alterações não foram salvas" aparecia ao dispensar o dropdown da
 * Promoção (clique no overlay ou Esc): a guarda engolia o evento e o
 * dropdown nunca fechava — o usuário ficava preso no aviso.
 */
export function haCamadaFlutuanteAberta(
  doc?: { querySelector: (seletor: string) => unknown },
): boolean {
  const d =
    doc ?? (typeof document !== "undefined" ? document : null);
  return !!d?.querySelector(SELETOR_CAMADA_FLUTUANTE);
}
