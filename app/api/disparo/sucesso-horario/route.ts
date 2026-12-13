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

export const dynamic = "force-dynamic";

const PAGINA = 1000;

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

export async function GET() {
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

    const logs = await buscarPaginado<LogDisparoHorario>((inicio, fim) =>
      admin
        .from("disparo_logs")
        .select("campaign_id, contact_phone, status, step_type, detail, ack_status, created_at")
        .order("id", { ascending: true })
        .range(inicio, fim),
    );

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
      buscarPaginado<{ atendimento_id: string; remetente: string | null; origem: string | null; created_at: string | null }>(
        (inicio, fim) =>
          admin
            .from("atendimento_mensagens")
            .select("atendimento_id, remetente, origem, created_at")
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
      });
    }

    const resultado = agregarSucessoPorHorario(logs, mensagens);
    return NextResponse.json(resultado);
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Erro ao montar o sucesso por horário" },
      { status: 500 },
    );
  }
}
