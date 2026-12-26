"use client";
/**
 * ABA "SIGMA SOLAR" da pasta do cliente — Projeto Sigma × Solzi
 * (26/12/2026, Fase 1).
 *
 * Mostra as usinas da Solzi VINCULADAS a este cliente (espelho em
 * sigma_usinas/sigma_leituras, migration 117), com situação, última
 * leitura, total do mês e os últimos dias de geração. A sincronização
 * vem da API da Solzi (cron diário + botão "Sincronizar agora" →
 * /api/sigma/sincronizar); aqui nada é digitado à mão, exceto as
 * observações e o VÍNCULO: usinas sem vínculo aparecem no fim da aba
 * para a pessoa ligar a este cliente com um clique.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Link2,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Sun,
  Unlink,
  Zap,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  nomesCombinam,
  statusDeSituacao,
  totalDoMes,
  ultimosDias,
  type StatusSigma,
} from "@/lib/sigma/mapear";
import type { SigmaLeitura, SigmaUsina } from "@/lib/sigma/tipos";

const BTN =
  "flex items-center gap-1.5 h-8 px-3 text-sm rounded-lg font-medium transition-colors";

const COR_STATUS: Record<StatusSigma, string> = {
  Monitorando: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  "Com falha": "bg-amber-500/15 text-amber-300 border-amber-500/30",
  Parado: "bg-red-500/15 text-red-300 border-red-500/30",
  "Em instalação": "bg-blue-500/15 text-blue-300 border-blue-500/30",
  Desconhecido: "bg-white/10 text-white/60 border-white/15",
};

function fmtData(iso: string | null): string {
  if (!iso) return "—";
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

function fmtKwh(v: number | null): string {
  if (v === null || v === undefined) return "—";
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} kWh`;
}

function fmtKwp(v: number | null): string {
  if (v === null || v === undefined) return "—";
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} kWp`;
}

export function SigmaTab({
  clienteId,
  clienteNome,
}: {
  clienteId: string;
  clienteNome: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [carregando, setCarregando] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [vinculadas, setVinculadas] = useState<SigmaUsina[]>([]);
  const [semVinculo, setSemVinculo] = useState<SigmaUsina[]>([]);
  const [leituras, setLeituras] = useState<SigmaLeitura[]>([]);
  const [obsEditando, setObsEditando] = useState<Record<string, string>>({});
  const [salvandoObs, setSalvandoObs] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [vinc, sem] = await Promise.all([
        supabase
          .from("sigma_usinas")
          .select("*")
          .eq("cliente_id", clienteId)
          .order("nome"),
        supabase
          .from("sigma_usinas")
          .select("*")
          .is("cliente_id", null)
          .order("nome"),
      ]);
      if (vinc.error) throw new Error(vinc.error.message);
      if (sem.error) throw new Error(sem.error.message);
      const lista = (vinc.data ?? []) as SigmaUsina[];
      setVinculadas(lista);
      setSemVinculo((sem.data ?? []) as SigmaUsina[]);
      if (lista.length > 0) {
        const ids = lista.map((u) => u.solzi_usina_id);
        const { data, error } = await supabase
          .from("sigma_leituras")
          .select("*")
          .in("solzi_usina_id", ids)
          .order("data", { ascending: false })
          .limit(400);
        if (error) throw new Error(error.message);
        setLeituras((data ?? []) as SigmaLeitura[]);
      } else {
        setLeituras([]);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar o Sigma");
    } finally {
      setCarregando(false);
    }
  }, [supabase, clienteId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const sincronizarAgora = useCallback(async () => {
    setSincronizando(true);
    setErro(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error("Sessão expirada — entre de novo no CRM");
      const res = await fetch("/api/sigma/sincronizar", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const corpo = await res.json().catch(() => null);
      if (!res.ok || !corpo?.ok) {
        throw new Error(corpo?.error || `Falha na sincronização (HTTP ${res.status})`);
      }
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao sincronizar");
    } finally {
      setSincronizando(false);
    }
  }, [supabase, carregar]);

  const vincular = useCallback(
    async (usina: SigmaUsina) => {
      const { error } = await supabase
        .from("sigma_usinas")
        .update({ cliente_id: clienteId })
        .eq("id", usina.id);
      if (error) {
        setErro(error.message);
        return;
      }
      await carregar();
    },
    [supabase, clienteId, carregar]
  );

  const desvincular = useCallback(
    async (usina: SigmaUsina) => {
      const { error } = await supabase
        .from("sigma_usinas")
        .update({ cliente_id: null })
        .eq("id", usina.id);
      if (error) {
        setErro(error.message);
        return;
      }
      await carregar();
    },
    [supabase, carregar]
  );

  const salvarObs = useCallback(
    async (usina: SigmaUsina) => {
      setSalvandoObs(usina.id);
      const texto = obsEditando[usina.id] ?? usina.observacoes ?? "";
      const { error } = await supabase
        .from("sigma_usinas")
        .update({ observacoes: texto || null })
        .eq("id", usina.id);
      setSalvandoObs(null);
      if (error) {
        setErro(error.message);
        return;
      }
      setVinculadas((atual) =>
        atual.map((u) => (u.id === usina.id ? { ...u, observacoes: texto || null } : u))
      );
    },
    [supabase, obsEditando]
  );

  const ultimaSync = useMemo(() => {
    const todas = [...vinculadas, ...semVinculo];
    if (todas.length === 0) return null;
    return todas.reduce((max, u) => (u.sincronizado_em > max ? u.sincronizado_em : max), "");
  }, [vinculadas, semVinculo]);

  const anoMesAtual = useMemo(() => new Date().toISOString().slice(0, 7), []);

  if (carregando) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-white/40">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando o Sigma…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-white/50">
          Usinas monitoradas pela <span className="text-white/80">Solzi</span> —
          no CRM, o <span className="text-white/80">Projeto Sigma</span>.
          {ultimaSync && (
            <>
              {" "}
              Última sincronização:{" "}
              {new Date(ultimaSync).toLocaleString("pt-BR")}.
            </>
          )}
        </p>
        <button
          onClick={sincronizarAgora}
          disabled={sincronizando}
          className={`${BTN} bg-[#3B64CF] text-white hover:bg-[#3357b8] disabled:opacity-50`}
        >
          {sincronizando ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Sincronizar agora
        </button>
      </div>

      {erro && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {erro}
        </div>
      )}

      {vinculadas.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
          <Sun className="h-6 w-6 text-white/25" />
          <p className="text-sm text-white/40">
            Nenhuma usina da Solzi vinculada a este cliente ainda.
            {semVinculo.length > 0
              ? " Vincule uma das usinas abaixo — ou sincronize para atualizar a lista."
              : " Clique em Sincronizar agora para trazer as usinas da Solzi."}
          </p>
        </div>
      )}

      {vinculadas.map((u) => {
        const status = statusDeSituacao(u.situacao);
        const doMes = leituras.filter((l) => l.solzi_usina_id === u.solzi_usina_id);
        const recentes = ultimosDias(doMes, 7);
        return (
          <div
            key={u.id}
            className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium text-white">{u.nome}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-white/50">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" />
                    {u.cidade ?? "—"}
                    {u.estado ? `/${u.estado}` : ""}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Zap className="h-3 w-3" />
                    {fmtKwp(u.potencia_kwp)}
                  </span>
                  {u.inicio_operacao && (
                    <span>Em operação desde {fmtData(u.inicio_operacao)}</span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium ${COR_STATUS[status]}`}
                >
                  {status}
                </span>
                <button
                  onClick={() => desvincular(u)}
                  title="Desvincular deste cliente"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-white/50 transition-colors hover:text-white"
                >
                  <Unlink className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-white/[0.03] px-3 py-2">
                <p className="text-xs text-white/40">Última leitura</p>
                <p className="text-sm text-white">
                  {fmtKwh(u.ultima_leitura_kwh)}
                  <span className="text-white/40"> · {fmtData(u.ultima_leitura_data)}</span>
                </p>
              </div>
              <div className="rounded-lg bg-white/[0.03] px-3 py-2">
                <p className="text-xs text-white/40">Gerado neste mês</p>
                <p className="text-sm text-white">{fmtKwh(totalDoMes(doMes, anoMesAtual))}</p>
              </div>
              <div className="rounded-lg bg-white/[0.03] px-3 py-2">
                <p className="text-xs text-white/40">Últimos dias com leitura</p>
                <p className="text-sm text-white">
                  {recentes.length > 0
                    ? recentes
                        .map((l) => `${fmtData(l.data).slice(0, 5)}: ${fmtKwh(l.energia_kwh)}`)
                        .join(" · ")
                    : "—"}
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor={`sigma-obs-${u.id}`}
                className="mb-1 block text-xs text-white/50"
              >
                Observações (do CRM — a sincronização não apaga)
              </label>
              <div className="flex gap-2">
                <input
                  id={`sigma-obs-${u.id}`}
                  type="text"
                  className="h-9 flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-[#3B64CF]/60 focus:outline-none placeholder:text-white/30"
                  placeholder="Anotação da equipe sobre esta usina"
                  value={obsEditando[u.id] ?? u.observacoes ?? ""}
                  onChange={(e) =>
                    setObsEditando((atual) => ({ ...atual, [u.id]: e.target.value }))
                  }
                />
                <button
                  onClick={() => salvarObs(u)}
                  disabled={salvandoObs === u.id}
                  className={`${BTN} border border-white/10 text-white/70 hover:text-white disabled:opacity-50`}
                >
                  {salvandoObs === u.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Salvar
                </button>
              </div>
            </div>
          </div>
        );
      })}

      {semVinculo.length > 0 && (
        <div className="rounded-xl border border-dashed border-white/15 p-4">
          <p className="text-sm font-medium text-white/80">
            Usinas da Solzi aguardando vínculo
          </p>
          <p className="mt-0.5 text-xs text-white/40">
            Vincule a usina ao cliente dono dela — o vínculo é feito uma vez e a
            sincronização passa a atualizar os dados sozinha.
          </p>
          <div className="mt-3 space-y-2">
            {semVinculo.map((u) => {
              const sugere = nomesCombinam(u.nome, clienteNome);
              return (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2"
                >
                  <div className="text-sm">
                    <span className="text-white">{u.nome}</span>
                    <span className="text-white/40">
                      {" "}
                      · {u.cidade ?? "—"}
                      {u.estado ? `/${u.estado}` : ""} · {fmtKwp(u.potencia_kwp)}
                    </span>
                    {sugere && (
                      <span className="ml-2 rounded-full border border-[#3B64CF]/40 bg-[#3B64CF]/15 px-2 py-0.5 text-xs text-blue-300">
                        nome combina com este cliente
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => vincular(u)}
                    className={`${BTN} bg-[#3B64CF] text-white hover:bg-[#3357b8]`}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Vincular a este cliente
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
