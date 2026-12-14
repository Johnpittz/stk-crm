/**
 * Equipes e Áreas — Fase 1 (desenho: equipes-areas-desenho.md).
 *
 * Vocabulário único de cargos e áreas usado pela tela de gestão
 * (Configurações → Equipe), pela página Equipes e pelas rotas.
 * Antes cada tela tinha sua própria lista de cargos; os cargos novos
 * (assistente/auxiliar) caíam no rótulo genérico "Vendedor".
 *
 * Fase 1 NÃO muda acesso: assistente/auxiliar valem como vendedor
 * onde o sistema já diferenciava. A matriz de permissões é a Fase 2.
 */

/** Cargos de gerência (enxergam além da própria carteira). */
export const CARGOS_GERENCIA = ["admin", "diretor", "gerente_comercial"] as const;

/** Quem pode ESCREVER na gestão de equipes (criar área, convidar, editar pessoa). */
export const CARGOS_GESTAO_ESCRITA = ["admin", "diretor"] as const;

/** Funções que vivem dentro de uma área/equipe. */
export const CARGOS_EQUIPE = [
  "gerente_comercial",
  "vendedor",
  "assistente",
  "auxiliar",
] as const;

export type CargoEquipe = (typeof CARGOS_EQUIPE)[number];

const ROTULOS: Record<string, string> = {
  admin: "Administrador",
  diretor: "Diretor",
  gerente_comercial: "Gerente Comercial",
  vendedor: "Vendedor",
  assistente: "Assistente",
  auxiliar: "Auxiliar",
  demonstracao: "Demonstração",
};

/** Rótulo amigável do cargo; desconhecido cai no próprio texto. */
export function rotuloCargo(cargo: string | null | undefined): string {
  if (!cargo) return "Vendedor";
  return ROTULOS[cargo] ?? cargo;
}

export function ehGestor(cargo: string | null | undefined): boolean {
  return cargo === "gerente_comercial";
}

export function ehGerencia(cargo: string | null | undefined): boolean {
  return !!cargo && (CARGOS_GERENCIA as readonly string[]).includes(cargo);
}

export function podeEscreverGestao(cargo: string | null | undefined): boolean {
  return !!cargo && (CARGOS_GESTAO_ESCRITA as readonly string[]).includes(cargo);
}

/** Pessoa mínima para agrupar (espelha as colunas de profiles). */
export interface PessoaEquipe {
  id: string;
  nome_completo: string;
  email: string;
  cargo: string;
  ativo: boolean;
  gestor_id: string | null;
  area_id: string | null;
  /** Sessão WAHA atribuída (STK-1, STK-2...), quando a tela mostra. */
  whatsapp_instance?: string | null;
}

export interface AreaEquipe {
  id: string;
  nome: string;
  ativo: boolean;
}

export interface GrupoGestor<T extends PessoaEquipe = PessoaEquipe> {
  gestor: T;
  membros: T[];
}

export interface GrupoArea<T extends PessoaEquipe = PessoaEquipe> {
  /** null = grupo "Sem área" (quem ainda não foi classificado). */
  area: AreaEquipe | null;
  gestores: GrupoGestor<T>[];
  /** Pessoas da área sem gestor definido (ou cujo gestor é de outra área). */
  semGestor: T[];
}

/**
 * Agrupa as pessoas do jeito que a sócia descreveu:
 * Área → Gestores → equipe de cada um. Diretoria (admin/diretor) NÃO
 * entra nos grupos — fica acima das áreas. Gestor sem ninguém aparece
 * com membros vazio (a equipe dele ainda está sendo montada).
 */
export function agruparEquipes<T extends PessoaEquipe>(
  pessoas: T[],
  areas: AreaEquipe[]
): GrupoArea<T>[] {
  const areaPorId = new Map(areas.map((a) => [a.id, a]));
  const membros = pessoas.filter((p) => p.cargo !== "admin" && p.cargo !== "diretor");
  const gestores = membros.filter((p) => ehGestor(p.cargo));
  const gestorPorId = new Map(gestores.map((g) => [g.id, g]));

  const grupos = new Map<string, GrupoArea<T>>();
  const chave = (areaId: string | null) => areaId ?? "__sem_area__";
  const grupoDe = (areaId: string | null): GrupoArea<T> => {
    const k = chave(areaId);
    let g = grupos.get(k);
    if (!g) {
      g = {
        area: areaId ? areaPorId.get(areaId) ?? null : null,
        gestores: [],
        semGestor: [],
      };
      grupos.set(k, g);
    }
    return g;
  };

  for (const g of gestores) grupoDe(g.area_id).gestores.push({ gestor: g, membros: [] });
  const grupoGestor = new Map<string, GrupoGestor<T>>();
  grupos.forEach((g) =>
    g.gestores.forEach((gg) => grupoGestor.set(gg.gestor.id, gg))
  );

  for (const p of membros) {
    if (ehGestor(p.cargo)) continue;
    const gestor = p.gestor_id ? gestorPorId.get(p.gestor_id) : undefined;
    // Só entra na equipe do gestor se for da MESMA área; senão aparece
    // em "sem gestor" da própria área para a gestão corrigir o vínculo.
    if (gestor && gestor.area_id === p.area_id) {
      grupoGestor.get(gestor.id)!.membros.push(p);
    } else {
      grupoDe(p.area_id).semGestor.push(p);
    }
  }

  const ordenado: GrupoArea<T>[] = [];
  grupos.forEach((g) => ordenado.push(g));
  ordenado.sort((a, b) => {
    if (a.area === null) return 1;
    if (b.area === null) return -1;
    return a.area.nome.localeCompare(b.area.nome);
  });
  for (const g of ordenado) {
    g.gestores.sort((a, b) => a.gestor.nome_completo.localeCompare(b.gestor.nome_completo));
    g.gestores.forEach((gg) =>
      gg.membros.sort((a, b) => a.nome_completo.localeCompare(b.nome_completo))
    );
    g.semGestor.sort((a, b) => a.nome_completo.localeCompare(b.nome_completo));
  }
  return ordenado;
}

export interface DadosPessoaNova {
  nome?: string;
  email?: string;
  cargo?: string;
  area_id?: string | null;
  gestor_id?: string | null;
}

/**
 * Valida o cadastro/edição de uma pessoa. Retorna a lista de erros
 * (vazia = válido). Regras da Fase 1:
 * - nome e e-mail obrigatórios na criação;
 * - cargo precisa ser uma função de equipe conhecida;
 * - quem NÃO é gestor precisa de um gestor_id que seja gerente_comercial;
 * - gestor não tem gestor_id (ele é o topo da própria equipe).
 */
export function validarPessoa(
  dados: DadosPessoaNova,
  pessoas: PessoaEquipe[],
  criacao: boolean
): string[] {
  const erros: string[] = [];
  if (criacao) {
    if (!dados.nome?.trim()) erros.push("Nome é obrigatório.");
    if (!dados.email?.trim() || !dados.email.includes("@"))
      erros.push("E-mail válido é obrigatório.");
  }
  if (dados.cargo !== undefined && dados.cargo !== null) {
    if (!(CARGOS_EQUIPE as readonly string[]).includes(dados.cargo)) {
      erros.push(`Cargo inválido: ${dados.cargo}.`);
    } else if (dados.cargo === "gerente_comercial") {
      if (dados.gestor_id) erros.push("Gestor não fica sob outro gestor.");
    } else {
      if (!dados.gestor_id) {
        erros.push("Quem não é gestor precisa de um gestor responsável.");
      } else {
        const gestor = pessoas.find((p) => p.id === dados.gestor_id);
        if (!gestor || !ehGestor(gestor.cargo))
          erros.push("O gestor responsável precisa ser um gerente comercial.");
      }
    }
  }
  return erros;
}
