import { describe, it, expect } from "vitest";
import {
  agruparEquipes,
  validarPessoa,
  rotuloCargo,
  type PessoaEquipe,
  type AreaEquipe,
} from "./tipos";

const AREAS: AreaEquipe[] = [
  { id: "a-com", nome: "Comercial", ativo: true },
  { id: "a-adm", nome: "Administrativo", ativo: true },
];

function pessoa(p: Partial<PessoaEquipe> & { id: string }): PessoaEquipe {
  return {
    nome_completo: p.id,
    email: `${p.id}@x.com`,
    cargo: "vendedor",
    ativo: true,
    gestor_id: null,
    area_id: "a-com",
    ...p,
  };
}

// O exemplo do áudio da sócia: Carlos, Juliana e Patrícia gestores
// da mesma área, cada um com a própria equipe.
const PESSOAS: PessoaEquipe[] = [
  pessoa({ id: "dona", cargo: "diretor", area_id: null }),
  pessoa({ id: "carlos", nome_completo: "Carlos", cargo: "gerente_comercial" }),
  pessoa({ id: "juliana", nome_completo: "Juliana", cargo: "gerente_comercial" }),
  pessoa({ id: "patricia", nome_completo: "Patrícia", cargo: "gerente_comercial" }),
  pessoa({ id: "pedro", nome_completo: "Pedro", cargo: "vendedor", gestor_id: "carlos" }),
  pessoa({ id: "mariana", nome_completo: "Mariana", cargo: "assistente", gestor_id: "carlos" }),
  pessoa({ id: "lucas", nome_completo: "Lucas", cargo: "auxiliar", gestor_id: "juliana" }),
  pessoa({ id: "orfao", nome_completo: "Órfão", cargo: "vendedor", gestor_id: null }),
  pessoa({ id: "adm1", nome_completo: "Ana Adm", cargo: "assistente", area_id: "a-adm", gestor_id: null }),
];

describe("agruparEquipes", () => {
  const grupos = agruparEquipes(PESSOAS, AREAS);

  it("diretoria não entra nos grupos", () => {
    const todos = grupos.flatMap((g) => [
      ...g.gestores.map((x) => x.gestor.id),
      ...g.gestores.flatMap((x) => x.membros.map((m) => m.id)),
      ...g.semGestor.map((m) => m.id),
    ]);
    expect(todos).not.toContain("dona");
  });

  it("área Comercial tem os 3 gestores, cada um com sua equipe", () => {
    const com = grupos.find((g) => g.area?.nome === "Comercial")!;
    expect(com.gestores.map((x) => x.gestor.id)).toEqual(["carlos", "juliana", "patricia"]);
    const carlos = com.gestores.find((x) => x.gestor.id === "carlos")!;
    expect(carlos.membros.map((m) => m.id)).toEqual(["mariana", "pedro"]);
    const juliana = com.gestores.find((x) => x.gestor.id === "juliana")!;
    expect(juliana.membros.map((m) => m.id)).toEqual(["lucas"]);
    const patricia = com.gestores.find((x) => x.gestor.id === "patricia")!;
    expect(patricia.membros).toEqual([]);
  });

  it("quem não tem gestor cai em semGestor da própria área", () => {
    const com = grupos.find((g) => g.area?.nome === "Comercial")!;
    expect(com.semGestor.map((m) => m.id)).toEqual(["orfao"]);
    const adm = grupos.find((g) => g.area?.nome === "Administrativo")!;
    expect(adm.semGestor.map((m) => m.id)).toEqual(["adm1"]);
  });

  it("grupos ordenados por nome da área", () => {
    expect(grupos.map((g) => g.area?.nome)).toEqual(["Administrativo", "Comercial"]);
  });
});

describe("validarPessoa", () => {
  it("criação completa de vendedor sob gestor é válida", () => {
    expect(
      validarPessoa(
        { nome: "Novo", email: "n@x.com", cargo: "vendedor", gestor_id: "carlos", area_id: "a-com" },
        PESSOAS,
        true
      )
    ).toEqual([]);
  });

  it("vendedor sem gestor é inválido; gestor com gestor também", () => {
    expect(
      validarPessoa({ nome: "X", email: "x@x.com", cargo: "vendedor", gestor_id: null }, PESSOAS, true)
    ).toContain("Quem não é gestor precisa de um gestor responsável.");
    expect(
      validarPessoa(
        { nome: "X", email: "x@x.com", cargo: "gerente_comercial", gestor_id: "carlos" },
        PESSOAS,
        true
      )
    ).toContain("Gestor não fica sob outro gestor.");
  });

  it("gestor_id apontando para não-gestor é inválido; cargo desconhecido também", () => {
    expect(
      validarPessoa({ nome: "X", email: "x@x.com", cargo: "assistente", gestor_id: "pedro" }, PESSOAS, true)
    ).toContain("O gestor responsável precisa ser um gerente comercial.");
    expect(
      validarPessoa({ nome: "X", email: "x@x.com", cargo: "ceo", gestor_id: null }, PESSOAS, true)
    ).toContain("Cargo inválido: ceo.");
  });
});

describe("rotuloCargo", () => {
  it("rotula os cargos novos e mantém os antigos", () => {
    expect(rotuloCargo("assistente")).toBe("Assistente");
    expect(rotuloCargo("auxiliar")).toBe("Auxiliar");
    expect(rotuloCargo("gerente_comercial")).toBe("Gerente Comercial");
    expect(rotuloCargo(null)).toBe("Vendedor");
  });
});
