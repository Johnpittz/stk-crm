// @vitest-environment jsdom
/**
 * 08/12 — clique em opção do Select NÃO é tentativa de fechar o diálogo.
 *
 * Causa: o FormGuard decidia "fora do diálogo" só com
 * `dialogo.contains(alvo)` e `alvo.closest('[role="dialog"]')`, mas as
 * opções do Select do Radix vivem num portal
 * `[data-radix-popper-content-wrapper]` FORA do `[role="dialog"]` — o
 * clique numa opção era tratado como saída e abria o aviso
 * "Suas alterações não foram salvas" a todo momento no Novo Disparo.
 */
import { describe, it, expect } from "vitest";
import { devePerguntarFechamento, haCamadaFlutuanteAberta } from "./form-guard";

function montar() {
  document.body.innerHTML = "";
  const dialogo = document.createElement("div");
  dialogo.setAttribute("role", "dialog");
  dialogo.dataset.sujo = "1";
  const campo = document.createElement("input");
  dialogo.appendChild(campo);
  document.body.appendChild(dialogo);
  // portal do Select (fora do diálogo), como o Radix renderiza
  const portal = document.createElement("div");
  portal.setAttribute("data-radix-popper-content-wrapper", "");
  const opcao = document.createElement("div");
  opcao.setAttribute("role", "option");
  opcao.textContent = "SALAO_1 (556282735286)";
  portal.appendChild(opcao);
  document.body.appendChild(portal);
  // overlay do diálogo (irmão do conteúdo, fora dele)
  const overlay = document.createElement("div");
  document.body.appendChild(overlay);
  return { dialogo, campo, opcao, overlay };
}

describe("devePerguntarFechamento", () => {
  it("clique dentro do diálogo sujo não pergunta", () => {
    const { dialogo, campo } = montar();
    expect(devePerguntarFechamento(campo, dialogo)).toBe(false);
  });

  it("clique numa opção do Select (portal fora do diálogo) não pergunta", () => {
    const { dialogo, opcao } = montar();
    expect(devePerguntarFechamento(opcao, dialogo)).toBe(false);
  });

  it("clique fora de tudo, com diálogo sujo, pergunta (overlay/fundo)", () => {
    const { dialogo, overlay } = montar();
    expect(devePerguntarFechamento(overlay, dialogo)).toBe(true);
  });

  it("clique fora, com diálogo limpo, não pergunta", () => {
    const { overlay } = montar();
    expect(devePerguntarFechamento(overlay, null)).toBe(false);
  });

  it("clique dentro de OUTRO diálogo não pergunta", () => {
    const { dialogo } = montar();
    const outro = document.createElement("div");
    outro.setAttribute("role", "dialog");
    const botao = document.createElement("button");
    outro.appendChild(botao);
    document.body.appendChild(outro);
    expect(devePerguntarFechamento(botao, dialogo)).toBe(false);
  });
});

describe("haCamadaFlutuanteAberta", () => {
  it("sem camada flutuante, retorna false", () => {
    document.body.innerHTML = "";
    expect(haCamadaFlutuanteAberta()).toBe(false);
  });

  it("dropdown do Select (popper) aberto retorna true", () => {
    document.body.innerHTML = "";
    const portal = document.createElement("div");
    portal.setAttribute("data-radix-popper-content-wrapper", "");
    document.body.appendChild(portal);
    expect(haCamadaFlutuanteAberta()).toBe(true);
  });

  it("listbox aberta (Select sem popper) retorna true", () => {
    document.body.innerHTML = "";
    const lista = document.createElement("div");
    lista.setAttribute("role", "listbox");
    document.body.appendChild(lista);
    expect(haCamadaFlutuanteAberta()).toBe(true);
  });

  it("menu aberto retorna true", () => {
    document.body.innerHTML = "";
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.appendChild(menu);
    expect(haCamadaFlutuanteAberta()).toBe(true);
  });
});
