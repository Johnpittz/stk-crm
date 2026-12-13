/**
 * GET /api/disparo/sucesso-horario — métrica "Sucesso por horário" da
 * Visão Geral do /disparo (13/12/2026, pedido do João): em qual hora
 * do dia os disparos rendem mais.
 *
 * Por que uma rota (e não o cliente lendo as tabelas): as respostas
 * vivem em atendimento_mensagens, cuja RLS é por vendedor — a leitura
 * global é o padrão service_role das rotas de atendimento. A rota
 * devolve SÓ os agregados por hora (nenhum telefone, nenhuma
 * mensagem), calculados pela lib pura lib/disparo/sucesso-horario.ts.
 *
 * Buscas paginadas de 1.000 em 1.000 (teto do PostgREST), como o
 * Painel de Envios faz para os pares "sem WhatsApp": disparo_logs
 * inteiro (colunas leves), as mensagens de disparo e de cliente dos
 * atendimentos, e o mapa atendimento → telefone.
 *
 * RECORTE (complemento 13/12/2026 — barra de filtros da Visão Geral):
 * os parâmetros opcionais `tipo`, `sessao` e `periodo` restringem a
 * métrica às campanhas que casam, resolvidos com a MESMA lógica pura
 * da barra (lib/disparo/filtros-disparos.ts): tipo pela coluna `tipo`
 * (com a convenção de `tipoDoDisparo`), sessão pela `instancia` e
 * período pela `created_at` da campanha. Os campaign_ids que casam
 * restringem os disparo_logs (na memória, sobre a busca paginada de
 * sempre) e as âncoras de resposta (via campaign_id da mensagem de
 * disparo, na lib). Status e busca NÃO entram aqui — são filtros da
 * lista de campanhas, não da métrica. SEM parâmetros, o comportamento
 * é exatamente o original (nenhuma consulta a mais).
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import {
  agregarSucessoPorHorario,
  chaveTelefone,
  type LogDisparoHorario,
  type MensagemFioHorario,
} from "@/lib/disparo/sucesso-horario";
import {
  disparoNoPeriodo,
  tipoDoDisparo,
  type PeriodoFiltroDisparo,
} from "@/lib/disparo/filtros-disparos";

export const dynamic = "force-dynamic";

const PAGINA = 1000;
const PERIODOS_VALIDOS: PeriodoFiltroDisparo[] = ["hoje", "7d", "30d", "tudo"];
const TIPOS_VALIDOS = ["massa", "avulso", "remarketing"];

async function buscarPaginado<T>(
  montar: (inicio: number, fim: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const tudo: T[] = [];
  for (let inicio = 0; ; inicio += PAGINA) {
    const { data, error } = await montar(inicio, inicio + PAGINA - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    tudo.push(...data);
    if (data.length < PAGINA) break;
  }
  return tudo;
}

interface CampanhaRecorte {
  id: string;
  tipo?: string | null;
  instancia?: string | null;
  created_at?: string | null;
}

/**
 * Resolve os campaign_ids do recorte (tipo/sessão/período) a partir de
 * bulk_campaigns. Retorna null quando NÃO há recorte (sem parâmetros
 * ou tudo no padrão) — o chamador segue o caminho original.
 */
async function resolverRecorte(
  admin: ReturnType<typeof createAdminClient>,
  params: URLSearchParams | null,
): Promise<Set<string> | null> {
  // Valor fora do vocabulário (tipo/período) é IGNORADO — volta para o
  // padrão em vez de zerar a métrica por um parâmetro digitado errado.
  const tipoBruto = params?.get("tipo") || "todos";
  const tipo = TIPOS_VALIDOS.includes(tipoBruto) ? tipoBruto : "todos";
  const sessao = params?.get("sessao") || "todas";
  const periodoBruto = params?.get("periodo") || "tudo";
  const periodo = (
    PERIODOS_VALIDOS.includes(periodoBruto as PeriodoFiltroDisparo)
      ? periodoBruto
      : "tudo"
  ) as PeriodoFiltroDisparo;
  if (tipo === "todos" && sessao === "todas" && periodo === "tudo") {
    return null;
  }
  const campanhas = await buscarPaginado<CampanhaRecorte>((inicio, fim) =>
    admin
      .from("bulk_campaigns")
      .select("id, tipo, instancia, created_at")
      .order("id", { ascending: true })
      .range(inicio, fim),
  );
  const agora = new Date();
  const ids = new Set<string>();
  for (const c of campanhas) {
    if (!c?.id) continue;
    if (tipo !== "todos" && tipoDoDisparo(c) !== tipo) continue;
    if (sessao !== "todas" && (c.instancia || "") !== sessao) continue;
    if (!disparoNoPeriodo(c.created_at, periodo, agora)) continue;
    ids.add(c.id);
  }
  return ids;
}

export async function GET(req: Request) {
  try {
    const supabaseUser = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabaseUser.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const admin = createAdminClient();

    // Parâmetros do recorte vêm da query string (o NextRequest da
    // produção é um Request — ler de `req.url` serve para os dois).
    let params: URLSearchParams | null = null;
    try {
      params = new URL(req.url).searchParams;
    } catch {
      params = null;
    }
    const permitidas = await resolverRecorte(admin, params);

    const logsBrutos = await buscarPaginado<LogDisparoHorario>((inicio, fim) =>
      admin
        .from("disparo_logs")
        .select("campaign_id, contact_phone, status, step_type, detail, ack_status, created_at")
        .order("id", { ascending: true })
        .range(inicio, fim),
    );
    const logs = permitidas
      ? logsBrutos.filter(
          (l) => l.campaign_id != null && permitidas.has(l.campaign_id),
        )
      : logsBrutos;

    // O fio é do telefone: cada mensagem entra com a chave canônica
    // do telefone do atendimento dela (fios da mesma pessoa se juntam).
    const atendimentos = await buscarPaginado<{ id: string; telefone_cliente: string | null }>(
      (inicio, fim) =>
        admin
          .from("atendimentos")
          .select("id, telefone_cliente")
          .order("id", { ascending: true })
          .range(inicio, fim),
    );
    const telefonePorAtendimento = new Map<string, string>();
    for (const a of atendimentos) {
      const chave = chaveTelefone(a.telefone_cliente);
      if (a.id && chave) telefonePorAtendimento.set(a.id, chave);
    }

    const buscarMensagens = (filtro: { coluna: string; valor: string }) =>
      buscarPaginado<{ atendimento_id: string; remetente: string | null; origem: string | null; created_at: string | null; campaign_id: string | null }>(
        (inicio, fim) =>
          admin
            .from("atendimento_mensagens")
            .select("atendimento_id, remetente, origem, created_at, campaign_id")
            .eq(filtro.coluna, filtro.valor)
            .order("id", { ascending: true })
            .range(inicio, fim),
      );

    const [deDisparo, deCliente] = await Promise.all([
      buscarMensagens({ coluna: "origem", valor: "disparo" }),
      buscarMensagens({ coluna: "remetente", valor: "cliente" }),
    ]);

    const mensagens: MensagemFioHorario[] = [];
    for (const m of [...deDisparo, ...deCliente]) {
      const telefone = telefonePorAtendimento.get(m.atendimento_id);
      if (!telefone || !m.created_at) continue;
      mensagens.push({
        telefone,
        remetente: m.remetente,
        origem: m.origem,
        created_at: m.created_at,
        campaign_id: m.campaign_id,
      });
    }

    const resultado = agregarSucessoPorHorario(
      logs,
      mensagens,
      permitidas ? { campanhasPermitidas: permitidas } : undefined,
    );
    return NextResponse.json(resultado);
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Erro ao montar o sucesso por horário" },
      { status: 500 },
    );
  }
}
