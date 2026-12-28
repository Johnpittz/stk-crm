"use client";
/**
 * PAINEL SIGMA (/sigma) — Projeto Sigma × Solzi (28/12/2026, Fase 1.5).
 *
 * Pedido do João: o Sigma ganha menu próprio na barra lateral (ao lado
 * de Clientes) e SAI da ficha do cliente. Esta tela é a visão da
 * carteira inteira de usinas monitoradas pela Solzi:
 * - totais (usinas, potência, gerando, precisam de atenção, mês);
 * - grade de usinas ordenada por atenção (parada primeiro), com o
 *   cliente vinculado, situação, última leitura e total do mês;
 * - fila de vínculo: usinas sem cliente, com busca de cliente e
 *   sugestão quando o nome combina;
 * - botão "Sincronizar agora" (o automático roda todo dia às 08:00).
 *
 * Os dados moram em sigma_usinas/sigma_leituras (migration 117) e a
 * sincronização NUNCA mexe em cliente_id nem em observacoes.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Link2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sun,
  TriangleAlert,
  Unlink,
  Zap,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  diferencialCliente,
  nomesCombinam,
  ordenarPorAtencao,
  statusDeSituacao,
  totalDoMes,
  ultimosDias,
  type StatusSigma,
} from "@/lib/sigma/mapear";
import type { SigmaLeitura, SigmaUsina } from "@/lib/sigma/tipos";
import type { PayloadCadastroSigma } from "@/lib/sigma/cadastro";
import {
  CadastroForm,
  type ClienteParaCadastro,
} from "@/components/features/sigma/cadastro-form";

const BTN =
  "flex items-center gap-1.5 h-8 px-3 text-sm rounded-lg font-medium transition-colors";

const COR_STATUS: Record<StatusSigma, string> = {
  Monitorando: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  "Com falha": "bg-amber-500/15 text-amber-300 border-amber-500/30",
  Parado: "bg-red-500/15 text-red-300 border-red-500/30",
  "Em instalação": "bg-blue-500/15 text-blue-300 border-blue-500/30",
  Desconhecido: "bg-white/10 text-white/60 border-white/15",
};

const FILTROS: Array<{ id: StatusSigma | "todas"; label: string }> = [
  { id: "todas", label: "Todas" },
  { id: "Monitorando", label: "Monitorando" },
  { id: "Com falha", label: "Com falha" },
  { id: "Parado", label: "Paradas" },
  { id: "Desconhecido", label: "Sem leitura firme" },
];

interface ClienteMini {
  id: string;
  nome_razao_social: string | null;
  email: string | null;
  cnpj_cpf: string | null;
  telefone: string | null;
  celular: string | null;
  whatsapp: string | null;
  cidade: string | null;
  estado: string | null;
  created_at: string | null;
}

interface SigmaCadastroItem {
  id: string;
  cliente_id: string | null;
  status: "pendente" | "enviando" | "criada" | "erro" | "manual";
  tentativas: number;
  erro: string | null;
  created_at: string;
  payload: PayloadCadastroSigma;
}

const COR_FILA: Record<SigmaCadastroItem["status"], { rotulo: string; classe: string }> = {
  pendente: {
    rotulo: "Na fila",
    classe: "bg-white/10 text-white/60 border-white/15",
  },
  enviando: {
    rotulo: "Cadastrando…",
    classe: "bg-blue-500/15 text-blue-300 border-blue-500/30",
  },
  criada: {
    rotulo: "Cadastrada",
    classe: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  erro: {
    rotulo: "Erro",
    classe: "bg-red-500/15 text-red-300 border-red-500/30",
  },
  manual: {
    rotulo: "Atenção manual",
    classe: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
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

export function PainelSigma() {
  const supabase = useMemo(() => createClient(), []);
  const [carregando, setCarregando] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [usinas, setUsinas] = useState<SigmaUsina[]>([]);
  const [clientes, setClientes] = useState<ClienteMini[]>([]);
  const [leituras, setLeituras] = useState<SigmaLeitura[]>([]);
  const [cadastros, setCadastros] = useState<SigmaCadastroItem[]>([]);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [filtro, setFiltro] = useState<StatusSigma | "todas">("todas");
  const [obsEditando, setObsEditando] = useState<Record<string, string>>({});
  const [salvandoObs, setSalvandoObs] = useState<string | null>(null);
  const [buscaVinculo, setBuscaVinculo] = useState<Record<string, string>>({});
  const [clienteEscolhido, setClienteEscolhido] = useState<
    Record<string, ClienteMini | null>
  >({});

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [us, cl, le, cd] = await Promise.all([
        supabase.from("sigma_usinas").select("*").order("nome"),
        supabase
          .from("clientes")
          .select(
            "id, nome_razao_social, email, cnpj_cpf, telefone, celular, whatsapp, cidade, estado, created_at"
          )
          .order("nome_razao_social"),
        supabase
          .from("sigma_leituras")
          .select("*")
          .order("data", { ascending: false })
          .limit(2000),
        supabase
          .from("sigma_cadastros")
          .select("id, cliente_id, status, tentativas, erro, created_at, payload")
          .order("created_at", { ascending: false })
          .limit(10),
      ]);
      if (us.error) throw new Error(us.error.message);
      if (cl.error) throw new Error(cl.error.message);
      if (le.error) throw new Error(le.error.message);
      if (cd.error) throw new Error(cd.error.message);
      setUsinas((us.data ?? []) as SigmaUsina[]);
      setClientes((cl.data ?? []) as ClienteMini[]);
      setLeituras((le.data ?? []) as SigmaLeitura[]);
      setCadastros((cd.data ?? []) as unknown as SigmaCadastroItem[]);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar o Sigma");
    } finally {
      setCarregando(false);
    }
  }, [supabase]);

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

  const definirVinculo = useCallback(
    async (usina: SigmaUsina, clienteId: string | null) => {
      const { error } = await supabase
        .from("sigma_usinas")
        .update({ cliente_id: clienteId })
        .eq("id", usina.id);
      if (error) {
        setErro(error.message);
        return;
      }
      setUsinas((atual) =>
        atual.map((u) => (u.id === usina.id ? { ...u, cliente_id: clienteId } : u))
      );
    },
    [supabase]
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
      setUsinas((atual) =>
        atual.map((u) => (u.id === usina.id ? { ...u, observacoes: texto || null } : u))
      );
    },
    [supabase, obsEditando]
  );

  const nomeCliente = useCallback(
    (id: string | null) =>
      clientes.find((c) => c.id === id)?.nome_razao_social ?? null,
    [clientes]
  );

  const anoMesAtual = useMemo(() => new Date().toISOString().slice(0, 7), []);

  const totais = useMemo(() => {
    const potencia = usinas.reduce((s, u) => s + (Number(u.potencia_kwp) || 0), 0);
    let monitorando = 0;
    let atencao = 0;
    for (const u of usinas) {
      const st = statusDeSituacao(u.situacao);
      if (st === "Monitorando") monitorando += 1;
      if (st === "Com falha" || st === "Parado") atencao += 1;
    }
    return {
      usinas: usinas.length,
      potencia,
      monitorando,
      atencao,
      mes: totalDoMes(leituras, anoMesAtual),
      semVinculo: usinas.filter((u) => !u.cliente_id).length,
    };
  }, [usinas, leituras, anoMesAtual]);

  const ultimaSync = useMemo(() => {
    if (usinas.length === 0) return null;
    return usinas.reduce(
      (max, u) => (u.sincronizado_em > max ? u.sincronizado_em : max),
      ""
    );
  }, [usinas]);

  const vinculadas = useMemo(
    () => ordenarPorAtencao(usinas.filter((u) => u.cliente_id)),
    [usinas]
  );
  const semVinculo = useMemo(() => usinas.filter((u) => !u.cliente_id), [usinas]);
  const vinculadasFiltradas = useMemo(
    () =>
      filtro === "todas"
        ? vinculadas
        : vinculadas.filter((u) => statusDeSituacao(u.situacao) === filtro),
    [vinculadas, filtro]
  );

  if (carregando) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-white/40">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando o Sigma…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
            <Sun className="h-5 w-5 text-amber-300" /> Projeto Sigma
          </h1>
          <p className="mt-1 text-sm text-white/50">
            Usinas monitoradas pela Solzi, espelhadas no CRM. A sincronização
            automática roda todo dia às 08:00.
            {ultimaSync && (
              <> Última sincronização: {new Date(ultimaSync).toLocaleString("pt-BR")}.</>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setMostrarForm((v) => !v)}
            className={`${BTN} bg-[#3B64CF] text-white hover:bg-[#3357b8]`}
          >
            <Plus className="h-3.5 w-3.5" />
            Cadastrar cliente e usina
          </button>
          <button
            onClick={sincronizarAgora}
            disabled={sincronizando}
            className={`${BTN} border border-white/10 text-white/70 hover:text-white disabled:opacity-50`}
          >
            {sincronizando ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Sincronizar agora
          </button>
        </div>
      </div>

      {erro && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {erro}
        </div>
      )}

      {mostrarForm && (
        <CadastroForm
          clientes={clientes as ClienteParaCadastro[]}
          onCriado={() => {
            setMostrarForm(false);
            void carregar();
          }}
          onCancelar={() => setMostrarForm(false)}
        />
      )}

      {cadastros.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-sm font-medium text-white/80">
            Cadastros enviados à Solzi pelo robô
          </p>
          <div className="mt-3 space-y-2">
            {cadastros.map((item) => {
              const st = COR_FILA[item.status];
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2"
                >
                  <p className="text-sm">
                    <span className="text-white">{item.payload.cliente.nome}</span>
                    <span className="text-white/40">
                      {" "}
                      · {item.payload.usina.marca} {item.payload.usina.modelo} ·{" "}
                      {fmtKwp(item.payload.usina.potencia_kwp)} ·{" "}
                      {new Date(item.created_at).toLocaleString("pt-BR")}
                    </span>
                    {item.erro && (
                      <span className="block text-xs text-red-300">{item.erro}</span>
                    )}
                  </p>
                  <span
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium ${st.classe}`}
                  >
                    {st.rotulo}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { rotulo: "Usinas", valor: String(totais.usinas) },
          { rotulo: "Potência total", valor: fmtKwp(totais.potencia) },
          { rotulo: "Monitorando", valor: String(totais.monitorando) },
          { rotulo: "Precisam de atenção", valor: String(totais.atencao) },
          { rotulo: "Gerado neste mês", valor: fmtKwh(totais.mes) },
          { rotulo: "Sem vínculo", valor: String(totais.semVinculo) },
        ].map((c) => (
          <div
            key={c.rotulo}
            className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3"
          >
            <p className="text-xs text-white/40">{c.rotulo}</p>
            <p className="mt-0.5 text-lg font-medium text-white">{c.valor}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFiltro(f.id)}
            className={`h-8 rounded-full border px-3 text-sm transition-colors ${
              filtro === f.id
                ? "border-[#3B64CF]/60 bg-[#3B64CF]/20 text-white"
                : "border-white/10 text-white/50 hover:text-white"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {vinculadasFiltradas.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
          <Sun className="h-6 w-6 text-white/25" />
          <p className="text-sm text-white/40">
            {vinculadas.length === 0
              ? "Nenhuma usina vinculada a um cliente ainda — vincule na fila abaixo."
              : "Nenhuma usina neste filtro."}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {vinculadasFiltradas.map((u) => {
          const status = statusDeSituacao(u.situacao);
          const doMes = leituras.filter((l) => l.solzi_usina_id === u.solzi_usina_id);
          const recentes = ultimosDias(doMes, 5);
          const cliente = nomeCliente(u.cliente_id);
          return (
            <div
              key={u.id}
              className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4"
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
                    {u.cliente_id && (
                      <Link
                        href={`/clientes/${u.cliente_id}`}
                        className="text-blue-300 hover:text-blue-200"
                      >
                        {cliente ?? "Cliente"}
                      </Link>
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
                    onClick={() => definirVinculo(u, null)}
                    title="Desvincular do cliente"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-white/50 transition-colors hover:text-white"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-white/[0.03] px-3 py-2">
                  <p className="text-xs text-white/40">Última leitura</p>
                  <p className="text-sm text-white">
                    {fmtKwh(u.ultima_leitura_kwh)}
                    <span className="text-white/40"> · {fmtData(u.ultima_leitura_data)}</span>
                  </p>
                </div>
                <div className="rounded-lg bg-white/[0.03] px-3 py-2">
                  <p className="text-xs text-white/40">Gerado neste mês</p>
                  <p className="text-sm text-white">
                    {fmtKwh(totalDoMes(doMes, anoMesAtual))}
                  </p>
                </div>
              </div>

              {recentes.length > 0 && (
                <p className="text-xs text-white/40">
                  Últimos dias:{" "}
                  {recentes
                    .map((l) => `${fmtData(l.data).slice(0, 5)}: ${fmtKwh(l.energia_kwh)}`)
                    .join(" · ")}
                </p>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label={`Observações de ${u.nome}`}
                  className="h-9 flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white placeholder:text-white/30 focus:border-[#3B64CF]/60 focus:outline-none"
                  placeholder="Observações da equipe (a sincronização não apaga)"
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
          );
        })}
      </div>

      {semVinculo.length > 0 && (
        <div className="rounded-xl border border-dashed border-white/15 p-4">
          <p className="flex items-center gap-2 text-sm font-medium text-white/80">
            <TriangleAlert className="h-4 w-4 text-amber-300" />
            Usinas aguardando vínculo ({semVinculo.length})
          </p>
          <p className="mt-0.5 text-xs text-white/40">
            Busque o cliente dono de cada usina e vincule — é feito uma vez; daí
            em diante a sincronização atualiza os dados sozinha.
          </p>
          <div className="mt-3 space-y-3">
            {semVinculo.map((u) => {
              const busca = buscaVinculo[u.id] ?? "";
              const escolhido = clienteEscolhido[u.id] ?? null;
              const resultados =
                busca.trim().length >= 2 && !escolhido
                  ? clientes
                      .filter((c) =>
                        (c.nome_razao_social ?? "")
                          .toLowerCase()
                          .includes(busca.trim().toLowerCase())
                      )
                      .slice(0, 6)
                  : [];
              const sugerido = clientes.find((c) =>
                nomesCombinam(u.nome, c.nome_razao_social ?? "")
              );
              return (
                <div key={u.id} className="rounded-lg bg-white/[0.03] px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm">
                      <span className="text-white">{u.nome}</span>
                      <span className="text-white/40">
                        {" "}
                        · {u.cidade ?? "—"}
                        {u.estado ? `/${u.estado}` : ""} · {fmtKwp(u.potencia_kwp)} ·{" "}
                        {statusDeSituacao(u.situacao)}
                      </span>
                    </p>
                  </div>
                  <div className="relative mt-2 flex gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
                      <input
                        type="text"
                        aria-label={`Buscar cliente para ${u.nome}`}
                        className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.04] pl-8 pr-3 text-sm text-white placeholder:text-white/30 focus:border-[#3B64CF]/60 focus:outline-none"
                        placeholder={
                          sugerido
                            ? `Sugestão: ${sugerido.nome_razao_social} — ou busque outro cliente`
                            : "Buscar o cliente dono desta usina"
                        }
                        value={escolhido ? escolhido.nome_razao_social ?? "" : busca}
                        onChange={(e) => {
                          setClienteEscolhido((atual) => ({ ...atual, [u.id]: null }));
                          setBuscaVinculo((atual) => ({
                            ...atual,
                            [u.id]: e.target.value,
                          }));
                        }}
                      />
                      {resultados.length > 0 && (
                        <div className="absolute left-0 right-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-white/10 bg-slate-900 shadow-xl">
                          {resultados.map((c) => (
                            <button
                              key={c.id}
                              onClick={() =>
                                setClienteEscolhido((atual) => ({
                                  ...atual,
                                  [u.id]: c,
                                }))
                              }
                              className="block w-full px-3 py-2 text-left transition-colors hover:bg-white/5"
                            >
                              <span className="block text-sm text-white/80">
                                {c.nome_razao_social}
                              </span>
                              <span className="block text-xs text-white/40">
                                {diferencialCliente(c)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {sugerido && !escolhido && (
                      <button
                        onClick={() =>
                          setClienteEscolhido((atual) => ({ ...atual, [u.id]: sugerido }))
                        }
                        className={`${BTN} border border-[#3B64CF]/40 text-blue-300 hover:text-blue-200`}
                      >
                        Usar sugestão
                      </button>
                    )}
                    <button
                      onClick={() => escolhido && definirVinculo(u, escolhido.id)}
                      disabled={!escolhido}
                      className={`${BTN} bg-[#3B64CF] text-white hover:bg-[#3357b8] disabled:opacity-40`}
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Vincular
                    </button>
                  </div>
                  {escolhido && (
                    <p className="mt-1.5 text-xs text-white/40">
                      Selecionado: {diferencialCliente(escolhido)} — confira
                      antes de vincular.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
