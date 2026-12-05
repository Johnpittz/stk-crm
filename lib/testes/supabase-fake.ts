/**
 * Fake de Supabase em memória — usado nos testes da Fase 6 (C4) para as rotas
 * de proposta e de oportunidade.
 *
 * Cobre o que essas rotas usam: `auth.getUser`, builder de query
 * (select/eq/in/order/limit/insert/upsert/single/maybeSingle) e o Storage
 * (`createBucket` + `upload`/`download`). Sem rede, sem credencial.
 *
 * Uso no teste:
 *   vi.mock("@/lib/supabase/server", async () => {
 *     const { cenario } = await import("@/lib/testes/supabase-fake");
 *     return { createClient: async () => ({ ... }) };
 *   });
 * e depois `import { cenario } from "@/lib/testes/supabase-fake"` normalmente.
 */

type Registro = Record<string, any>;

export interface CenarioFake {
  tabelas: Record<string, Registro[]>;
  estado: {
    usuario: Registro | null;
    seq: number;
    /** simula "tabela não existe" (migration não aplicada) */
    tabelaQuebrada: string | null;
    /** simula "não consegui criar o bucket" */
    bucketIndisponivel: boolean;
    /**
     * simula erro do PostgREST numa operação (ex.: 23505 unique violation,
     * 500 genérico). `operacao` casa com o tipo da mutação no builder ou
     * "select" quando não há mutação.
     */
    erroSimulado: {
      tabela: string;
      operacao: "select" | "insert" | "update" | "delete" | "upsert";
      error: Registro;
    } | null;
    buckets: Set<string>;
    arquivos: Map<string, Uint8Array>;
    uploads: string[];
  };
  builder: (tabela: string) => any;
  storage: {
    createBucket: (id: string) => Promise<{ data: any; error: any }>;
    from: (bucket: string) => {
      upload: (
        path: string,
        conteudo: any,
        opts?: any
      ) => Promise<{ data: any; error: any }>;
      download: (path: string) => Promise<{ data: any; error: any }>;
    };
  };
  limpar: () => void;
}

/**
 * Compara `.ilike(col, '%termo%')` (case-insensitive) e aceita o "!" do
 * not-ilike; padrão vazio casa tudo, como no PostgREST.
 */
function parseIlike(bruto: string): { negar: boolean; termo: string } {
  const p = String(bruto ?? "");
  const negar = p.startsWith("!");
  const semPrefixo = negar ? p.slice(1) : p;
  const termo = semPrefixo.replace(/^%+|%+$/g, "").toLowerCase();
  return { negar, termo };
}

function criarCenario(): CenarioFake {
  const tabelas: Record<string, Registro[]> = {
    profiles: [],
    clientes: [],
    oportunidades: [],
    oportunidade_historico: [],
    fila_propostas_axs: [],
    propostas: [],
    vendas: [],
    venda_itens: [],
  };

  const estado: CenarioFake["estado"] = {
    usuario: null,
    seq: 0,
    tabelaQuebrada: null,
    bucketIndisponivel: false,
    erroSimulado: null,
    buckets: new Set<string>(["propostas"]),
    arquivos: new Map<string, Uint8Array>(),
    uploads: [],
  };

  function builder(tabela: string) {
    const est: any = {
      filtros: [] as Array<{ tipo: string; campo: string; valor: any }>,
      ordem: null as null | { campo: string; asc: boolean },
      limite: null as number | null,
      /** `.range(de, ate)` — inclusivo nos dois lados, como o PostgREST. */
      intervalo: null as { de: number; ate: number } | null,
      cols: null as string | null,
      contar: false,
      mutacao: null as null | {
        tipo: string;
        payload: Registro;
        onConflict?: string;
      },
    };

    const erroTabela = () =>
      estado.tabelaQuebrada === tabela
        ? { message: `relation "public.${tabela}" does not exist`, code: "42P01" }
        : null;

    /** erroTabela + erroSimulado (23505, 500…) conforme a operação em curso. */
    const erroOperacao = () => {
      const erro = erroTabela();
      if (erro) return erro;
      const sim = estado.erroSimulado;
      if (!sim || sim.tabela !== tabela) return null;
      const operacao = est.mutacao?.tipo ?? "select";
      return sim.operacao === operacao ? sim.error : null;
    };

    /**
     * Resolve o valor de um campo, incluindo embed de FK (`clientes.nome`):
     * acha a linha referenciada pela FK da própria linha e devolve a coluna.
     * Heurística de FK: `clientes` → `cliente_id` (plural vira singular);
     * `profiles` tem mapeamento explícito (é `vendedor_id` em vendas/tarefas).
     */
    const FKS_CONHECIDAS: Record<string, string[]> = {
      profiles: ["vendedor_id", "profile_id", "user_id", "created_by"],
      clientes: ["cliente_id"],
    };
    const resolverValor = (linha: Registro, campo: string): any => {
      if (!campo.includes(".")) return linha[campo];
      const [tab, col] = campo.split(".");
      const candidatas =
        FKS_CONHECIDAS[tab] ?? [`${tab.replace(/s$/, "")}_id`, `${tab}_id`];
      const fk = candidatas.find((c) => linha[c] != null);
      if (!fk) return undefined;
      const ref = (tabelas[tab] ?? []).find((r) => r.id === linha[fk]);
      return ref ? ref[col] : undefined;
    };

    const filtrar = (): Registro[] => {
      let linhas = [...(tabelas[tabela] ?? [])];
      for (const f of est.filtros) {
        linhas = linhas.filter((l) => {
          const valorLinha = f.campo.includes(".")
            ? resolverValor(l, f.campo)
            : l[f.campo];
          if (f.tipo === "eq") return valorLinha === f.valor;
          if (f.tipo === "in") return (f.valor as any[]).includes(valorLinha);
          if (f.tipo === "gte")
            return valorLinha != null && valorLinha >= f.valor;
          if (f.tipo === "lte")
            return valorLinha != null && valorLinha <= f.valor;
          /** PostgREST `or=(a,b)`: alguma cláusula `campo.op.valor` casa? */
          if (f.tipo === "or")
            return String(f.valor).split(",").some((clausula: string) => {
              const [campo, op, ...resto] = clausula.split(".");
              const valor = resto.join(".");
              if (op === "eq") return l[campo] === valor;
              if (op === "neq") return l[campo] !== valor;
              if (op === "is")
                return valor === "null" ? l[campo] == null : l[campo] != null;
              if (op === "gte") return l[campo] != null && l[campo] >= valor;
              if (op === "lte") return l[campo] != null && l[campo] <= valor;
              if (op === "ilike") {
                const v = l[campo];
                if (typeof v !== "string") return false;
                const { negar, termo } = parseIlike(valor);
                if (!termo.length) return !negar;
                const bate = v.toLowerCase().includes(termo);
                return negar ? !bate : bate;
              }
              return false;
            });
          if (f.tipo === "ilike") {
            const v = valorLinha;
            if (typeof v !== "string") return false;
            const { negar, termo } = parseIlike(String(f.valor ?? ""));
            const achou = termo.length
              ? (negar ? !v.toLowerCase().includes(termo) : v.toLowerCase().includes(termo))
              : !negar;
            return achou;
          }
          return false;
        });
      }
      return linhas;
    };

    const agora = () => "2026-09-27T12:00:00.000Z";

    // PostgREST devolve SNAPSHOT (JSON), não a linha viva: sem isto, um
    // update no meio do teste reescreve o objeto que a rota leu antes.
    const copia = (registro: Registro) => structuredClone(registro);

    const executar = async (): Promise<Registro | Registro[] | null> => {
      if (erroOperacao()) return null;

      if (est.mutacao?.tipo === "insert") {
        // Batch: `.insert([a, b])` insere todas as linhas (1 insert só).
        const payload = est.mutacao.payload;
        const itens: Registro[] = Array.isArray(payload) ? payload : [payload];
        const novos = itens.map((p) => ({
          id: `id-${++estado.seq}`,
          created_at: agora(),
          updated_at: agora(),
          ...p,
        }));
        (tabelas[tabela] ??= []).push(...novos);
        return Array.isArray(payload) ? novos.map(copia) : copia(novos[0]);
      }

      const linhas = filtrar();

      // Agregados (`valor_final.sum(), count()`): devolve UMA linha sintética,
      // como o PostgREST faz — sem isto a rota de stats leria linhas crus.
      if (
        !est.mutacao &&
        typeof est.cols === "string" &&
        /[.(]\s*(sum|count|avg|min|max)\s*\(/i.test(est.cols)
      ) {
        const agregado: Registro = {};
        const soma = est.cols.match(/(\w+)\.sum\s*\(\s*\)/i);
        if (soma) {
          const col = soma[1];
          agregado.sum = linhas.reduce(
            (acc, l) => acc + (Number(l[col]) || 0),
            0
          );
        }
        if (/\bcount\s*\(\s*\)/i.test(est.cols)) agregado.count = linhas.length;
        return [agregado];
      }

      // count=exact é o total ANTES do limit (o Supabase devolve assim).
      est.ultimoCount = linhas.length;

      // PEDIDO 3 (11/10): DELETE com filtros (id + created_by)
      if (est.mutacao?.tipo === "delete") {
        const alvo = new Set(linhas);
        tabelas[tabela] = (tabelas[tabela] ?? []).filter((l) => !alvo.has(l));
        return null;
      }

      if (est.mutacao?.tipo === "update") {
        for (const linha of linhas) {
          Object.assign(linha, est.mutacao.payload, { updated_at: agora() });
        }
        return linhas[0] ? copia(linhas[0]) : null;
      }

      if (est.mutacao?.tipo === "upsert") {
        const payload = est.mutacao.payload;
        const chave = est.mutacao.onConflict;
        const lista = (tabelas[tabela] ??= []);
        const existente = chave
          ? lista.find((l) => l[chave] != null && l[chave] === payload[chave])
          : linhas[0];
        if (existente) {
          Object.assign(existente, payload, { updated_at: agora() });
          return copia(existente);
        }
        const novo: Registro = {
          id: `id-${++estado.seq}`,
          created_at: agora(),
          updated_at: agora(),
          ...payload,
        };
        lista.push(novo);
        return copia(novo);
      }

      let ordenadas = linhas;
      if (est.ordem) {
        const { campo, asc } = est.ordem;
        ordenadas.sort(
          (a, b) =>
            (a[campo] > b[campo] ? 1 : a[campo] < b[campo] ? -1 : 0) * (asc ? 1 : -1)
        );
      }
      if (est.limite != null) ordenadas = ordenadas.slice(0, est.limite);
      if (est.intervalo) {
        ordenadas = ordenadas.slice(est.intervalo.de, est.intervalo.ate + 1);
      }
      return ordenadas.map(copia);
    };

    const b: any = {
      select: (cols?: string, opts?: { count?: string }) => {
        if (typeof cols === "string") est.cols = cols;
        if (opts?.count === "exact") est.contar = true;
        return b;
      },
      eq: (campo: string, valor: any) => {
        est.filtros.push({ tipo: "eq", campo, valor });
        return b;
      },
      in: (campo: string, valor: any[]) => {
        est.filtros.push({ tipo: "in", campo, valor });
        return b;
      },
      gte: (campo: string, valor: any) => {
        est.filtros.push({ tipo: "gte", campo, valor });
        return b;
      },
      lte: (campo: string, valor: any) => {
        est.filtros.push({ tipo: "lte", campo, valor });
        return b;
      },
      /** PostgREST `.or("a.eq.1,b.is.null")` — alguma cláusula casa. */
      or: (valor: string) => {
        est.filtros.push({ tipo: "or", campo: "", valor });
        return b;
      },
      /** 15/10 — match parcial case-insensitive (nome do check-duplicate). */
      ilike: (campo: string, padrao: string) => {
        est.filtros.push({ tipo: "ilike", campo, valor: padrao });
        return b;
      },
      order: (campo: string, opts?: { ascending?: boolean }) => {
        est.ordem = { campo, asc: opts?.ascending !== false };
        return b;
      },
      limit: (n: number) => {
        est.limite = n;
        return b;
      },
      /** Busca em blocos (`lib/clientes/buscar-todos`) usa `.range()`. */
      range: (de: number, ate: number) => {
        est.intervalo = { de, ate };
        return b;
      },
      insert: (payload: Registro) => {
        est.mutacao = { tipo: "insert", payload };
        return b;
      },
      update: (payload: Registro) => {
        est.mutacao = { tipo: "update", payload };
        return b;
      },
      upsert: (payload: Registro, opts?: { onConflict?: string }) => {
        est.mutacao = { tipo: "upsert", payload, onConflict: opts?.onConflict };
        return b;
      },
      delete: () => {
        est.mutacao = { tipo: "delete", payload: {} as Registro };
        return b;
      },
      single: async () => {
        const erro = erroOperacao();
        if (erro) return { data: null, error: erro };
        const linha = await executar();
        const registro = Array.isArray(linha) ? linha[0] : linha;
        return registro
          ? { data: registro, error: null }
          : { data: null, error: { message: "0 rows", code: "PGRST116" } };
      },
      maybeSingle: async () => {
        const erro = erroOperacao();
        if (erro) return { data: null, error: erro };
        const linha = await executar();
        const registro = Array.isArray(linha) ? linha[0] ?? null : linha;
        return { data: registro, error: null };
      },
      // `return res(...)` é essencial: a rota chama `.then(({data}) => mapa)`
      // direto e precisa do VALOR de volta (o Supabase real devolve).
      then: (res: any, rej: any) =>
        executar()
          .then((saida) => {
            const erro = erroOperacao();
            return res(
              erro
                ? { data: null, error: erro, count: null }
                : {
                    data: saida,
                    error: null,
                    // count=exact: total de linhas que casam o filtro,
                    // antes do limit (mesmo comportamento do Supabase).
                    count: est.contar && !erro ? est.ultimoCount ?? null : null,
                  }
            );
          })
          .catch(rej),
    };
    return b;
  }

  const storage: CenarioFake["storage"] = {
    createBucket: async (id: string) => {
      if (estado.bucketIndisponivel) {
        return { data: null, error: { message: "permission denied for bucket" } };
      }
      if (estado.buckets.has(id)) {
        return { data: null, error: { message: "The resource already exists" } };
      }
      estado.buckets.add(id);
      return { data: { name: id }, error: null };
    },
    from: (bucket: string) => ({
      upload: async (path: string, conteudo: any) => {
        if (!estado.buckets.has(bucket)) {
          return { data: null, error: { message: `Bucket ${bucket} not found` } };
        }
        estado.uploads.push(`${bucket}/${path}`);
        estado.arquivos.set(path, new Uint8Array(conteudo));
        return { data: { path }, error: null };
      },
      download: async (path: string) => {
        const arquivo = estado.arquivos.get(path);
        return arquivo
          // Blob, igual ao Supabase real: `baixarArquivoFatura` chama
          // `data.arrayBuffer()` — Uint8Array não tem esse método.
          ? { data: new Blob([arquivo.slice()]), error: null }
          : { data: null, error: { message: "Object not found" } };
      },
      getPublicUrl: (path: string) => ({
        data: { publicUrl: `https://fake.local/storage/v1/object/public/media/${path}` },
      }),
    }),
  };

  const limpar = () => {
    for (const k of Object.keys(tabelas)) tabelas[k] = [];
    estado.usuario = null;
    estado.seq = 0;
    estado.tabelaQuebrada = null;
    estado.erroSimulado = null;
    estado.bucketIndisponivel = false;
    estado.buckets = new Set<string>(["propostas"]);
    estado.arquivos = new Map();
    estado.uploads = [];
  };

  return { tabelas, estado, builder, storage, limpar };
}

/** Singleton por arquivo de teste (cada teste roda isolado). */
export const cenario: CenarioFake = criarCenario();
