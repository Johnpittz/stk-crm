import { describe, expect, it } from "vitest";
import {
  cpfValido,
  montarPayloadCadastro,
  payloadSemSenha,
  validarCadastroSigma,
  type FormCadastroSigma,
} from "./cadastro";

const FORM_OK: FormCadastroSigma = {
  nome: "Maria da Silva",
  email: "maria@email.com",
  cpf: "",
  celular: "(62) 98159-8253",
  marca: "Growatt",
  modelo: "MIN 5000TL-X",
  potenciaKwp: "5,5",
  dataInstalacao: "",
  usuarioPortal: "maria@email.com",
  senhaPortal: "segredo123",
  temInternet: true,
};

describe("cpfValido", () => {
  it("aceita CPF com dígitos verificadores corretos", () => {
    // 529.982.247-25 é o exemplo clássico de CPF válido
    expect(cpfValido("52998224725")).toBe(true);
    expect(cpfValido("529.982.247-25")).toBe(true);
  });

  it("rejeita dígitos repetidos e dígito errado", () => {
    expect(cpfValido("11111111111")).toBe(false);
    expect(cpfValido("52998224726")).toBe(false);
    expect(cpfValido("123")).toBe(false);
  });
});

describe("validarCadastroSigma", () => {
  it("formulário completo sem CPF passa (CPF é opcional)", () => {
    expect(validarCadastroSigma(FORM_OK)).toEqual([]);
  });

  it("aponta todos os obrigatórios de uma vez", () => {
    const erros = validarCadastroSigma({
      nome: "",
      email: "x",
      cpf: "",
      celular: "",
      marca: "",
      modelo: "",
      potenciaKwp: "",
      dataInstalacao: "",
      usuarioPortal: "",
      senhaPortal: "",
      temInternet: true,
    });
    expect(erros.length).toBe(8);
  });

  it("CPF preenchido inválido bloqueia; potência zero também", () => {
    expect(
      validarCadastroSigma({ ...FORM_OK, cpf: "11111111111" })
    ).toEqual(["CPF inválido — confira os dígitos."]);
    expect(
      validarCadastroSigma({ ...FORM_OK, potenciaKwp: "0" })
    ).toEqual(["Potência da usina (kWp) deve ser um número maior que zero."]);
  });
});

describe("montarPayloadCadastro", () => {
  it("normaliza celular, CPF e potência", () => {
    const p = montarPayloadCadastro({
      ...FORM_OK,
      cpf: "529.982.247-25",
      dataInstalacao: "2026-01-10",
    });
    expect(p.cliente.celular).toBe("62981598253");
    expect(p.cliente.cpf).toBe("52998224725");
    expect(p.usina.potencia_kwp).toBe(5.5);
    expect(p.usina.data_instalacao).toBe("2026-01-10");
    expect(p.acesso.senha).toBe("segredo123");
  });

  it("CPF vazio vira null e data vazia vira null", () => {
    const p = montarPayloadCadastro(FORM_OK);
    expect(p.cliente.cpf).toBeNull();
    expect(p.usina.data_instalacao).toBeNull();
  });
});

describe("payloadSemSenha", () => {
  it("apaga a senha sem tocar no resto", () => {
    const p = montarPayloadCadastro(FORM_OK);
    const sem = payloadSemSenha(p);
    expect(sem.acesso.senha).toBeNull();
    expect(sem.cliente).toEqual(p.cliente);
    expect(sem.usina).toEqual(p.usina);
    expect(p.acesso.senha).toBe("segredo123"); // original intacto
  });
});
