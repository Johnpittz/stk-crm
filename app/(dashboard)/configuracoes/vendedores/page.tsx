"use client";

/**
 * Configurações → Equipe (Equipes e Áreas, Fase 1).
 *
 * Substitui a antiga lista de vendedores: agora a gestão cadastra por
 * ÁREA → GESTOR → equipe (vendedor/assistente/auxiliar), do jeito que
 * a sócia pediu. Dados e regras vivem em /api/equipes/gestao e em
 * lib/equipes/tipos.ts (agruparEquipes/validarPessoa).
 *
 * Escrita (criar área, convidar, editar) só para admin/diretor — a
 * rota recusa os demais e a tela esconde os controles.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Users, Building2, MailPlus, Pencil } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  agruparEquipes,
  rotuloCargo,
  podeEscreverGestao,
  CARGOS_EQUIPE,
  type AreaEquipe,
  type PessoaEquipe,
} from "@/lib/equipes/tipos";

interface Pessoa extends PessoaEquipe {
  created_at?: string;
}

const selCls =
  "h-9 rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700";

export default function EquipePage() {
  const [areas, setAreas] = useState<AreaEquipe[]>([]);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [meuCargo, setMeuCargo] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [novaArea, setNovaArea] = useState("");
  const [editando, setEditando] = useState<string | null>(null);
  const [mostrarConvite, setMostrarConvite] = useState(false);
  const [convite, setConvite] = useState({
    nome: "",
    email: "",
    cargo: "vendedor",
    area_id: "",
    gestor_id: "",
  });
  const [salvando, setSalvando] = useState(false);

  const podeEscrever = podeEscreverGestao(meuCargo);
  const grupos = useMemo(() => agruparEquipes(pessoas, areas), [pessoas, areas]);
  const diretoria = pessoas.filter((p) => p.cargo === "admin" || p.cargo === "diretor");
  const gestores = pessoas.filter((p) => p.cargo === "gerente_comercial");

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const res = await fetch("/api/equipes/gestao");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao carregar a equipe");
      setAreas(json.areas ?? []);
      setPessoas(json.pessoas ?? []);
      setMeuCargo(json.meu_cargo ?? "");
      setErro("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar a equipe");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const chamar = async (method: string, body: unknown) => {
    const res = await fetch("/api/equipes/gestao", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 207) throw new Error(json.error || "Não consegui salvar.");
    if (json.error) setAviso(json.error);
    return json;
  };

  const criarArea = async () => {
    if (!novaArea.trim()) return;
    setSalvando(true);
    try {
      await chamar("POST", { acao: "criar_area", nome: novaArea.trim() });
      setNovaArea("");
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao criar a área");
    } finally {
      setSalvando(false);
    }
  };

  const alternarArea = async (area: AreaEquipe) => {
    try {
      await chamar("PATCH", { tipo: "area", id: area.id, ativo: !area.ativo });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao atualizar a área");
    }
  };

  const enviarConvite = async () => {
    setSalvando(true);
    setErro("");
    try {
      await chamar("POST", {
        acao: "convidar",
        nome: convite.nome,
        email: convite.email,
        cargo: convite.cargo,
        area_id: convite.area_id || null,
        gestor_id: convite.cargo === "gerente_comercial" ? null : convite.gestor_id || null,
      });
      setAviso(`Convite enviado para ${convite.email}. A pessoa define a própria senha pelo e-mail.`);
      setConvite({ nome: "", email: "", cargo: "vendedor", area_id: "", gestor_id: "" });
      setMostrarConvite(false);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao convidar");
    } finally {
      setSalvando(false);
    }
  };

  const salvarEdicao = async (p: Pessoa, patch: Partial<Pessoa>) => {
    try {
      await chamar("PATCH", { tipo: "pessoa", id: p.id, ...patch });
      setEditando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao salvar a pessoa");
    }
  };

  const linhaPessoa = (p: Pessoa, indent = false) => (
    <div
      key={p.id}
      className={`flex flex-wrap items-center gap-2 py-2 ${indent ? "pl-6" : ""} ${
        p.ativo ? "" : "opacity-50"
      }`}
    >
      <div className="h-8 w-8 rounded-full bg-[#15317B] flex items-center justify-center text-white text-sm font-semibold shrink-0">
        {p.nome_completo?.charAt(0).toUpperCase() || "?"}
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-sm truncate">{p.nome_completo}</p>
        <p className="text-xs text-slate-500 truncate">{p.email}</p>
      </div>
      <Badge variant="secondary">{rotuloCargo(p.cargo)}</Badge>
      {!p.ativo && <Badge variant="secondary">Inativo</Badge>}
      {podeEscrever &&
        (editando === p.id ? (
          <span className="flex flex-wrap items-center gap-1">
            <select
              className={selCls}
              defaultValue={p.cargo}
              id={`cargo-${p.id}`}
              aria-label="Cargo"
            >
              {CARGOS_EQUIPE.map((c) => (
                <option key={c} value={c}>
                  {rotuloCargo(c)}
                </option>
              ))}
            </select>
            <select
              className={selCls}
              defaultValue={p.area_id ?? ""}
              id={`area-${p.id}`}
              aria-label="Área"
            >
              <option value="">Sem área</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nome}
                </option>
              ))}
            </select>
            <select
              className={selCls}
              defaultValue={p.gestor_id ?? ""}
              id={`gestor-${p.id}`}
              aria-label="Gestor responsável"
            >
              <option value="">Sem gestor</option>
              {gestores
                .filter((g) => g.id !== p.id)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.nome_completo}
                  </option>
                ))}
            </select>
            <Button
              size="sm"
              onClick={() => {
                const cargo = (document.getElementById(`cargo-${p.id}`) as HTMLSelectElement).value;
                const area_id = (document.getElementById(`area-${p.id}`) as HTMLSelectElement).value;
                const gestor_id = (document.getElementById(`gestor-${p.id}`) as HTMLSelectElement).value;
                salvarEdicao(p, {
                  cargo,
                  area_id: area_id || null,
                  gestor_id: cargo === "gerente_comercial" ? null : gestor_id || null,
                });
              }}
            >
              Salvar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditando(null)}>
              Cancelar
            </Button>
          </span>
        ) : (
          <span className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => setEditando(p.id)}>
              <Pencil className="h-3.5 w-3.5 mr-1" /> Editar
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => salvarEdicao(p, { ativo: !p.ativo })}
            >
              {p.ativo ? "Desativar" : "Reativar"}
            </Button>
          </span>
        ))}
    </div>
  );

  if (carregando) {
    return (
      <div className="flex items-center justify-center h-[50vh]">
        <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="h-6 w-6 text-[#15317B]" /> Equipe
          </h1>
          <p className="text-sm text-slate-500">
            Áreas, gestores e as equipes de cada um — a função de cada pessoa define o nível de
            permissão.
          </p>
        </div>
        {podeEscrever && (
          <Button onClick={() => setMostrarConvite((v) => !v)}>
            <MailPlus className="h-4 w-4 mr-2" /> Nova pessoa
          </Button>
        )}
      </div>

      {erro && <div className="rounded-md bg-red-50 p-3 text-sm text-red-600">{erro}</div>}
      {aviso && (
        <div className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-700">{aviso}</div>
      )}

      {mostrarConvite && podeEscrever && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Convidar pessoa</CardTitle>
            <CardDescription>
              Ela recebe um e-mail e define a própria senha. Gestor nasce sem gestor; os demais
              precisam de um gestor responsável.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <Label>Nome completo</Label>
              <Input
                value={convite.nome}
                onChange={(e) => setConvite({ ...convite, nome: e.target.value })}
                placeholder="Ex.: Pedro Silva"
              />
            </div>
            <div>
              <Label>E-mail</Label>
              <Input
                type="email"
                value={convite.email}
                onChange={(e) => setConvite({ ...convite, email: e.target.value })}
                placeholder="pedro@empresa.com.br"
              />
            </div>
            <div>
              <Label>Função</Label>
              <select
                className={`${selCls} w-full`}
                value={convite.cargo}
                onChange={(e) => setConvite({ ...convite, cargo: e.target.value })}
              >
                {CARGOS_EQUIPE.map((c) => (
                  <option key={c} value={c}>
                    {rotuloCargo(c)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Área</Label>
              <select
                className={`${selCls} w-full`}
                value={convite.area_id}
                onChange={(e) => setConvite({ ...convite, area_id: e.target.value })}
              >
                <option value="">Sem área</option>
                {areas
                  .filter((a) => a.ativo)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nome}
                    </option>
                  ))}
              </select>
            </div>
            {convite.cargo !== "gerente_comercial" && (
              <div>
                <Label>Gestor responsável</Label>
                <select
                  className={`${selCls} w-full`}
                  value={convite.gestor_id}
                  onChange={(e) => setConvite({ ...convite, gestor_id: e.target.value })}
                >
                  <option value="">Selecione o gestor</option>
                  {gestores.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nome_completo}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="md:col-span-2 flex gap-2">
              <Button onClick={enviarConvite} disabled={salvando}>
                {salvando ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Enviar convite
              </Button>
              <Button variant="ghost" onClick={() => setMostrarConvite(false)}>
                Cancelar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Building2 className="h-4 w-4" /> Áreas
          </CardTitle>
          <CardDescription>Cada área tem seus gestores, e cada gestor a própria equipe.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {areas.map((a) => (
              <span
                key={a.id}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${
                  a.ativo ? "border-slate-300" : "border-slate-200 text-slate-400"
                }`}
              >
                {a.nome}
                <span className="text-xs text-slate-500">
                  {pessoas.filter((p) => p.area_id === a.id).length} pessoa(s)
                </span>
                {podeEscrever && (
                  <button
                    className="text-xs underline text-slate-500"
                    onClick={() => alternarArea(a)}
                  >
                    {a.ativo ? "desativar" : "reativar"}
                  </button>
                )}
              </span>
            ))}
            {!areas.length && <p className="text-sm text-slate-500">Nenhuma área criada ainda.</p>}
          </div>
          {podeEscrever && (
            <div className="flex gap-2">
              <Input
                value={novaArea}
                onChange={(e) => setNovaArea(e.target.value)}
                placeholder="Nome da nova área (ex.: Administrativo)"
                className="max-w-xs"
              />
              <Button variant="outline" onClick={criarArea} disabled={salvando || !novaArea.trim()}>
                <Plus className="h-4 w-4 mr-1" /> Criar área
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {diretoria.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Diretoria</CardTitle>
            <CardDescription>Acima das áreas — enxergam a empresa toda.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y">{diretoria.map((p) => linhaPessoa(p))}</CardContent>
        </Card>
      )}

      {grupos.map((g) => (
        <Card key={g.area?.id ?? "sem-area"}>
          <CardHeader>
            <CardTitle className="text-base">{g.area ? g.area.nome : "Sem área"}</CardTitle>
            <CardDescription>
              {g.gestores.length} gestor(es) nesta área
              {g.area === null ? " — classifique as pessoas para montar as equipes" : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {g.gestores.map((gg) => (
              <div key={gg.gestor.id} className="rounded-lg border p-3">
                {linhaPessoa(gg.gestor)}
                <div className="divide-y border-t mt-1">
                  {gg.membros.map((m) => linhaPessoa(m, true))}
                  {!gg.membros.length && (
                    <p className="pl-6 py-2 text-sm text-slate-400">
                      Equipe vazia por enquanto.
                    </p>
                  )}
                </div>
              </div>
            ))}
            {g.semGestor.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-medium text-amber-800 mb-1">Sem gestor definido</p>
                <div className="divide-y">{g.semGestor.map((m) => linhaPessoa(m))}</div>
              </div>
            )}
            {!g.gestores.length && !g.semGestor.length && (
              <p className="text-sm text-slate-400">Ninguém nesta área ainda.</p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
