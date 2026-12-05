/**
 * Busca TODOS os clientes da view unificada, em blocos.
 *
 * Por que existe: a query original não tinha `.limit()`, e o Supabase
 * aplica o `max-rows` padrão (1000) — a tela passou a mostrar 1000 de
 * 1065 clientes, SEM botão de carregar mais e sem scroll que resolva.
 * Quem vem depois de "Mateus..." na ordem alfabética simplesmente não
 * aparecia (medido em produção, 05/12).
 *
 * Enquanto o volume for esse, buscar em blocos resolve sem mexer na UI.
 * Se um dia passar de ~5 mil, vale migrar para paginação de verdade.
 */
export const TAMANHO_BLOCO = 1000;

type Builder = {
  select: (cols: string) => Builder;
  order: (col: string) => Builder;
  range: (de: number, ate: number) => PromiseLike<{
    data: any[] | null;
    error: { message: string } | null;
  }>;
};

export async function buscarTodosClientes(from: Builder): Promise<any[]> {
  const todos: any[] = [];
  for (let inicio = 0; ; inicio += TAMANHO_BLOCO) {
    const { data, error } = await from
      .select("*")
      .order("nome")
      .range(inicio, inicio + TAMANHO_BLOCO - 1);
    if (error) throw new Error(error.message);
    const lote = data || [];
    todos.push(...lote);
    // lote cheio => pode haver mais; parcial (ou vazio) => acabou
    if (lote.length < TAMANHO_BLOCO) break;
  }
  return todos;
}
