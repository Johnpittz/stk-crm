/**
 * Suporte interno — lógica pura (sem I/O), testável.
 *
 * Modelo: uma conversa contínua por usuário do CRM. Cada mensagem
 * tem `autor` ('usuario' | 'suporte') e `lida` = leitura pelo OUTRO
 * lado. O painel do suporte agrupa as mensagens por usuário e conta
 * as não lidas de cada conversa.
 */

export type AutorSuporte = "usuario" | "suporte";

export interface MensagemSuporte {
  id: string;
  usuario_id: string;
  autor: AutorSuporte;
  texto: string;
  lida: boolean;
  created_at: string;
}

export interface ConversaSuporte {
  usuario_id: string;
  /** Nome/e-mail de quem conversa (preenchido pela rota, via profiles). */
  nome: string;
  email: string;
  cargo: string;
  /** Mensagens da pessoa ainda não lidas pelo suporte. */
  nao_lidas: number;
  /** Última mensagem da conversa (qualquer autor), p/ prévia e ordem. */
  ultima: MensagemSuporte | null;
  total: number;
}

/** Quem pode atender no painel: admin e diretor. */
export function ehSuporte(cargo: string | null | undefined): boolean {
  const c = (cargo ?? "").toLowerCase();
  return c === "admin" || c === "diretor";
}

export const LIMITE_TEXTO_SUPORTE = 2000;

/** Valida o texto de uma mensagem. Retorna o texto limpo ou null. */
export function validarTextoSuporte(texto: unknown): string | null {
  if (typeof texto !== "string") return null;
  const limpo = texto.trim();
  if (!limpo || limpo.length > LIMITE_TEXTO_SUPORTE) return null;
  return limpo;
}

interface PerfilBasico {
  id: string;
  nome_completo?: string | null;
  email?: string | null;
  cargo?: string | null;
}

/**
 * Agrupa as mensagens em conversas por usuário, ordenadas pela
 * conversa com mensagem mais recente primeiro. `perfis` dá nome,
 * e-mail e cargo de cada usuário (quem não estiver em `perfis`
 * aparece com o próprio id como nome — nunca some da lista).
 */
export function agruparConversas(
  mensagens: MensagemSuporte[],
  perfis: PerfilBasico[]
): ConversaSuporte[] {
  const perfilPorId = new Map<string, PerfilBasico>();
  perfis.forEach((p) => perfilPorId.set(p.id, p));

  const porUsuario = new Map<string, MensagemSuporte[]>();
  mensagens.forEach((m) => {
    const lista = porUsuario.get(m.usuario_id) ?? [];
    lista.push(m);
    porUsuario.set(m.usuario_id, lista);
  });

  const conversas: ConversaSuporte[] = [];
  porUsuario.forEach((lista, usuario_id) => {
    const ordenadas = [...lista].sort((a, b) =>
      a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0
    );
    const perfil = perfilPorId.get(usuario_id);
    conversas.push({
      usuario_id,
      nome: perfil?.nome_completo || perfil?.email || usuario_id,
      email: perfil?.email || "",
      cargo: perfil?.cargo || "",
      nao_lidas: ordenadas.filter((m) => m.autor === "usuario" && !m.lida)
        .length,
      ultima: ordenadas.length ? ordenadas[ordenadas.length - 1] : null,
      total: ordenadas.length,
    });
  });

  conversas.sort((a, b) => {
    const ta = a.ultima?.created_at ?? "";
    const tb = b.ultima?.created_at ?? "";
    return ta < tb ? 1 : ta > tb ? -1 : 0;
  });
  return conversas;
}

/** Total de mensagens de usuários aguardando o suporte (p/ o som/badge). */
export function totalNaoLidas(conversas: ConversaSuporte[]): number {
  return conversas.reduce((soma, c) => soma + c.nao_lidas, 0);
}
