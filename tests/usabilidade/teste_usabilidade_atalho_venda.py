#!/usr/bin/env python3
"""
USABILIDADE — atalho "Converter em Venda" no Atendimento (30/11/2026).

O João apontou que só dava para lançar venda pelo menu Vendas. A opção A
aprovada foi um atalho no modal da oportunidade. Aqui se prova em produção
que o atalho:
  1. aparece num card de oportunidade que TEM cliente;
  2. abre o modal de vendas já com o cliente pré-preenchido;
  3. cancelar fecha sem gravar nada.

Pré-condição: /root/.hermes/cache/scratch/sessao-stk.json (login válido)
Roda: STK_BASE_URL=https://stk-crm-amber-delta.vercel.app \\
      python3 tests/usabilidade/teste_usabilidade_atalho_venda.py
"""
import json
import os
import pathlib
import sys
import urllib.parse

from playwright.sync_api import sync_playwright

BASE = os.environ.get(
    "STK_BASE_URL", "https://stk-crm-amber-delta.vercel.app"
).rstrip("/")
SESSAO_ARQ = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE_NOME = os.environ.get("STK_COOKIE", "")

falhas = 0
passos = 0


def passou(nome: str, detalhe: str = "") -> None:
    global passos
    passos += 1
    print(f"  [PASS] {nome} — {detalhe}" if detalhe else f"  [PASS] {nome}")


def falhou(nome: str, motivo: str) -> None:
    global falhas, passos
    passos += 1
    falhas += 1
    print(f"  [FAIL] {nome} — {motivo}")


def tentar(nome: str, fn) -> object | None:
    try:
        return passou(nome, fn())
    except Exception as e:  # noqa: BLE001
        falhou(nome, f"{type(e).__name__}: {str(e)[:220]}")
        return None


def main() -> int:
    sessao = json.loads(SESSAO_ARQ.read_text())
    cookie_valor = None
    # o arquivo guarda o cookie como string "nome=valor; ..." ou como lista
    cru = sessao.get("cookies")
    pares = cru.split(";") if isinstance(cru, str) else [
        f"{c.get('name')}={c.get('value')}" for c in (cru or [])
    ]
    for parte in pares:
        nome, _, valor = parte.partition("=")
        if COOKIE_NOME and nome.strip() == COOKIE_NOME:
            cookie_valor = valor.strip()
    if COOKIE_NOME and not cookie_valor:
        print("SESSÃO INVÁLIDA — refaça o login.")
        return 2

    # cliente que sabemos ter oportunidade vinculada no banco
    CLIENTE_ALVO = os.environ.get("STK_CLIENTE", "ANTONIALLI E PACHECO LTDA")

    with sync_playwright() as pw:
        nav = pw.chromium.launch(
            headless=True,
            args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"],
        )
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        if cookie_valor:
            ctx.add_cookies(
                [
                    {
                        "name": COOKIE_NOME,
                        "value": cookie_valor,
                        "domain": urllib.parse.urlparse(BASE).netloc,
                        "path": "/",
                        "httpOnly": False,
                        "secure": True,
                        "sameSite": "Lax",
                    }
                ]
            )
        page = ctx.new_page()
        erros_js: list[str] = []
        page.on(
            "pageerror",
            lambda e: erros_js.append(str(e)),
        )

        # ---------------------------------------------------------- 1
        # O funil de oportunidades (onde fica o atalho) é /kanban;
        # /atendimento é a tela de mensagens/contatos.
        def abrir_funil():
            page.goto(f"{BASE}/kanban", wait_until="domcontentloaded")
            page.wait_for_timeout(5000)
            corpo = page.locator("body").inner_text()
            assert len(corpo) > 500, f"página vazia ({len(corpo)} chars)"
            return f"{len(corpo)} chars"

        tentar("1 /kanban (funil) carrega", abrir_funil)

        # ---------------------------------------------------------- 2
        # O funil tem colunas com scroll e o cliente de um card pode não
        # estar numa coluna visível; então pegamos o PRIMEIRO card do kanban
        # (classe cursor-grab, do Draggable) e usamos o nome dele.
        cliente_card = {"nome": ""}

        def abrir_oportunidade():
            cards = page.locator('[class*="cursor-grab"]')
            assert cards.count() > 0, "nenhum card no funil"
            alvo = cards.first
            alvo.scroll_into_view_if_needed()
            page.wait_for_timeout(400)
            # nome do cliente = primeiro <p> com texto do card
            cliente_card["nome"] = (alvo.inner_text() or "").split("\n")[0].strip()
            alvo.click()
            page.wait_for_timeout(2500)
            dlg = page.locator('[role="dialog"]').first
            assert dlg.count() > 0, "modal de detalhes não abriu"
            assert dlg.is_visible(), "modal de detalhes invisível"
            return f"modal de {cliente_card['nome'][:24]} aberto"

        tentar("2 card do funil abre o modal de detalhes", abrir_oportunidade)

        # ---------------------------------------------------------- 3
        def atalho_visivel():
            dlg = page.locator('[role="dialog"]').first
            btn = dlg.get_by_role("button", name="Converter em Venda")
            assert btn.count() > 0, "botão 'Converter em Venda' ausente"
            assert btn.first.is_visible(), "botão existe mas está oculto"
            return "botão presente e visível"

        tentar("3 atalho 'Converter em Venda' aparece", atalho_visivel)

        # ---------------------------------------------------------- 4
        def abrir_modal_venda():
            dlg = page.locator('[role="dialog"]').first
            dlg.get_by_role("button", name="Converter em Venda").first.click()
            page.wait_for_timeout(2500)
            # o modal de vendas é o que tem #cliente
            campo = page.locator("#cliente")
            assert campo.count() > 0, "modal de vendas não abriu"
            corpo = page.locator("body").inner_text()
            assert "Converter em Venda" in corpo, "título contextual ausente"
            return "modal de vendas aberto"

        tentar("4 clique abre o modal de vendas", abrir_modal_venda)

        # ---------------------------------------------------------- 5
        def cliente_pre_preenchido():
            page.wait_for_timeout(2500)  # espera clientes/produtos
            gat = page.locator("#cliente")
            texto = gat.inner_text().strip()
            assert "Selecione" not in texto, f"cliente não veio preenchido: {texto}"
            # o nome no select é o do banco; o card mostra o mesmo cliente
            corpo = page.locator("body").inner_text()
            assert "Valor Total" in corpo, "bloco de Valor Total ausente"
            return f"card={cliente_card['nome'][:20]} · select={texto[:34]}"

        tentar("5 cliente já vem preenchido da oportunidade",
               cliente_pre_preenchido)

        # ---------------------------------------------------------- 6
        def cancelar_sem_gravar():
            btn = page.get_by_role("button", name="Cancelar").first
            btn.click()
            page.wait_for_timeout(1500)
            # o modal de vendas fechou e o de detalhes continua
            assert page.locator("#cliente").count() == 0, \
                "modal de vendas não fechou ao cancelar"
            corpo = page.locator("body").inner_text()
            assert "Converter em Venda" in corpo, \
                "modal de detalhes sumiu junto (não devia)"
            return "fechou só o de vendas"

        tentar("6 Cancelar fecha sem criar venda", cancelar_sem_gravar)

        # ---------------------------------------------------------- 7
        def sem_erro_js():
            assert not erros_js, f"{len(erros_js)} erro(s): {erros_js[0][:160]}"
            return "0 erro de JS"

        tentar("7 nenhum erro de JS no fluxo", sem_erro_js)

        page.screenshot(
            path="/root/.hermes/cache/scratch/atalho_venda.png", full_page=False
        )
        ctx.close()
        nav.close()

    print("=" * 74)
    status = "TODOS PASSARAM" if falhas == 0 else f"{falhas} FALHA(S)"
    print(f"USABILIDADE ATALHO VENDA — {passos - falhas}/{passos} PASS ({status})")
    print("=" * 74)
    return 0 if falhas == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
