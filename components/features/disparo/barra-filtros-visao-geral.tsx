"use client";

/**
 * BARRA DE FILTROS DA VISÃO GERAL (13/12/2026, complemento pedido pelo
 * João às 11:19 — ele abriu a Visão Geral e cobrou: "não tem filtro
 * nenhum nessa tela"). UMA barra no topo da aba, ACIMA do Painel de
 * Envios, valendo para a tela INTEIRA: os cartões do Painel, a
 * Atividade recente e o bloco "Sucesso por horário" recalculam com o
 * mesmo recorte.
 *
 * As dimensões e as opções são AS MESMAS da barra da aba Disparos
 * (tipo, status, sessão, período, busca) e a lógica é a compartilhada
 * de lib/disparo/filtros-disparos.ts — nada de regra duplicada.
 * Diferença de escopo, documentada: no bloco de horário só entram
 * tipo/sessão/período (status e busca são da LISTA de disparos, não
 * da métrica) — quem monta a chamada é o SucessoPorHorario.
 */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FILTROS_DISPAROS_INICIAL,
  FILTROS_STATUS,
  filtrosDisparosAtivos,
  type FiltrosDisparos,
} from "@/lib/disparo/filtros-disparos";

export function BarraFiltrosVisaoGeral({
  filtros,
  onChange,
  sessoes,
}: {
  filtros: FiltrosDisparos;
  onChange: (f: FiltrosDisparos) => void;
  /** sessões presentes nos disparos carregados (vêm do Painel) */
  sessoes: string[];
}) {
  const ativos = filtrosDisparosAtivos(filtros);
  const trigger =
    "bg-white/5 border-white/10 text-white";
  // Sem aria-label aqui: a <section> da página já rotula a região
  // ("Filtros da visão geral") e esta barra vive dentro dela.
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label className="text-xs text-white/40">Tipo</Label>
          <Select
            value={filtros.tipo}
            onValueChange={(v) =>
              onChange({ ...filtros, tipo: v as FiltrosDisparos["tipo"] })
            }
          >
            <SelectTrigger className={`w-[170px] ${trigger}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos os tipos</SelectItem>
              <SelectItem value="massa">Em massa</SelectItem>
              <SelectItem value="avulso">Avulso</SelectItem>
              <SelectItem value="remarketing">Remarketing</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-white/40">Status</Label>
          <Select
            value={filtros.status}
            onValueChange={(v) =>
              onChange({ ...filtros, status: v as FiltrosDisparos["status"] })
            }
          >
            <SelectTrigger className={`w-[170px] ${trigger}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTROS_STATUS.map((f) => (
                <SelectItem key={f.valor} value={f.valor}>
                  {f.valor === "todos" ? "Todos os status" : f.rotulo}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-white/40">Sessão</Label>
          <Select
            value={filtros.sessao}
            onValueChange={(v) => onChange({ ...filtros, sessao: v })}
          >
            <SelectTrigger className={`w-[150px] ${trigger}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas as sessões</SelectItem>
              {sessoes.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-white/40">Período</Label>
          <Select
            value={filtros.periodo}
            onValueChange={(v) =>
              onChange({ ...filtros, periodo: v as FiltrosDisparos["periodo"] })
            }
          >
            <SelectTrigger className={`w-[180px] ${trigger}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tudo">Todo o período</SelectItem>
              <SelectItem value="hoje">Hoje</SelectItem>
              <SelectItem value="7d">Últimos 7 dias</SelectItem>
              <SelectItem value="30d">Últimos 30 dias</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1 flex-1 min-w-[220px]">
          <Label className="text-xs text-white/40">Buscar</Label>
          <Input
            value={filtros.busca}
            onChange={(e) => onChange({ ...filtros, busca: e.target.value })}
            placeholder="Nome do disparo ou da campanha…"
            className="bg-white/5 border-white/10 text-white placeholder:text-white/30"
          />
        </div>
        {ativos && (
          <Button
            variant="outline"
            onClick={() => onChange(FILTROS_DISPAROS_INICIAL)}
            className="border-white/20 text-white/70 hover:text-white"
          >
            Limpar filtros
          </Button>
        )}
      </div>
      {ativos && (
        <p className="text-xs text-white/40" aria-live="polite">
          Filtros valendo para toda a Visão Geral: Painel de Envios,
          Atividade recente e Sucesso por horário (neste, só tipo, sessão
          e período — status e busca são da lista de disparos).
        </p>
      )}
    </div>
  );
}
