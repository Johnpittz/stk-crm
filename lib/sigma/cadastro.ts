/**
 * Projeto Sigma × Solzi — CADASTRO (fase de escrita, 2026-12-28).
 *
 * Funções puras do formulário "Cadastrar cliente e usina" do painel
 * /sigma: validação, montagem do payload da fila (sigma_cadastros,
 * migration 118) e a remoção da senha do payload após o sucesso.
 * O mapa do formulário da Solzi está em
 * workspace/goals/stk-crm/files/sigma-solzi-fluxo-cadastro.md.
 */

/** Dados do formulário, como digitados (strings; potência como texto). */
export interface FormCadastroSigma {
  nome: string;
  email: string;
  cpf: string;
  celular: string;
  marca: string;
  modelo: string;
  potenciaKwp: string;
  dataInstalacao: string; // AAAA-MM-DD ou ""
  usuarioPortal: string;
  senhaPortal: string;
  temInternet: boolean;
}

/** Payload que vai para sigma_cadastros.payload (o robô consome). */
export interface PayloadCadastroSigma {
  cliente: {
    nome: string;
    email: string;
    cpf: string | null;
    celular: string; // só dígitos
  };
  usina: {
    marca: string;
    modelo: string;
    potencia_kwp: number;
    data_instalacao: string | null; // AAAA-MM-DD
  };
  acesso: {
    usuario: string;
    /** Só até o robô concluir: com o sucesso, o payload é reescrito sem ela. */
    senha: string | null;
    tem_internet: boolean;
  };
  /** Preenchido pelo robô quando ele captura o resultado no portal. */
  resultado?: {
    solzi_cliente_id?: string | null;
    mensagem?: string | null;
    em?: string;
  };
}

/** Marcas sugeridas (a Solzi aceita texto livre; a lista padroniza a grafia). */
export const MARCAS_INVERSOR_SUGERIDAS = [
  "Growatt",
  "Solis",
  "SAJ",
  "Sungrow",
  "Huawei",
  "Fronius",
  "WEG",
  "Deye",
] as const;

function soDigitos(v: string): string {
  return v.replace(/\D/g, "");
}

/** Valida CPF pelos dígitos verificadores (o portal rejeita CPF inválido). */
export function cpfValido(cpf: string): boolean {
  const d = soDigitos(cpf);
  if (d.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(d)) return false; // todos iguais
  const digito = (base: string, pesoInicial: number) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (pesoInicial - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  if (digito(d.slice(0, 9), 10) !== Number(d[9])) return false;
  return digito(d.slice(0, 10), 11) === Number(d[10]);
}

/**
 * Valida o formulário e devolve a lista de problemas (vazia = válido).
 * Espelha as obrigatoriedades do formulário da Solzi, com o acréscimo
 * do CPF com dígito verificador quando preenchido (é opcional lá).
 */
export function validarCadastroSigma(f: FormCadastroSigma): string[] {
  const erros: string[] = [];
  if (f.nome.trim().length < 3) erros.push("Nome completo do cliente é obrigatório.");
  const email = f.email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
    erros.push("E-mail do cliente inválido.");
  const cpf = f.cpf.trim();
  if (cpf && !cpfValido(cpf)) erros.push("CPF inválido — confira os dígitos.");
  const cel = soDigitos(f.celular);
  if (cel.length < 10 || cel.length > 13)
    erros.push("Celular/WhatsApp do cliente é obrigatório (DDD + número).");
  if (!f.marca.trim()) erros.push("Marca do inversor é obrigatória.");
  if (!f.modelo.trim()) erros.push("Modelo do inversor é obrigatório.");
  const pot = Number(f.potenciaKwp.replace(",", "."));
  if (!f.potenciaKwp.trim() || Number.isNaN(pot) || pot <= 0)
    erros.push("Potência da usina (kWp) deve ser um número maior que zero.");
  if (!f.usuarioPortal.trim())
    erros.push("Usuário da plataforma do inversor é obrigatório.");
  if (!f.senhaPortal) erros.push("Senha da plataforma do inversor é obrigatória.");
  return erros;
}

/** Monta o payload da fila a partir do formulário já validado. */
export function montarPayloadCadastro(f: FormCadastroSigma): PayloadCadastroSigma {
  const cpf = soDigitos(f.cpf);
  return {
    cliente: {
      nome: f.nome.trim(),
      email: f.email.trim(),
      cpf: cpf ? cpf : null,
      celular: soDigitos(f.celular),
    },
    usina: {
      marca: f.marca.trim(),
      modelo: f.modelo.trim(),
      potencia_kwp: Number(f.potenciaKwp.replace(",", ".")),
      data_instalacao: f.dataInstalacao ? f.dataInstalacao : null,
    },
    acesso: {
      usuario: f.usuarioPortal.trim(),
      senha: f.senhaPortal,
      tem_internet: f.temInternet,
    },
  };
}

/**
 * Devolve o payload SEM a senha — é o que o robô grava de volta na fila
 * quando o cadastro é concluído (a senha fica só na Solzi).
 */
export function payloadSemSenha(
  p: PayloadCadastroSigma
): PayloadCadastroSigma {
  return { ...p, acesso: { ...p.acesso, senha: null } };
}
