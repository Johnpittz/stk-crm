"use client";
/**
 * Formulário "Cadastrar cliente e usina" do painel Sigma (2026-12-28,
 * fase de escrita). Espelha o formulário da Solzi (mapa em
 * goals/stk-crm/files/sigma-solzi-fluxo-cadastro.md) e enfileira o
 * cadastro em sigma_cadastros (migration 118) para o robô executar no
 * portal — o cadastro NÃO é enviado à Solzi na hora.
 *
 * Fluxo: preencher → conferência (com a declaração de autorização,
 * lição da pré-conferência da AXS) → enfileirar. Se o cliente já existe
 * no CRM, a busca pré-preenche e o cadastro já nasce com o cliente_id;
 * se é cliente novo, a linha em clientes é criada no envio, para a
 * usina voltar da sincronização já vinculada.
 */
import { useMemo, useState } from "react";
import { CheckCircle2, Loader2, Search, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { diferencialCliente } from "@/lib/sigma/mapear";
import {
  MARCAS_INVERSOR_SUGERIDAS,
  montarPayloadCadastro,
  validarCadastroSigma,
  type FormCadastroSigma,
} from "@/lib/sigma/cadastro";

export interface ClienteParaCadastro {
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

const INPUT =
  "h-9 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white placeholder:text-white/30 focus:border-[#3B64CF]/60 focus:outline-none";
const LABEL = "block text-xs font-medium text-white/50 mb-1";

const FORM_VAZIO: FormCadastroSigma = {
  nome: "",
  email: "",
  cpf: "",
  celular: "",
  marca: "",
  modelo: "",
  potenciaKwp: "",
  dataInstalacao: "",
  usuarioPortal: "",
  senhaPortal: "",
  temInternet: true,
};

export function CadastroForm({
  clientes,
  onCriado,
  onCancelar,
}: {
  clientes: ClienteParaCadastro[];
  onCriado: () => void;
  onCancelar: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [form, setForm] = useState<FormCadastroSigma>(FORM_VAZIO);
  const [busca, setBusca] = useState("");
  const [selecionado, setSelecionado] = useState<ClienteParaCadastro | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [autorizado, setAutorizado] = useState(false);
  const [erros, setErros] = useState<string[]>([]);
  const [erroEnvio, setErroEnvio] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const set = (campo: keyof FormCadastroSigma, valor: string | boolean) => {
    setForm((atual) => ({ ...atual, [campo]: valor }));
    if (campo === "nome" && selecionado && valor !== selecionado.nome_razao_social) {
      setSelecionado(null);
    }
  };

  const resultadosBusca =
    busca.trim().length >= 2 && !selecionado
      ? clientes
          .filter((c) =>
            (c.nome_razao_social ?? "")
              .toLowerCase()
              .includes(busca.trim().toLowerCase())
          )
          .slice(0, 6)
      : [];

  const escolherCliente = (c: ClienteParaCadastro) => {
    setSelecionado(c);
    setBusca("");
    setForm((atual) => ({
      ...atual,
      nome: c.nome_razao_social ?? atual.nome,
      email: c.email ?? atual.email,
      cpf: c.cnpj_cpf ?? atual.cpf,
      celular: c.telefone ?? c.celular ?? c.whatsapp ?? atual.celular,
    }));
  };

  const irParaConferencia = () => {
    const problemas = validarCadastroSigma(form);
    setErros(problemas);
    if (problemas.length === 0) setConferindo(true);
  };

  const enfileirar = async () => {
    setEnviando(true);
    setErroEnvio(null);
    try {
      const payload = montarPayloadCadastro(form);
      let clienteId = selecionado?.id ?? null;

      if (!clienteId) {
        const { data, error } = await supabase
          .from("clientes")
          .insert({
            nome_razao_social: payload.cliente.nome,
            email: payload.cliente.email,
            telefone: payload.cliente.celular,
            cnpj_cpf: payload.cliente.cpf,
            tipo_cliente: payload.cliente.cpf ? "pf" : "pj",
            origem_lead: "cadastro",
          })
          .select("id")
          .single();
        if (error) throw new Error(`Não consegui criar o cliente no CRM: ${error.message}`);
        clienteId = data.id as string;
      }

      const { data: emAndamento } = await supabase
        .from("sigma_cadastros")
        .select("id")
        .eq("cliente_id", clienteId)
        .in("status", ["pendente", "enviando"])
        .limit(1);
      if (emAndamento && emAndamento.length > 0) {
        throw new Error(
          "Já existe um cadastro em andamento para este cliente na fila. Aguarde ele concluir antes de enviar outro."
        );
      }

      const { error } = await supabase
        .from("sigma_cadastros")
        .insert({ cliente_id: clienteId, payload });
      if (error) throw new Error(`Não consegui enfileirar o cadastro: ${error.message}`);
      onCriado();
    } catch (e) {
      setErroEnvio(e instanceof Error ? e.message : "Erro ao enfileirar o cadastro");
      setEnviando(false);
    }
  };

  if (conferindo) {
    const linhas: Array<[string, string]> = [
      ["Cliente", form.nome],
      ["E-mail", form.email],
      ["CPF", form.cpf || "— (opcional, não informado)"],
      ["Celular / WhatsApp", form.celular],
      ["Marca do inversor", form.marca],
      ["Modelo do inversor", form.modelo],
      ["Potência da usina", `${form.potenciaKwp} kWp`],
      ["Data de instalação", form.dataInstalacao || "— (não informada)"],
      ["Usuário da plataforma do inversor", form.usuarioPortal],
      ["Senha da plataforma do inversor", "••••••••"],
      ["Internet no local", form.temInternet ? "Sim" : "Não — cadastro fica pendente na Solzi"],
      [
        "Cliente no CRM",
        selecionado
          ? `Existente: ${selecionado.nome_razao_social}`
          : "Novo — será criado no CRM ao enfileirar",
      ],
    ];
    return (
      <div className="rounded-xl border border-[#3B64CF]/40 bg-[#3B64CF]/[0.06] p-4">
        <h2 className="text-base font-semibold text-white">
          Confira antes de enfileirar
        </h2>
        <p className="mt-0.5 text-sm text-white/50">
          O robô vai digitar exatamente isto no portal da Solzi. Erro aqui
          vira cadastro errado lá — confira com calma.
        </p>
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {linhas.map(([rotulo, valor]) => (
            <div key={rotulo} className="flex flex-col">
              <dt className="text-xs text-white/40">{rotulo}</dt>
              <dd className="text-sm text-white">{valor}</dd>
            </div>
          ))}
        </dl>
        <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm text-white/80">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B64CF]"
            checked={autorizado}
            onChange={(e) => setAutorizado(e.target.checked)}
          />
          Declaro que estou autorizado a cadastrar este cliente e os dados
          de acesso à plataforma do inversor.
        </label>
        {erroEnvio && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {erroEnvio}
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={enfileirar}
            disabled={!autorizado || enviando}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-[#3B64CF] px-4 text-sm font-medium text-white transition-colors hover:bg-[#3357b8] disabled:opacity-40"
          >
            {enviando ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Enfileirar cadastro
          </button>
          <button
            onClick={() => setConferindo(false)}
            disabled={enviando}
            className="h-9 rounded-lg border border-white/10 px-4 text-sm text-white/70 transition-colors hover:text-white disabled:opacity-40"
          >
            Voltar e corrigir
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">
            Cadastrar cliente e usina na Solzi
          </h2>
          <p className="mt-0.5 text-sm text-white/50">
            Preencha como faria no portal da Solzi — quem cadastra lá é o
            robô, a partir desta fila. A senha do inversor é apagada do CRM
            assim que o cadastro é concluído.
          </p>
        </div>
        <button
          onClick={onCancelar}
          aria-label="Fechar o formulário"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-white/50 transition-colors hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="relative mt-4">
        <label className={LABEL}>Cliente já existe no CRM? Busque para pré-preencher</label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
          <input
            type="text"
            className={`${INPUT} pl-8`}
            placeholder="Buscar pelo nome do cliente"
            value={selecionado ? selecionado.nome_razao_social ?? "" : busca}
            onChange={(e) => {
              setSelecionado(null);
              setBusca(e.target.value);
            }}
          />
          {resultadosBusca.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-white/10 bg-slate-900 shadow-xl">
              {resultadosBusca.map((c) => (
                <button
                  key={c.id}
                  onClick={() => escolherCliente(c)}
                  className="block w-full px-3 py-2 text-left transition-colors hover:bg-white/5"
                >
                  <span className="block text-sm text-white/80">{c.nome_razao_social}</span>
                  <span className="block text-xs text-white/40">{diferencialCliente(c)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {selecionado && (
          <p className="mt-1 text-xs text-white/40">
            Vinculado ao cadastro existente: {diferencialCliente(selecionado)}. Se
            mudar o nome abaixo, o vínculo cai e vira cliente novo.
          </p>
        )}
      </div>

      <h3 className="mt-5 text-sm font-medium text-white/80">Dados do cliente</h3>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={LABEL}>Nome completo *</label>
          <input className={INPUT} value={form.nome} onChange={(e) => set("nome", e.target.value)} placeholder="Nome completo do cliente" />
        </div>
        <div>
          <label className={LABEL}>E-mail *</label>
          <input className={INPUT} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="cliente@email.com" />
        </div>
        <div>
          <label className={LABEL}>CPF (opcional)</label>
          <input className={INPUT} value={form.cpf} onChange={(e) => set("cpf", e.target.value)} placeholder="000.000.000-00" />
        </div>
        <div>
          <label className={LABEL}>Celular / WhatsApp *</label>
          <input className={INPUT} value={form.celular} onChange={(e) => set("celular", e.target.value)} placeholder="(62) 99999-9999" />
        </div>
      </div>

      <h3 className="mt-5 text-sm font-medium text-white/80">Dados da usina</h3>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={LABEL}>Marca do inversor *</label>
          <input className={INPUT} list="sigma-marcas-inversor" value={form.marca} onChange={(e) => set("marca", e.target.value)} placeholder="Growatt, Solis, SAJ…" />
          <datalist id="sigma-marcas-inversor">
            {MARCAS_INVERSOR_SUGERIDAS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
        <div>
          <label className={LABEL}>Modelo do inversor *</label>
          <input className={INPUT} value={form.modelo} onChange={(e) => set("modelo", e.target.value)} placeholder="Ex.: MIN 5000TL-X" />
        </div>
        <div>
          <label className={LABEL}>Potência da usina (kWp) *</label>
          <input className={INPUT} inputMode="decimal" value={form.potenciaKwp} onChange={(e) => set("potenciaKwp", e.target.value)} placeholder="Ex.: 5,5" />
        </div>
        <div>
          <label className={LABEL}>Data de instalação (opcional)</label>
          <input className={INPUT} type="date" value={form.dataInstalacao} onChange={(e) => set("dataInstalacao", e.target.value)} />
        </div>
      </div>

      <h3 className="mt-5 text-sm font-medium text-white/80">Acesso à plataforma do inversor</h3>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={LABEL}>Usuário *</label>
          <input className={INPUT} value={form.usuarioPortal} onChange={(e) => set("usuarioPortal", e.target.value)} placeholder="E-mail ou usuário da plataforma do inversor" autoComplete="off" />
        </div>
        <div>
          <label className={LABEL}>Senha *</label>
          <input className={INPUT} type="password" value={form.senhaPortal} onChange={(e) => set("senhaPortal", e.target.value)} placeholder="Senha da plataforma do inversor" autoComplete="new-password" />
        </div>
      </div>
      <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-white/80">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B64CF]"
          checked={form.temInternet}
          onChange={(e) => set("temInternet", e.target.checked)}
        />
        A usina já tem acesso à internet no local
        {!form.temInternet && (
          <span className="text-white/40">
            — sem internet, o cadastro fica pendente na Solzi até a conexão ser instalada.
          </span>
        )}
      </label>

      {erros.length > 0 && (
        <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          <ul className="list-inside list-disc">
            {erros.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={irParaConferencia}
          className="h-9 rounded-lg bg-[#3B64CF] px-4 text-sm font-medium text-white transition-colors hover:bg-[#3357b8]"
        >
          Continuar para conferência
        </button>
        <button
          onClick={onCancelar}
          className="h-9 rounded-lg border border-white/10 px-4 text-sm text-white/70 transition-colors hover:text-white"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
