// @vitest-environment jsdom
/**
 * REPRODUÇÃO do bug reportado por João em 20:27 — a correção f6d28e1 não
 * resolveu. Causa raiz (confirmada nestes testes): quando o dropdown do
 * Select (Promoção) está aberto, o FormGuard trata pointerdown no overlay
 * e Escape como tentativa de fechar o diálogo — e ainda engole o evento
 * (preventDefault/stopPropagation), então o dropdown NUNCA fecha. O usuário
 * fica preso: toda tentativa de dispensar o dropdown abre o aviso, e
 * "Continuar editando" não resolve porque o dropdown continua aberto.
 *
 * Regra correta: com uma camada flutuante (dropdown do Select, popover,
 * menu) aberta, pointerdown/Escape pertencem a ela — a guarda não pergunta
 * e não engole o evento; só quando não há camada flutuante aberta é que
 * pointerdown fora do diálogo / Escape é tentativa real de fechar.
 *
 * Nota de ambiente: no jsdom, o pointerdown sintético não fecha o dropdown
 * do Radix (limitação dos eventos sintéticos); o Escape fecha. Por isso os
 * testes usam o Escape para fechar o dropdown — no navegador real, o clique
 * fora também fecha (DismissableLayer do Radix).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { FormGuard } from "@/components/layout/form-guard";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";

// jsdom não implementa scrollIntoView nem Pointer Capture — o Radix
// Select chama ambos ao abrir/interagir com o dropdown
if (typeof Element !== "undefined") {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false;
  if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};
}

function Harness() {
  const [open, setOpen] = useState(true);
  const [promocao, setPromocao] = useState<string | undefined>(undefined);
  const [nome, setNome] = useState("");
  return (
    <>
      <FormGuard />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo Disparo</DialogTitle>
          </DialogHeader>
          <label>Nome do Disparo *</label>
          <Input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex: Envio 1 - Clientes Ativos"
          />
          <label>Promoção (Opcional)</label>
          <Select value={promocao} onValueChange={setPromocao}>
            <SelectTrigger>
              <SelectValue placeholder="Nenhuma" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="promo1">Promo 1 (CUPOM1)</SelectItem>
              <SelectItem value="promo2">Promo 2 (CUPOM2)</SelectItem>
            </SelectContent>
          </Select>
          <label>Números de Telefone *</label>
          <textarea placeholder="556299190117" />
        </DialogContent>
      </Dialog>
    </>
  );
}

function avisoVisivel() {
  return !!screen.queryByText("Suas alterações não foram salvas");
}

function dropdownAberto() {
  return !!screen.queryByText("Promo 1 (CUPOM1)");
}

/** overlay do Dialog: irmão anterior do [role=dialog] dentro do portal */
function overlay() {
  const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
  return dlg.previousElementSibling as HTMLElement;
}

/** clique de usuário real: pointerdown → mousedown → click */
function clicar(el: Element) {
  fireEvent.pointerDown(el);
  fireEvent.mouseDown(el);
  fireEvent.click(el);
}

function sujar() {
  fireEvent.change(screen.getByPlaceholderText(/Envio 1/), {
    target: { value: "teste revisão" },
  });
}

function abrirDropdownPromocao() {
  clicar(screen.getByText("Nenhuma"));
  expect(dropdownAberto()).toBe(true);
}

/** fecha o dropdown com Esc (o único dismiss que o jsdom reproduz) */
function fecharDropdown() {
  fireEvent.keyDown(document.body, { key: "Escape", bubbles: true });
  expect(dropdownAberto()).toBe(false);
}

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("reprodução — Promoção sem nada selecionado", () => {
  it("controle positivo: com formulário sujo e dropdown fechado, clicar no overlay abre o aviso", () => {
    render(<Harness />);
    sujar();
    expect(dropdownAberto()).toBe(false);
    fireEvent.pointerDown(overlay());
    expect(avisoVisivel()).toBe(true);
  });

  it("fluxo do João: clicar em Promoção (Nenhuma), escolher opção e clicar dentro do formulário NÃO abre o aviso", () => {
    render(<Harness />);
    sujar();
    abrirDropdownPromocao();
    clicar(screen.getByText("Promo 1 (CUPOM1)"));
    expect(avisoVisivel()).toBe(false);
    clicar(screen.getByPlaceholderText(/Envio 1/));
    expect(avisoVisivel()).toBe(false);
    clicar(screen.getByPlaceholderText("556299190117"));
    expect(avisoVisivel()).toBe(false);
  });

  it("dispensar com Continuar editando restaura o estado normal", () => {
    render(<Harness />);
    sujar();
    fireEvent.pointerDown(overlay());
    expect(avisoVisivel()).toBe(true);
    clicar(screen.getByText("Continuar editando"));
    expect(avisoVisivel()).toBe(false);
    clicar(screen.getByPlaceholderText(/Envio 1/));
    expect(avisoVisivel()).toBe(false);
    clicar(screen.getByPlaceholderText("556299190117"));
    expect(avisoVisivel()).toBe(false);
  });

  it("clicar no overlay COM o dropdown da Promoção aberto NÃO abre o aviso", () => {
    render(<Harness />);
    sujar();
    abrirDropdownPromocao();
    fireEvent.pointerDown(overlay());
    expect(avisoVisivel()).toBe(false);
    // o dropdown é dispensado pelo Esc (no navegador, o clique fora também dispensa)
    fecharDropdown();
    expect(avisoVisivel()).toBe(false);
  });

  it("Esc COM o dropdown da Promoção aberto só fecha o dropdown, não abre o aviso", () => {
    render(<Harness />);
    sujar();
    abrirDropdownPromocao();
    fireEvent.keyDown(document.body, { key: "Escape", bubbles: true });
    expect(avisoVisivel()).toBe(false);
    expect(dropdownAberto()).toBe(false);
  });

  it("loop travado: dispensar o dropdown e depois tentar fechar de verdade", () => {
    render(<Harness />);
    sujar();
    abrirDropdownPromocao();
    // 1º clique no overlay: dropdown aberto, não é tentativa de fechar
    fireEvent.pointerDown(overlay());
    expect(avisoVisivel()).toBe(false);
    // dispensa o dropdown
    fecharDropdown();
    expect(avisoVisivel()).toBe(false);
    // 2º clique no overlay, agora sem dropdown: tentativa real de fechar
    fireEvent.pointerDown(overlay());
    expect(avisoVisivel()).toBe(true);
    // dispensar e voltar ao formulário: estado normal
    clicar(screen.getByText("Continuar editando"));
    expect(avisoVisivel()).toBe(false);
    clicar(screen.getByPlaceholderText(/Envio 1/));
    expect(avisoVisivel()).toBe(false);
  });
});
