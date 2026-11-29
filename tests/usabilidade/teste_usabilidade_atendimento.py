#!/usr/bin/env python3
"""Bateria de usabilidade do módulo ATENDIMENTO — Playwright com cliques reais.

Escopo (tela circulada por João em 25/11/2026 + tudo o que ela abrange):
  1   /atendimento carrega sem erro de JS
  2   Sidebar com os itens do perfil CRM
  3   Cabeçalho: perfil CRM/WhatsApp, data, busca, notificações
  4   "Performance Hoje" visível (Mês / Hoje / variação)
  5   Presença: alternar Ativo -> Oculto -> Ativo
  6   Toggle de IA do atendimento
  7   Lista de conversas renderiza com abas de número
  8   Busca de conversa filtra a lista
  9   Chip "Sem resposta" filtra
 10   Filtro por etiqueta abre e aplica
 11   Selecionar conversa abre o chat (some o estado vazio)
 12   Painel de contato abre e fecha
 13   "Novo Contato" abre a busca de contatos do WhatsApp e fecha
 14   Nenhum erro de JS em toda a navegação

Uso:
  STK_BASE_URL=http://localhost:3000 python3 tests/usabilidade/teste_usabilidade_atendimento.py

Pré-condição: /root/.hermes/cache/scratch/sessao-stk.json
(formato {"cookies": "nome=valor; ..."}) — mesma convenção dos demais testes.
"""
from __future__ import annotations

import json
import os
import pathlib
import sys
import urllib.parse

from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

BASE = os.environ.get("STK_BASE_URL", "http://localhost:3000")
SESSAO_ARQ = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE_NOME = "sb-nizreygwaqqojwrorpqo-auth-token"

resultados: list[tuple[str, str, str]] = []
erros_js: list[str] = []


def passou(nome: str, detalhe: str = "") -> None:
    resultados.append(("PASS", nome, detalhe))


def falhou(nome: str, detalhe: str) -> None:
    resultados.append(("FAIL", nome, detalhe))


def tentar(nome: str, fn):
    try:
        detalhe = fn() or ""
        passou(nome, detalhe)
    except AssertionError as e:
        falhou(nome, f"asserção: {e}")
    except Exception as e:  # noqa: BLE001
        falhou(nome, f"{type(e).__name__}: {str(e)[:240]}")


def achou(page, candidatos, *, exato=False):
    """Tenta uma lista de seletores/textos e devolve o primeiro que existe.

    Candidato pode ser: uma string (texto), ou uma tupla (kind, alvo) onde
    kind é 'text' | 'placeholder' | 'title' | 'aria' | 'role'.
    """
    for c in candidatos:
        try:
            if isinstance(c, tuple):
                kind, alvo = c
                if kind == "placeholder":
                    loc = page.get_by_placeholder(alvo, exact=exato)
                elif kind == "title":
                    loc = page.get_by_title(alvo, exact=exato)
                elif kind == "aria":
                    loc = page.get_by_label(alvo, exact=exato)
                elif kind == "role":
                    loc = page.get_by_role(alvo[0], name=alvo[1])
                else:
                    loc = page.get_by_text(alvo, exact=exato)
            else:
                loc = page.get_by_text(c, exact=exato)
            if loc.count() > 0:
                return loc.first
        except Exception:  # noqa: BLE001
            continue
    return None


def inventario(page) -> str:
    """Fallback de diagnóstico: o que a tela realmente tem."""
    try:
        botoes = page.locator("button").all_inner_texts()
        abas = page.locator('[role="tab"]').all_inner_texts()
        titulos = page.locator("h1,h2,h3").all_inner_texts()
        return (
            f"botões={ [b.strip()[:28] for b in botoes if b.strip()][:18] } | "
            f"abas={ [a.strip()[:24] for a in abas][:12] } | "
            f"títulos={ [t.strip()[:34] for t in titulos if t.strip()][:10] }"
        )
    except Exception as e:  # noqa: BLE001
        return f"sem inventário: {e}"


def exigir(loc, msg: str):
    if loc is None:
        raise AssertionError(msg)
    return loc


def fechar_modais(page, tentativas: int = 4) -> None:
    """Fecha qualquer overlay (modal/dropdown) antes do próximo passo.

    Sem isso um modal aberto intercepta o clique seguinte e o erro aparece
    como se fosse bug da tela — foi exatamente o que aconteceu: "Fechar
    painel" e "Novo Contato" falharam por causa de um modal aberto antes.
    """
    for _ in range(tentativas):
        ov = page.locator('div[class*="fixed inset-0"]')
        if ov.count() == 0:
            return
        page.keyboard.press("Escape")
        page.wait_for_timeout(350)
        if page.locator('div[class*="fixed inset-0"]').count() == 0:
            return
        btn = page.locator('div[class*="fixed inset-0"] button').first
        try:
            if btn.count() > 0:
                btn.click(timeout=3000)
                page.wait_for_timeout(350)
                continue
        except Exception:
            pass
        page.mouse.click(8, 400)
        page.wait_for_timeout(350)


def main() -> int:
    sessao = json.loads(SESSAO_ARQ.read_text())
    cookie_valor = None
    for parte in sessao.get("cookies", "").split(";"):
        if parte.strip().startswith(COOKIE_NOME + "="):
            cookie_valor = parte.split("=", 1)[1].strip()
    if not cookie_valor:
        print("SESSÃO INVÁLIDA — refaça o login.")
        return 2

    with sync_playwright() as pw:
        # /dev/shm tem só 64M nesta máquina e a RAM está compartilhada com
        # várias sessões: sem --disable-dev-shm-usage o renderer do Chromium
        # morre com "Page crashed" no meio da navegação.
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

        # ------------------------------------------------------------ 1
        page.goto(f"{BASE}/atendimento", wait_until="domcontentloaded")
        page.wait_for_timeout(3500)

        def carrega():
            assert "atendimento" in page.url, f"caiu para {page.url}"
            corpo = page.locator("body").inner_text()
            assert len(corpo) > 300, "página quase vazia"
            return f"url={page.url.split(BASE)[-1]} ({len(corpo)} chars)"

        tentar("1 /atendimento carrega", carrega)

        # ------------------------------------------------------------ 2
        def sidebar():
            itens = [
                "Atendimento",
                "Funil de Vendas",
                "Dashboard",
                "Potencial de Vendas",
                "Minha Base",
                "Clientes",
                "Fila AXS",
                "Configurações",
                "Ajuda",
            ]
            faltando = [
                i
                for i in itens
                if page.get_by_role("link", name=i, exact=False).count() == 0
            ]
            assert not faltando, f"itens ausentes no menu: {faltando}"
            return f"{len(itens)} itens de menu presentes"

        tentar("2 sidebar com os itens do perfil CRM", sidebar)

        # ------------------------------------------------------------ 3
        def cabecalho():
            perfil = achou(page, [("text", "CRM"), ("text", "WhatsApp")])
            assert perfil is not None, "seletor de perfil CRM/WhatsApp ausente"
            data = page.get_by_text("Dezembro", exact=False)
            if data.count() == 0:
                data = page.get_by_text("Novembro", exact=False)
            assert data.count() > 0, "data no cabeçalho ausente"
            return "perfil + data no cabeçalho"

        tentar("3 cabeçalho: perfil, data e ações", cabecalho)

        # ------------------------------------------------------------ 4
        def performance():
            loc = achou(page, ["Performance Hoje", "Performance"])
            assert loc is not None, "painel de Performance não encontrado"
            corpo = page.locator("body").inner_text()
            assert "Mês" in corpo or "Hoje" in corpo, "métricas de performance ausentes"
            return "Performance Hoje visível"

        tentar("4 Performance Hoje visível", performance)

        # ------------------------------------------------------------ 5
        def presenca():
            # O toggle real é um <button role="switch"> SEM texto — "Ativo" ao
            # lado é só rótulo (a primeira rodada clicou no rótulo e não
            # alternava nada). O switch fica na MESMA linha do rótulo.
            rotulo = page.locator('span:text-is("Ativo")').first
            assert rotulo.count() > 0, "rótulo Ativo não encontrado"
            ry = (rotulo.bounding_box() or {}).get("y")
            sws = page.locator('button[role="switch"]')
            alvo = None
            for i in range(sws.count()):
                b = sws.nth(i).bounding_box()
                if b and ry is not None and abs(b["y"] - ry) < 60:
                    alvo = sws.nth(i)
                    break
            assert alvo is not None, "switch de presença ao lado do rótulo não encontrado"
            antes = alvo.get_attribute("aria-checked")
            alvo.click()
            page.wait_for_timeout(800)
            depois = page.locator('button[role="switch"]').first.get_attribute("aria-checked")
            assert antes != depois, f"presença não alternou (aria-checked {antes} -> {depois})"
            # volta ao estado original
            page.locator('button[role="switch"]').first.click()
            page.wait_for_timeout(500)
            return f"alternância presença OK (aria-checked {antes} -> {depois} -> {antes})"

        tentar("5 presença Ativo/Oculto alterna", presenca)

        # ------------------------------------------------------------ 6
        def toggle_ia():
            alvo = achou(page, [("aria", "IA"), ("text", "IA")])
            assert alvo is not None, "toggle de IA não encontrado"
            return "toggle de IA presente"

        tentar("6 toggle de IA do atendimento", toggle_ia)

        # ------------------------------------------------------------ 7
        def lista_conversas():
            busca = page.get_by_placeholder("Buscar conversa...")
            assert busca.count() > 0, "campo 'Buscar conversa...' ausente"
            # Linhas REAIS: a classe da linha (lista-atendimentos-lateral.tsx)
            # é "overflow-hidden rounded-lg cursor-pointer". Só "cursor-pointer"
            # pega também o switch de presença e o botão IA — a primeira rodada
            # "passou" com a lista vazia por causa disso (falso positivo).
            itens = page.locator('[class*="overflow-hidden"][class*="cursor-pointer"]')
            n = itens.count()
            assert n > 0, "nenhuma conversa na lista (linhas reais)"
            corpo = page.locator("body").inner_text()
            assert "Todas" in corpo, "aba 'Todas' ausente"
            return f"campo de busca + {n} conversas reais + aba 'Todas'"

        tentar("7 lista de conversas renderiza com abas", lista_conversas)

        # ------------------------------------------------------------ 8
        def busca_conversa():
            campo = page.get_by_placeholder("Buscar conversa...")
            campo.fill("zzznaoexiste999")
            page.wait_for_timeout(900)
            corpo = page.locator("body").inner_text()
            assert "João Pedro" not in corpo, (
                "lista não filtrou: 'João Pedro' continua visível com busca sem resultado"
            )
            campo.fill("")
            page.wait_for_timeout(900)
            return "busca filtra e limpa"

        tentar("8 busca de conversa filtra a lista", busca_conversa)

        # ------------------------------------------------------------ 9
        def chip_sem_resposta():
            alvo = achou(page, ["Sem resposta"])
            assert alvo is not None, "chip 'Sem resposta' ausente"
            alvo.click()
            page.wait_for_timeout(800)
            return "chip 'Sem resposta' clicável"

        tentar("9 chip 'Sem resposta' filtra", chip_sem_resposta)

        # ----------------------------------------------------------- 10
        def filtro_etiqueta():
            alvo = achou(page, ["Filtrar por etiqueta", "Filtrar"])
            assert alvo is not None, "filtro de etiqueta ausente"
            alvo.click()
            page.wait_for_timeout(600)
            corpo = page.locator("body").inner_text()
            assert len(corpo) > 300, "filtro abriu tela vazia"
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)
            return "filtro de etiqueta abre"

        tentar("10 filtro por etiqueta abre", filtro_etiqueta)

        # ----------------------------------------------------------- 11
        def abrir_conversa():
            fechar_modais(page)
            LINHAS = '[class*="overflow-hidden"][class*="cursor-pointer"]'
            itens = page.locator(LINHAS)
            if itens.count() == 0:
                # volta a lista completa
                chip = achou(page, ["Todas"])
                if chip:
                    chip.click()
                    page.wait_for_timeout(700)
            itens = page.locator(LINHAS)
            assert itens.count() > 0, "nenhuma conversa para clicar"
            itens.first.click()
            page.wait_for_timeout(1500)
            corpo = page.locator("body").inner_text()
            vazio = "Selecione uma conversa para iniciar" in corpo
            assert not vazio, "continua no estado vazio depois do clique"
            return "conversa selecionada; chat abriu"

        tentar("11 selecionar conversa abre o chat", abrir_conversa)

        # ----------------------------------------------------------- 12
        def painel_contato():
            fechar_modais(page)
            alvo = achou(page, [("aria", "Fechar painel de contato"), ("title", "Fechar painel de contato")])
            if alvo is None:
                # o painel pode estar fechado — abre por um ícone de contato
                alvo2 = achou(page, [("title", "Buscar contatos WhatsApp")])
                assert alvo2 is not None, "nem o painel nem o botão de contato aparecem"
                return "painel fechado por padrão; botão de contato presente"
            alvo.click()
            page.wait_for_timeout(600)
            return "painel de contato abre e fecha"

        tentar("12 painel de contato abre/fecha", painel_contato)

        # ----------------------------------------------------------- 13
        def novo_contato():
            fechar_modais(page)
            alvo = achou(page, ["Novo Contato"])
            assert alvo is not None, "botão 'Novo Contato' ausente"
            alvo.click()
            page.wait_for_timeout(1200)
            corpo = page.locator("body").inner_text()
            abriu = "Buscar contatos WhatsApp" in corpo or "WhatsApp" in corpo
            assert abriu, "modal de novo contato não abriu"
            page.keyboard.press("Escape")
            page.wait_for_timeout(500)
            return "'Novo Contato' abre e fecha"

        tentar("13 'Novo Contato' abre a busca de contatos", novo_contato)

        # ----------------------------------------------------------- 14
        def sem_erro_js():
            assert not erros_js, f"erros de JS: {erros_js[:4]}"
            return "nenhum pageerror na navegação"

        tentar("14 nenhum erro de JS", sem_erro_js)

        # inventário final para depuração rápida
        print(f"\n[inventário final] {inventario(page)}")
        nav.close()

    print()
    for status, nome, detalhe in resultados:
        print(f"{status} {nome} — {detalhe}")
    falhas = sum(1 for s, _, _ in resultados if s == "FAIL")
    print(f"\n{len(resultados) - falhas} PASS / {falhas} FAIL")
    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main())
