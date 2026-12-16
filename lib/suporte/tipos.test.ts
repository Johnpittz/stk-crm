import { describe, it, expect } from "vitest";
import {
  agruparConversas,
  ehSuporte,
  totalNaoLidas,
  validarTextoSuporte,
  type MensagemSuporte,
} from "./tipos";

function msg(
  parcial: Partial<MensagemSuporte> & { usuario_id: string }
): MensagemSuporte {
  return {
    id: Math.random().toString(36).slice(2),
    autor: "usuario",
    texto: "oi",
    lida: false,
    created_at: "2026-12-16T10:00:00Z",
    ...parcial,
  };
}

describe("ehSuporte", () => {
  it("aceita admin e diretor (qualquer caixa)", () => {
    expect(ehSuporte("admin")).toBe(true);
    expect(ehSuporte("Diretor")).toBe(true);
    expect(ehSuporte("ADMIN")).toBe(true);
  });

  it("recusa os demais cargos e vazio", () => {
    expect(ehSuporte("vendedor")).toBe(false);
    expect(ehSuporte("gerente_comercial")).toBe(false);
    expect(ehSuporte("")).toBe(false);
    expect(ehSuporte(null)).toBe(false);
    expect(ehSuporte(undefined)).toBe(false);
  });
});

describe("validarTextoSuporte", () => {
  it("aceita texto normal e devolve aparado", () => {
    expect(validarTextoSuporte("  não consigo salvar  ")).toBe(
      "não consigo salvar"
    );
  });

  it("recusa vazio, não-string e texto gigante", () => {
    expect(validarTextoSuporte("")).toBeNull();
    expect(validarTextoSuporte("   ")).toBeNull();
    expect(validarTextoSuporte(42)).toBeNull();
    expect(validarTextoSuporte(null)).toBeNull();
    expect(validarTextoSuporte("a".repeat(2001))).toBeNull();
    expect(validarTextoSuporte("a".repeat(2000))).toBe("a".repeat(2000));
  });
});

describe("agruparConversas", () => {
  const perfis = [
    { id: "u1", nome_completo: "Ana", email: "ana@stk.com", cargo: "vendedor" },
    { id: "u2", nome_completo: "Beto", email: "beto@stk.com", cargo: "assistente" },
  ];

  it("agrupa por usuário, conta não lidas do usuário e ordena pela mais recente", () => {
    const conversas = agruparConversas(
      [
        msg({ usuario_id: "u1", created_at: "2026-12-16T10:00:00Z" }),
        msg({
          usuario_id: "u1",
          autor: "suporte",
          texto: "já vejo",
          created_at: "2026-12-16T10:05:00Z",
        }),
        msg({
          usuario_id: "u1",
          texto: "obrigado",
          lida: true,
          created_at: "2026-12-16T10:06:00Z",
        }),
        msg({
          usuario_id: "u2",
          texto: "erro no disparo",
          created_at: "2026-12-16T11:00:00Z",
        }),
      ],
      perfis
    );

    expect(conversas).toHaveLength(2);
    // u2 tem a mensagem mais recente → vem primeiro
    expect(conversas[0].usuario_id).toBe("u2");
    expect(conversas[0].nome).toBe("Beto");
    expect(conversas[0].nao_lidas).toBe(1);
    expect(conversas[0].ultima?.texto).toBe("erro no disparo");
    // u1: 1 não lida (a 1ª; a 3ª já foi lida; resposta do suporte não conta)
    expect(conversas[1].usuario_id).toBe("u1");
    expect(conversas[1].nao_lidas).toBe(1);
    expect(conversas[1].total).toBe(3);
    expect(conversas[1].ultima?.texto).toBe("obrigado");
    expect(totalNaoLidas(conversas)).toBe(2);
  });

  it("usuário sem perfil continua aparecendo (nome = id)", () => {
    const conversas = agruparConversas([msg({ usuario_id: "uX" })], perfis);
    expect(conversas).toHaveLength(1);
    expect(conversas[0].nome).toBe("uX");
  });

  it("sem mensagens, sem conversas", () => {
    expect(agruparConversas([], perfis)).toEqual([]);
    expect(totalNaoLidas([])).toBe(0);
  });
});
