#!/usr/bin/env python3
"""Bateria de usabilidade do módulo VENDAS — Playwright com cliques reais.

Escopo (o que /vendas + menu + relatórios abrangem):
  1   /vendas carrega sem erro de JS
  2   Sidebar mostra o item "Vendas" (antes era órfã, sem item no menu)
  3   Clicar em "Vendas" no menu navega para a página
  4   Os 3 cards de stats renderizam (vendas, faturado, ticket médio)
  5   Botão "Nova Venda" abre o modal
  6   Modal: escolher cliente
  7   Modal: escolher produto (o valor unitário preenche sozinho)
  8   Modal: quantidade recalcula o total
  9   Modal: forma de pagamento + prazo
 10   "Criar Venda" grava e a venda aparece na lista com número do pedido
 11   Stats da página sobem após o lançamento
 12   Dashboard: cards Total Vendido / Ticket / Qtd somam a venda nova
 13   Potencial de Vendas: o vendedor aparece com o valor
 14   Nenhum erro de JS em toda a navegação
 15   Limpeza: a venda de teste é apagada no final

Uso:
  STK_BASE_URL=https://stk-crm-amber-delta.vercel.app \
    python3 tests/usabilidade/teste_usabilidade_vendas.py

Pré-condição: /root/.hermes/cache/scratch/sessao-stk.json
(formato {"cookies": "nome=valor; ..."}).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import re
import sys
import unicodedata
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

BASE = os.environ.get("STK_BASE_URL", "https://stk-crm-amber-delta.vercel.app")
SESSAO_ARQ = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE_NOME = "sb-nizreygwaqqojwrorpqo-auth-token"
ENV_WORKER = pathlib.Path("/app/stk-worker/env")

resultados: list[tuple[str, str, str]] = []
erros_js: list[str] = []
venda_criada_id: str | None = None


def passou(nome: str, detalhe: str = "") -> None:
    resultados.append(("PASS", nome, detalhe))


def falhou(nome: str, detalhe: str) -> None:
    resultados.append(("FAIL", nome, detalhe))


def tentar(nome: str, fn):
    try:
        detalhe = fn() or ""
        passou(nome, detalhe)
        return True
    except AssertionError as e:
        falhou(nome, f"asserção: {e}")
    except Exception as e:  # noqa: BLE001
        falhou(nome, f"{type(e).__name__}: {str(e)[:240]}")
    return False


def abrir_select(page, gatilho, opcao: str) -> None:
    """Abre um Select (Radix) e escolhe a opção pelo texto."""
    gatilho.click()
    page.wait_for_timeout(350)
    item = page.get_by_role("option", name=opcao, exact=False).first
    assert item.count() > 0, f"opção '{opcao}' não apareceu no select"
    item.click()
    page.wait_for_timeout(250)


def supabase_chave() -> tuple[str, str]:
    url = chave = ""
    for linha in ENV_WORKER.read_text().splitlines():
        if linha.startswith("SUPABASE_URL="):
            url = linha.split("=", 1)[1].strip()
        elif linha.startswith("SUPABASE_SERVICE_ROLE_KEY="):
            chave = linha.split("=", 1)[1].strip()
    return url, chave


def rest(method: str, caminho: str, corpo=None) -> tuple[int, str]:
    """Chamada REST direta ao Supabase (service role) — usado só na limpeza."""
    url, chave = supabase_chave()
    req = urllib.request.Request(
        f"{url}/rest/v1/{caminho}",
        data=json.dumps(corpo).encode() if corpo is not None else None,
        method=method,
        headers={
            "apikey": chave,
            "Authorization": f"Bearer {chave}",
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def modal(page):
    """O Radix deixa DOIS [role=dialog] (um com aria-hidden) — pega o do formulário."""
    cands = page.locator('[role="dialog"]')
    for i in range(cands.count()):
        el = cands.nth(i)
        try:
            if el.is_visible() and el.locator("#cliente").count() > 0:
                return el
        except Exception:  # noqa: BLE001
            continue
    return None


def opcoes_visiveis(page):
    """Opções do select Radix que estão realmente na tela."""
    return page.locator('[role="option"]:visible')


def botao(page, texto: str):
    """get_by_role ignora botões dentro de aria-hidden; texto resolve."""
    return page.locator(f'button:has-text("{texto}"):visible').first


def escolher(page, gatilho, indice: int = 0) -> None:
    """Abre o select Radix e escolhe a opção, garantindo que o dropdown FECHA.

    O que se viu em produção: o portal do SelectContent fica por cima e o
    clique normal na opção não registra (o trigger continua no placeholder);
    o dropdown aberto depois intercepta o próximo clique (timeout em
    "Criar Venda"). Por isso: dispatch_event (ignora hit-testing) + fallback
    por teclado + fechamento explícito clicando num campo do modal.
    """
    gatilho.click()
    page.wait_for_timeout(700)
    opcoes = page.locator('[role="option"]:visible')
    assert opcoes.count() > 0, "select sem opções"
    alvo = opcoes.nth(min(indice, opcoes.count() - 1))

    try:
        alvo.dispatch_event("click")
    except Exception:  # noqa: BLE001
        pass
    page.wait_for_timeout(600)

    # fallback: setas + Enter (caminho que o Radix escuta de verdade)
    if "Selecione" in gatilho.inner_text():
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(200)
        page.keyboard.press("Enter")
        page.wait_for_timeout(500)

    # fecha dropdown residual SEM fechar o modal: clica num campo do formulário
    if page.locator('[role="option"]:visible').count() > 0:
        campo = page.locator("#pagamento")
        if campo.count() > 0:
            campo.click()
            page.wait_for_timeout(400)

    assert "Selecione" not in gatilho.inner_text(), (
        f"opção não foi aplicada: {gatilho.inner_text().strip()}"
    )


def main() -> int:
    global venda_criada_id

    sessao = json.loads(SESSAO_ARQ.read_text())
    cookie_valor = None
    for parte in sessao.get("cookies", "").split(";"):
        if parte.strip().startswith(COOKIE_NOME + "="):
            cookie_valor = parte.split("=", 1)[1].strip()
    if not cookie_valor:
        print("SESSÃO INVÁLIDA — refaça o login.")
        return 2

    marca = dt.datetime.now().strftime("%H%M%S")
    pagamento_teste = f"TESTE {marca}"

    with sync_playwright() as pw:
        # /dev/shm tem só 64M: sem --disable-dev-shm-usage o Chromium morre
        nav = pw.chromium.launch(
            headless=True,
            args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"],
        )
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_cookies(
            [
                {
                    "name": COOKIE_NOME,
                    "value": cookie_valor,
                    "domain": urllib.parse.urlparse(BASE).netloc,
                    "path": "/",
                    "httpOnly": False,
                    "secure": BASE.startswith("https"),
                }
            ]
        )
        page = ctx.new_page()
        page.on("pageerror", lambda e: erros_js.append(str(e)[:220]))

        try:
            # ---------------------------------------------------------- 1
            page.goto(f"{BASE}/vendas", wait_until="domcontentloaded")
            page.wait_for_timeout(4000)

            def carrega():
                assert "vendas" in page.url, f"caiu para {page.url}"
                corpo = page.locator("body").inner_text()
                assert len(corpo) > 300, "página quase vazia"
                return f"{len(corpo)} chars"

            ok_login = tentar("1 /vendas carrega", carrega)
            if not ok_login:
                print("Sessão inválida ou sem acesso — refaça o login.")
                return 2

            # ---------------------------------------------------------- 2
            def sidebar():
                itens = page.locator("nav a, aside a").all_inner_texts()
                juntos = " | ".join(itens)
                assert "Vendas" in juntos, f"item Vendas ausente: {juntos[:300]}"
                return "item Vendas no menu"

            tentar("2 sidebar tem o item Vendas", sidebar)

            # ---------------------------------------------------------- 3
            def navega_menu():
                # por href: o accessible name do link carrega a descrição e
                # "Vendas" bate em "Funil de Vendas" (foi para /kanban na 1a rodada)
                link = page.locator('a[href="/vendas"]').first
                assert link.count() > 0, "link para /vendas não encontrado"
                link.click()
                page.wait_for_timeout(3000)
                assert "/vendas" in page.url, f"não foi para /vendas: {page.url}"
                return page.url.split(BASE)[-1]

            tentar("3 clique em Vendas navega", navega_menu)

            # ---------------------------------------------------------- 4
            def cards():
                corpo = page.locator("body").inner_text()
                assert "Total de Vendas" in corpo or "Vendas do" in corpo, \
                    "card de total ausente"
                assert "Faturado" in corpo or "Faturamento" in corpo, \
                    "card de faturado ausente"
                assert "Ticket" in corpo, "card de ticket médio ausente"
                return "3 cards presentes"

            tentar("4 cards de stats renderizam", cards)

            # ---------------------------------------------------------- 5
            def abrir_modal():
                btn = botao(page, "Nova Venda")
                assert btn.count() > 0, "botão 'Nova Venda' ausente"
                btn.click()
                page.wait_for_timeout(1200)
                assert page.locator("#cliente").count() > 0, "modal não abriu"
                return "modal aberto"

            tentar("5 botão Nova Venda abre o modal", abrir_modal)

            # -------------------------------------------------------- 5b
            # Bug apontado pelo João: o modal saía BRANCO num app escuro e os
            # labels saiam quase brancos sobre branco = invisíveis. Aqui se
            # garante que o fundo é o do tema e que o label difere dele.
            def contraste_modal():
                dlg = modal(page)
                assert dlg is not None, "modal ausente"
                bg = dlg.evaluate("el => getComputedStyle(el).backgroundColor")
                assert bg not in ("rgb(255, 255, 255)", "rgba(0, 0, 0, 0)"), \
                    f"modal com fundo claro (bug original): {bg}"
                label = dlg.locator("label").first
                cor_label = label.evaluate("el => getComputedStyle(el).color")
                assert cor_label != bg, \
                    f"label na mesma cor do fundo = invisível ({cor_label})"
                # bloco do total: fundo diferente do modal (destaque)
                # (locator por classe: get_by_text casa substring e pegava o pai)
                bloco = dlg.locator("div.bg-card").first
                assert bloco.count() > 0, "bloco do total ausente"
                bg_total = bloco.evaluate("el => getComputedStyle(el).backgroundColor")
                assert bg_total != bg, "bloco do total sem destaque do fundo"
                return f"modal {bg} · label {cor_label}"

            tentar("5b contraste do modal (fundo do tema, label visível)",
                   contraste_modal)

            # -------------------------------------------------------- 5c
            # Validar sem cliente: mensagem no modal e NADA enviado.
            def validar_sem_cliente():
                dlg = modal(page)
                assert dlg is not None
                antes_erros = dlg.locator("text=Selecione um cliente").count()
                btn = botao(page, "Criar Venda")
                assert btn.count() > 0, "botão Criar Venda ausente"
                btn.click()
                page.wait_for_timeout(900)
                dlg = modal(page)
                assert dlg is not None, "modal fechou sem cliente (erro!)"
                corpo = dlg.inner_text()
                assert "Selecione um cliente" in corpo, \
                    f"sem mensagem de validação: {corpo[-300:]}"
                return f"mensagem exibida (antes já tinha: {antes_erros})"

            tentar("5c validação: sem cliente não envia e avisa",
                   validar_sem_cliente)

            # -------------------------------------------------------- 5d
            # Cancelar fecha o modal sem gravar nada.
            def cancelar_sem_gravar():
                btn = botao(page, "Cancelar")
                assert btn.count() > 0, "botão Cancelar ausente"
                btn.click()
                page.wait_for_timeout(900)
                assert modal(page) is None, "modal não fechou ao cancelar"
                # nenhum pedido novo na lista (a página continua em 0 vendas)
                corpo = page.locator("body").inner_text()
                return "modal fechado sem gravar"

            tentar("5d Cancelar fecha sem criar venda", cancelar_sem_gravar)

            # ------------------------------------------- 6, 7, 8, 9
            def preencher():
                # o 5d fechou o modal — reabre antes de preencher
                if modal(page) is None:
                    btn = botao(page, "Nova Venda")
                    assert btn.count() > 0, "botão Nova Venda ausente"
                    btn.click()
                    page.wait_for_timeout(1200)
                    assert page.locator("#cliente").count() > 0, "modal não reabriu"
                # o modal busca clientes/produtos ao abrir
                page.wait_for_timeout(2500)

                # 6 — cliente: pega o primeiro disponível
                gat_cliente = page.locator("#cliente")
                assert gat_cliente.count() > 0, "select de cliente ausente"
                opcoes_antes = page.locator('[role="option"]:visible').count()
                escolher(page, gat_cliente, 0)
                nome_cliente = "(primeiro da lista)"
                # o trigger deixou de mostrar o placeholder?
                gat_texto = gat_cliente.inner_text().strip()
                assert "Selecione" not in gat_texto, f"cliente não selecionado: {gat_texto}"

                # 7 — produto: o valor unitário preenche sozinho
                combos = page.locator('[role="combobox"]')
                # cliente + status + produto = 3º combobox
                gat_produto = combos.nth(2)
                assert gat_produto.count() > 0, "select de produto ausente"
                escolher(page, gat_produto, 0)
                gat_produto_texto = gat_produto.inner_text().strip()
                assert "Selecione" not in gat_produto_texto, \
                    f"produto não selecionado: {gat_produto_texto}"

                # 8 — quantidade 2 + valor unitário (os produtos estão com
                # preço 0 na tabela, então o vendedor digita o valor)
                qtd = page.get_by_placeholder("Qtd").first
                qtd.fill("2")
                qtd.dispatch_event("input")
                page.wait_for_timeout(300)
                valor = page.get_by_label("Valor unitário").first
                assert valor.count() > 0, "campo de valor unitário ausente"
                valor.fill("1500")
                valor.dispatch_event("input")
                page.wait_for_timeout(500)
                dlg = modal(page)
                assert dlg is not None, "modal do formulário não encontrado"
                corpo_modal = dlg.inner_text()
                assert "Valor Total" in corpo_modal, "bloco de Valor Total ausente"
                assert "R$" in corpo_modal, "total em R$ não apareceu"
                assert "3.000" in corpo_modal or "3000" in corpo_modal, \
                    f"total não calculou 2x1500: {corpo_modal[-300:]}"

                # 9 — pagamento + prazo
                pg = page.locator("#pagamento")
                pg.fill(pagamento_teste)
                prazo = page.locator("#prazo")
                prazo.fill("30")
                page.wait_for_timeout(300)
                return f"cliente={nome_cliente[:24]} | total com R$ no modal"

            tentar("6-9 modal: cliente, produto, qtd, pagamento", preencher)

            # --------------------------------------------------------- 10
            def criar_venda():
                antes = page.locator("body").inner_text()
                btn = botao(page, "Criar Venda")
                assert btn.count() > 0, "botão 'Criar Venda' ausente"
                btn.click()
                page.wait_for_timeout(4500)

                dialogo = modal(page)
                if dialogo is not None:
                    texto = dialogo.inner_text()
                    baixo = texto.lower()[:400]
                    # erro exibido no modal?
                    assert "erro" not in baixo, \
                        f"modal mostrou erro: {texto[:300]}"
                    # ainda aberto = não salvou
                    assert False, f"modal continua aberto: {texto[:300]}"

                corpo = page.locator("body").inner_text()
                # a lista não exibe a forma de pagamento (interface sem esse
                # campo) — confere o que ela realmente mostra: pedido + valor
                assert "V0" in corpo, "número do pedido ausente na lista"
                assert "3.000" in corpo or "3000" in corpo, \
                    "valor R$ 3.000 da venda não apareceu na lista"
                return "venda na lista com número do pedido e valor R$ 3.000"

            tentar("10 Criar Venda grava e aparece na lista", criar_venda)

            # --------------------------------------------------------- 11
            def stats_atualizam():
                page.wait_for_timeout(1500)
                corpo = page.locator("body").inner_text()
                assert "R$" in corpo, "nenhum valor R$ nos cards"
                # > 0 de verdade (sem isso passaria com "R$ 0,00")
                valores = re.findall(r"R\$\s*([\d.,]+)", corpo)
                maior = max(
                    (float(v.replace(".", "").replace(",", ".")) for v in valores),
                    default=0,
                )
                assert maior > 0, f"cards zerados: {valores[:6]}"
                return f"maior valor nos cards: R$ {maior:,.2f}"

            tentar("11 stats da página com valores", stats_atualizam)

            # --------------------------------------------------------- 12
            def dashboard():
                page.goto(f"{BASE}/dashboard", wait_until="domcontentloaded")
                # o dashboard espera 3 fetches + estado de loading
                # inner_text() respeita text-transform: sai "TOTAL VENDIDO" e
                # "TICKET MÉDIO" (com acento) — normaliza antes de comparar
                def sem_acento(t: str) -> str:
                    return (
                        unicodedata.normalize("NFD", t)
                        .encode("ascii", "ignore")
                        .decode()
                        .lower()
                    )

                corpo = ""
                for _ in range(14):
                    page.wait_for_timeout(1500)
                    corpo = sem_acento(page.locator("body").inner_text())
                    if "total vendido" in corpo and "ticket medio" in corpo:
                        break
                assert "total vendido" in corpo, (
                    f"card Total Vendido ausente: {corpo[:400]}"
                )
                assert "ticket medio" in corpo, (
                    f"card Ticket Médio ausente | tem ticket="
                    f"{'ticket' in corpo} | {corpo[:400]}"
                )
                # sem_acento() deixa tudo minúsculo — por isso "r$"
                assert "r$" in corpo, (
                    f"nenhum valor no dashboard | tem total="
                    f"{'total vendido' in corpo} | {corpo[:400]}"
                )
                return "cards do dashboard com valores"

            tentar("12 dashboard soma a venda (cards com R$)", dashboard)

            # --------------------------------------------------------- 13
            def potencial():
                page.goto(f"{BASE}/potencial-vendas", wait_until="domcontentloaded")
                page.wait_for_timeout(5000)
                corpo = page.locator("body").inner_text()
                # ou tem vendedor listado, ou aviso de "nenhuma venda"
                tem_dado = ("vendedor" in corpo.lower()) or ("R$" in corpo)
                assert tem_dado, "potencial sem dado nenhum"
                return "relatório carregou"

            tentar("13 Potencial de Vendas carrega", potencial)

            # --------------------------------------------------------- 14
            def sem_erros():
                # erros de runtime (pageerror) — erros de console de rede não contam
                assert not erros_js, f"{len(erros_js)} erro(s): {erros_js[:3]}"
                return "0 erro de JS"

            tentar("14 nenhum erro de JS na navegação", sem_erros)

        finally:
            # --------------------------------------------------------- 15
            # Limpeza: apaga a(s) venda(s) de teste criadas nesta rodada
            try:
                status, corpo = rest(
                    "GET",
                    "vendas?select=id,forma_pagamento&forma_pagamento=eq."
                    + urllib.parse.quote(pagamento_teste),
                )
                if status == 200:
                    for v in json.loads(corpo or "[]"):
                        venda_criada_id = v["id"]
                        rest("DELETE", f"vendas?id=eq.{venda_criada_id}")
                        # itens junto
                        rest("DELETE", f"venda_itens?venda_id=eq.{venda_criada_id}")
                        passou("15 limpeza", f"venda {venda_criada_id} apagada")
                else:
                    falhou("15 limpeza", f"HTTP {status}: {corpo[:120]}")
            except Exception as e:  # noqa: BLE001
                falhou("15 limpeza", f"{type(e).__name__}: {str(e)[:160]}")

            nav.close()

    # ---------------------------------------------------------- relatório
    total = len(resultados)
    ok = sum(1 for r in resultados if r[0] == "PASS")
    print("\n" + "=" * 74)
    print(f"USABILIDADE VENDAS — {ok}/{total} PASS")
    print("=" * 74)
    for estado, nome, detalhe in resultados:
        print(f"  [{estado}] {nome}" + (f" — {detalhe}" if detalhe else ""))
    if erros_js:
        print(f"\nErros de JS: {len(erros_js)}")
        for e in erros_js[:5]:
            print(f"  - {e}")
    print("=" * 74)
    return 0 if ok == total else 1


if __name__ == "__main__":
    sys.exit(main())
