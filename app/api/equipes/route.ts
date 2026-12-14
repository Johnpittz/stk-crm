import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { agruparEquipes, type PessoaEquipe } from '@/lib/equipes/tipos'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    
    // Verifica sessão
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })
    }

    // Busca perfil do usuário logado
    const { data: meuPerfil } = await supabase
      .from('profiles')
      .select('id, nome_completo, cargo, gestor_id, area_id')
      .eq('id', user.id)
      .single()

    if (!meuPerfil) {
      return NextResponse.json({ error: 'Perfil não encontrado' }, { status: 404 })
    }

    // Se for diretoria, vê todas as equipes
    const isDiretoria = ['diretor', 'admin'].includes(meuPerfil.cargo)
    const isGestor = ['gerente_comercial'].includes(meuPerfil.cargo)
    
    // Busca a equipe (Fase 1: assistente/auxiliar entram como membros,
    // com o cargo próprio no selo; acesso segue o de vendedor)
    let vendedoresQuery = supabase
      .from('profiles')
      .select('id, nome_completo, email, cargo, ativo, created_at, gestor_id, area_id')
      .in('cargo', ['vendedor', 'assistente', 'auxiliar'])

    if (!isDiretoria) {
      vendedoresQuery = vendedoresQuery.eq('gestor_id', user.id)
    }

    const { data: vendedores, error: vError } = await vendedoresQuery
      .order('nome_completo')
      .limit(100)

    if (vError) {
      return NextResponse.json({ error: vError.message }, { status: 500 })
    }

    // Se o gestor também tem carteira (como Gabriel), inclui ele na lista
    let todosVendedores = vendedores || []
    if (isGestor && !isDiretoria) {
      const gestorNaLista = todosVendedores.find(v => v.id === user.id)
      if (!gestorNaLista) {
        todosVendedores = [{
          id: meuPerfil.id,
          nome_completo: meuPerfil.nome_completo,
          email: '',
          cargo: meuPerfil.cargo,
          ativo: true,
          created_at: new Date().toISOString(),
          gestor_id: null,
          area_id: meuPerfil.area_id ?? null
        }, ...todosVendedores]
      }
    }

    // Para cada vendedor, busca stats em PARALELO (4 queries por vendedor, todas juntas)
    const vendedoresComStats = await Promise.all(
      todosVendedores.map(async (v) => {
        const [
          { count: totalClientes },
          { count: totalVendas },
          { data: vendasData },
          { count: clientesAtivos },
        ] = await Promise.all([
          supabase.from('clientes').select('*', { count: 'exact', head: true }).eq('vendedor_responsavel_id', v.id),
          supabase.from('vendas').select('*', { count: 'exact', head: true }).eq('vendedor_id', v.id),
          supabase.from('vendas').select('valor_final').eq('vendedor_id', v.id).eq('status', 'confirmada').limit(500),
          supabase.from('clientes').select('*', { count: 'exact', head: true }).eq('vendedor_responsavel_id', v.id).eq('status', 'ativo'),
        ]);

        const faturamento = vendasData?.reduce((sum, v) => sum + (v.valor_final || 0), 0) || 0;

        return {
          ...v,
          stats: {
            total_clientes: totalClientes || 0,
            clientes_ativos: clientesAtivos || 0,
            total_vendas: totalVendas || 0,
            faturamento,
          },
        };
      })
    )

    // Stats gerais da equipe
    const statsGerais = vendedoresComStats.reduce((acc, v) => ({
      total_vendedores: acc.total_vendedores + 1,
      total_clientes: acc.total_clientes + v.stats.total_clientes,
      clientes_ativos: acc.clientes_ativos + v.stats.clientes_ativos,
      total_vendas: acc.total_vendas + v.stats.total_vendas,
      faturamento_total: acc.faturamento_total + v.stats.faturamento
    }), {
      total_vendedores: 0,
      total_clientes: 0,
      clientes_ativos: 0,
      total_vendas: 0,
      faturamento_total: 0
    })

    // Visão agrupada (só diretoria): Área → Gestores → equipes.
    // Os membros carregam as stats; os gestores entram como cabeçalho.
    let grupos = null
    if (isDiretoria) {
      const [{ data: gestoresData }, { data: areasData }] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, nome_completo, email, cargo, ativo, created_at, gestor_id, area_id')
          .eq('cargo', 'gerente_comercial'),
        supabase.from('areas').select('id, nome, ativo').order('nome'),
      ])
      const pessoas = [
        ...(gestoresData ?? []).map((g: any) => ({ ...g, gestor_id: g.gestor_id ?? null, area_id: g.area_id ?? null })),
        ...vendedoresComStats.map((v: any) => ({ ...v, gestor_id: v.gestor_id ?? null, area_id: v.area_id ?? null })),
      ]
      grupos = agruparEquipes(pessoas as PessoaEquipe[], (areasData ?? []) as any)
    }

    return NextResponse.json({
      gestor: {
        id: meuPerfil.id,
        nome: meuPerfil.nome_completo,
        cargo: meuPerfil.cargo,
        is_diretoria: isDiretoria
      },
      vendedores: vendedoresComStats,
      stats: statsGerais,
      grupos
    })
  } catch (err) {
    console.error('Erro no endpoint de equipes:', err)
    return NextResponse.json({ error: 'Erro interno do servidor' }, { status: 500 })
  }
}
