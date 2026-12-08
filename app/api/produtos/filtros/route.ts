import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// GET /api/produtos/filtros - retorna apenas filtros disponíveis (buscado 1x na página)
export async function GET() {
  try {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
    }

    const { data: filtros, error } = await supabase
      .from('produtos')
      .select('categoria')
      .not('categoria', 'is', null)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const categorias = Array.from(new Set(filtros?.map(p => p.categoria).filter(Boolean) || [])).sort()

    // A tabela `produtos` só tem `categoria` — não existem `marca` nem
    // `status_produto`. O front só exibe os selects quando a lista não está vazia.
    return NextResponse.json({
      marcas: [],
      categorias,
      status: [],
    })
  } catch (err) {
    console.error('Erro no endpoint de filtros:', err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
