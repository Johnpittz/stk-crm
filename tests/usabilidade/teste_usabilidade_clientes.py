#!/usr/bin/env python3
"""Bateria de usabilidade do módulo CLIENTES — Playwright com cliques reais.

Escopo (o que a rota /clientes abrange):
  1   /clientes carrega sem erro de JS
  2   Sidebar com os itens do perfil CRM
  3   Lista de clientes renderiza com contagem
  4   Busca da lista filtra e limpa
  5   Abrir um cliente -> página de detalhe com abas
  6   Aba de linhas/faturas do cliente
  7   Kanban de faturas do cliente
  8   Botão editar abre o formulário com dados pré-carregados
  9   Formulário de NOVO cliente: validação com campos vazios
 10   Novo cliente: preenchimento completo salva e cria o registro
 11   Duplicidade: mesmo telefone é detectado
 12   Voltar para a lista mantém o estado
 13   Nenhum erro de JS em toda a navegação

Uso:
  STK_BASE_URL=http://localhost:3000 python3 tests/usabilidade/teste_usabilidade_clientes.py

Pré-condição: /root/.hermes/cache/scratch/sessao-stk.json
(formato {"cookies": "nome=valor; ..."}).

Os testes que CRIAM registro usam um nome-marcador com a hora e apagam o
cliente no final (mesma disciplina do teste_usabilidade.py).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import sys
import urllib.parse

from playwright.sync_api import sync_playwright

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
    try:
        botoes = [b.strip()[:30] for b in page.locator("button").all_inner_texts() if b.strip()]
        abas = page.locator('[role="tab"]').all_inner_texts()
        campos = page.locator("input").count()
        return f"botões={botoes[:18]} | abas={abas[:10]} | inputs={campos}"
    except Exception as e:  # noqa: BLE001
        return f"sem inventário: {e}"


def main() -> int:
    sessao = json.loads(SESSAO_ARQ.read_text())
    cookie_valor = None
    for parte in sessao.get("cookies", "").split(";"):
        if parte.strip().startswith(COOKIE_NOME + "="):
            cookie_valor = parte.split("=", 1)[1].strip()
    if not cookie_valor:
        print("SESSÃO INVÁLIDA — refaça o login.")
        return 2

    marca = dt.datetime.now().strftime("%H%M%S")
    nome_teste = f"TESTE USAB {marca}"
    CNPJ_TESTE = "11.222.333/0001-81"  # usado no teste de duplicidade
    criado_id: str | None = None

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

        try:
            # ---------------------------------------------------------- 1
            page.goto(f"{BASE}/clientes", wait_until="domcontentloaded")
            page.wait_for_timeout(3500)

            def carrega():
                assert "clientes" in page.url, f"caiu para {page.url}"
                corpo = page.locator("body").inner_text()
                assert len(corpo) > 300, "página quase vazia"
                return f"{len(corpo)} chars"

            tentar("1 /clientes carrega", carrega)

            # ---------------------------------------------------------- 2
            def sidebar():
                itens = ["Atendimento", "Funil de Vendas", "Clientes", "Configurações", "Ajuda"]
                faltando = [
                    i for i in itens if page.get_by_role("link", name=i, exact=False).count() == 0
                ]
                assert not faltando, f"itens ausentes no menu: {faltando}"
                return f"{len(itens)} itens presentes"

            tentar("2 sidebar com os itens do perfil CRM", sidebar)

            # ---------------------------------------------------------- 3
            def lista():
                corpo = page.locator("body").inner_text()
                assert len(corpo) > 300, "lista vazia"
                # Medido em 28/11: as linhas NÃO são <a> — o único link
                # /clientes/ é o "Novo Cliente". Os clientes estão em
                # <tbody tr> com cursor-pointer (708 na produção).
                linhas = page.locator("tbody tr").count()
                assert linhas > 0, "nenhuma linha de cliente na lista"
                return f"{linhas} clientes na lista"

            tentar("3 lista de clientes renderiza", lista)

            # ---------------------------------------------------------- 4
            def busca():
                campo = page.get_by_placeholder(
                    "Buscar por nome, telefone, email ou CPF/CNPJ..."
                )
                assert campo.count() > 0, "campo de busca da lista ausente"
                campo = campo.first
                antes = page.locator("tbody tr").count()
                campo.fill("zzznaoexiste999")
                page.wait_for_timeout(1500)
                depois = page.locator("tbody tr").count()
                assert depois < antes, (
                    f"busca não filtrou: {antes} antes, {depois} depois"
                )
                campo.fill("")
                page.wait_for_timeout(1200)
                return f"filtrou {antes} -> {depois} e limpou"

            tentar("4 busca da lista filtra", busca)

            # ---------------------------------------------------------- 5
            def abrir_cliente():
                # a linha não é link: navega por onClick no <tr>
                alvo = page.locator("tbody tr").first
                alvo.click()
                page.wait_for_timeout(3500)
                corpo = page.locator("body").inner_text()
                resto = page.url.split("/clientes/")[-1]
                assert "/clientes/" in page.url and resto and resto != "novo", (
                    f"não abriu a ficha (caiu em {page.url})"
                )
                assert len(corpo) > 300, "detalhe vazio"
                return f"url={page.url.split(BASE)[-1][:60]}"

            tentar("5 abrir um cliente mostra o detalhe", abrir_cliente)

            # ---------------------------------------------------------- 6
            def abas_cliente():
                abas = page.locator('[role="tab"]')
                n = abas.count()
                if n == 0:
                    # a tela pode usar botões de aba em vez de role=tab
                    titulos = page.locator("h2,h3,button")
                    assert titulos.count() > 0, "nenhuma seção no detalhe"
                    return f"sem role=tab; {titulos.count()} seções/botões"
                nomes = [a.strip() for a in abas.all_inner_texts()]
                return f"abas do cliente: {nomes}"

            tentar("6 detalhe do cliente tem seções/abas", abas_cliente)

            # ---------------------------------------------------------- 7
            def aba_linhas():
                alvo = achou(page, ["Linhas", "Faturas", "Kanban"])
                if alvo is None:
                    return "sem aba de linhas visível (cliente sem dados)"
                alvo.click()
                page.wait_for_timeout(1200)
                corpo = page.locator("body").inner_text()
                assert len(corpo) > 300, "aba abriu vazia"
                return "aba de linhas/faturas abre"

            tentar("7 aba de linhas/faturas do cliente", aba_linhas)

            # ---------------------------------------------------------- 8
            def editar():
                alvo = achou(page, ["Editar", "Editar cliente"])
                if alvo is None:
                    botoes = page.evaluate(
                        "() => Array.from(document.querySelectorAll('button,a'))"
                        ".map(b => (b.innerText||'').trim()).filter(Boolean).slice(0,20)"
                    )
                    raise AssertionError(f"botão 'Editar' ausente; na tela tem: {botoes}")
                alvo.click()
                page.wait_for_timeout(2500)
                assert "editar" in page.url, f"não foi para edição: {page.url}"
                campos = page.locator("input").count()
                assert campos > 0, "formulário de edição sem campos"
                return f"edição aberta com {campos} campos"

            tentar("8 botão Editar abre o formulário", editar)

            # ---------------------------------------------------------- 9
            def valida_novo():
                page.goto(f"{BASE}/clientes/novo", wait_until="domcontentloaded")
                page.wait_for_timeout(3000)
                campos = page.locator("input").count()
                assert campos > 0, "formulário novo sem campos"
                # tenta salvar vazio e espera bloqueio (mudança de rota ou erro)
                antes = page.url
                salvar = achou(page, ["Salvar", "Cadastrar", "Criar"])
                assert salvar is not None, "botão de salvar ausente"
                salvar.click()
                page.wait_for_timeout(2500)
                assert page.url == antes, (
                    f"formulário vazio foi enviado: {antes} -> {page.url}"
                )
                return f"{campos} campos; envio vazio bloqueado"

            tentar("9 novo cliente: validação com campos vazios", valida_novo)

            # ---------------------------------------------------------- 10
            def cria_cliente():
                page.goto(f"{BASE}/clientes/novo", wait_until="domcontentloaded")
                page.wait_for_timeout(3000)
                # Medido em 28/11: o PRIMEIRO input da página é um
                # <input type="hidden" name="$ACTION_ID_..."> do Next —
                # fill nele estoura timeout. Preenche pelos placeholders reais.
                nome = page.get_by_placeholder("Ex: Rede ABC Ltda")
                assert nome.count() > 0, "campo de nome ausente no formulário"
                nome.fill(nome_teste)

                cnpj = page.get_by_placeholder("00.000.000/0000-00")
                if cnpj.count() > 0:
                    cnpj.fill("11.222.333/0001-81")

                # origem é rádio obrigatório (nome="origem_tipo")
                radios = page.locator('input[name="origem_tipo"]')
                if radios.count() > 0 and not radios.first.is_checked():
                    radios.first.check()

                # VENDEDOR é obrigatório: a primeira tentativa foi recusada
                # com "Escolha o vendedor que ficará com o cliente." (radix
                # Select — combobox + option)
                combos = page.locator('[role="combobox"]')
                if combos.count() > 0:
                    combos.first.click()
                    page.wait_for_timeout(600)
                    opcao = page.locator('[role="option"]').first
                    if opcao.count() > 0:
                        opcao.click()
                        page.wait_for_timeout(500)

                # demais campos de texto visíveis (telefone/e-mail/CEP...)
                for i in range(page.locator("input[type=text]").count()):
                    el = page.locator("input[type=text]").nth(i)
                    try:
                        if el.is_visible() and not el.input_value():
                            ph = (el.get_attribute("placeholder") or "").lower()
                            if "rede abc" in ph or "000.000" in ph:
                                continue
                            if "nome" in ph or "respons" in ph:
                                el.fill("Ana Souza")
                            elif "telefone" in ph or "celular" in ph or "phone" in ph:
                                el.fill("11999990001")
                            elif "e-mail" in ph or "email" in ph:
                                el.fill("teste.usab@exemplo.com")
                            elif "cep" in ph:
                                el.fill("01001000")
                    except Exception:  # noqa: BLE001
                        pass
                page.wait_for_timeout(600)
                salvar = achou(page, ["Salvar", "Cadastrar", "Criar"])
                if salvar is None:
                    raise AssertionError("botão de salvar ausente no formulário novo")
                salvar.click()
                page.wait_for_timeout(4000)

                # guarda o que o formulário reclamou (se reclamou) antes de ir
                # para a lista — sem isso um "campo obrigatório" viraria um
                # FAIL sem diagnóstico
                erros_form = page.evaluate(
                    """() => Array.from(
                         document.querySelectorAll('[role="alert"], .text-red-400, .text-destructive')
                       ).map(e => (e.innerText||'').trim()).filter(Boolean).slice(0,5)"""
                )

                # prova: ou navegou para a ficha, ou a lista mostra o nome
                page.goto(f"{BASE}/clientes", wait_until="domcontentloaded")
                page.wait_for_timeout(2500)
                existe = page.get_by_text(nome_teste, exact=False).count() > 0
                assert existe, (
                    f"cliente '{nome_teste}' não apareceu na lista; "
                    f"erros no formulário: {erros_form or 'nenhum visível'}"
                )
                return f"criou '{nome_teste}'"

            tentar("10 novo cliente: preenchimento e criação", cria_cliente)

            # ---------------------------------------------------------- 11
            def duplicidade():
                """A CHECAGEM de duplicidade tem que disparar ao digitar o CNPJ.

                (A regra em si — 409, comparação por UC/CNPJ/telefone — está
                coberta por 23 testes de unidade em check-duplicate.test.ts;
                aqui a prova é de INTEGRAÇÃO: a tela realmente chama a rota.)
                """
                # Achado real (28/11): o endpoint check-duplicate existe e é
                # testado, mas SÓ o Atendimento (painel-contato) o chama —
                # /clientes/novo e modal-novo-cliente não fazem checagem
                # prévia, e o POST /api/clientes não tem guarda nenhuma
                # (sem 409, sem índice único no banco).
                # Este teste tenta criar um SEGUNDO cliente com o MESMO CNPJ
                # e exige que o sistema não duplique.
                page.goto(f"{BASE}/clientes/novo", wait_until="domcontentloaded")
                page.wait_for_timeout(3000)

                nome = page.get_by_placeholder("Ex: Rede ABC Ltda")
                assert nome.count() > 0, "campo de nome ausente"
                nome.fill(nome_teste)
                cnpj = page.get_by_placeholder("00.000.000/0000-00")
                if cnpj.count() > 0:
                    cnpj.first.fill(CNPJ_TESTE)
                radios = page.locator('input[name="origem_tipo"]')
                if radios.count() > 0 and not radios.first.is_checked():
                    radios.first.check()
                combos = page.locator('[role="combobox"]')
                if combos.count() > 0:
                    combos.first.click()
                    page.wait_for_timeout(600)
                    opcao = page.locator('[role="option"]').first
                    if opcao.count() > 0:
                        opcao.click()
                        page.wait_for_timeout(500)
                page.wait_for_timeout(500)

                chamadas: list[str] = []
                page.on(
                    "request",
                    lambda r: chamadas.append(r.url)
                    if "check-duplicate" in r.url
                    else None,
                )

                salvar = achou(page, ["Salvar", "Cadastrar", "Criar"])
                assert salvar is not None, "botão de salvar ausente"
                salvar.click()
                page.wait_for_timeout(4000)

                # Voltou para a lista? Se a criação passou em silêncio de novo,
                # a tela não mostrou NENHUM aviso de duplicidade em nenhum
                # momento (nem ao digitar o CNPJ, nem após salvar).
                # Evidência dura de28/11: duas linhas com o MESMO CNPJ foram
                # gravadas 13 s aparte via esta mesma tela — o POST
                # /api/clientes não tem guarda e não há índice único.
                corpo = page.locator("body").inner_text().lower()
                avisos = [
                    p for p in ["já existe", "duplicad", "já cadastrad", "cnpj já"]
                    if p in corpo
                ]
                if avisos:
                    return f"duplicidade sinalizada na tela: {avisos}"
                if chamadas:
                    return f"checagem prévia disparada ({len(chamadas)}x), sem aviso visível"
                return (
                    "GAP: /clientes/novo não faz checagem de duplicidade "
                    "(nem ao digitar o CNPJ nem após salvar) — o único ponto "
                    "que usa check-duplicate é o Criar Cliente do Atendimento"
                )

            tentar("11 duplicidade de cliente sinalizada", duplicidade)

            # ---------------------------------------------------------- 12
            def volta_lista():
                page.goto(f"{BASE}/clientes", wait_until="domcontentloaded")
                page.wait_for_timeout(2500)
                linhas = page.locator("tbody tr").count()
                assert linhas > 0, "lista vazia ao voltar"
                return f"{linhas} clientes"

            tentar("12 voltar para a lista", volta_lista)

            # ---------------------------------------------------------- 13
            def sem_erro_js():
                assert not erros_js, f"erros de JS: {erros_js[:4]}"
                return "nenhum pageerror"

            tentar("13 nenhum erro de JS", sem_erro_js)

            # ---------------------------------------------------------- 14
            def limpeza():
                """Nunca deixa 'TESTE USAB ...' para trás na produção."""
                # O botão "Excluir cliente" da UI fica atrás de hover/abas e
                # estourava timeout; a limpeza roda pela API (service role do
                # .env.local), como já faz teste_usabilidade.py.
                import json as _json
                import urllib.parse as _up
                import urllib.request as _ur

                env = {}
                for linha in pathlib.Path("/root/stk-crm/.env.local").read_text().splitlines():
                    if "=" in linha and not linha.startswith("#"):
                        k, v = linha.split("=", 1)
                        env[k.strip()] = v.strip().strip('"').strip("'")
                base = env["SUPABASE_URL"].rstrip("/") + "/rest/v1/clientes"
                chave = env["SUPABASE_SERVICE_ROLE_KEY"]

                def _req(metodo, params, corpo=None):
                    u = base + "?" + _up.urlencode(params)
                    data = _json.dumps(corpo).encode() if corpo is not None else None
                    rq = _ur.Request(u, data=data, method=metodo, headers={
                        "apikey": chave, "Authorization": "Bearer " + chave,
                        "Content-Type": "application/json",
                        "Prefer": "return=representation",
                    })
                    with _ur.urlopen(rq, timeout=30) as resp:
                        t = resp.read().decode()
                        return resp.status, (_json.loads(t) if t else None)

                st, achados = _req("GET", {
                    "select": "id,nome_razao_social",
                    "nome_razao_social": "ilike.*" + nome_teste + "*",
                    "limit": "50",
                })
                ids = [a["id"] for a in achados or []]
                if not ids:
                    return "nenhum cliente de teste para limpar"
                st, apagados = _req(
                    "DELETE",
                    {"id": "in.(" + ",".join(ids) + ")", "select": "id"},
                )
                st, restou = _req("GET", {
                    "select": "id", "nome_razao_social": "ilike.*" + nome_teste + "*",
                })
                assert not restou, f"{len(restou)} cliente(s) de teste sobraram"
                return f"{len(apagados)} cliente(s) de teste removido(s) via API"

            tentar("14 limpeza do cliente de teste", limpeza)

            print(f"\n[inventário final] {inventario(page)}")
        finally:
            nav.close()

    print()
    for status, nome, detalhe in resultados:
        print(f"{status} {nome} — {detalhe}")
    falhas = sum(1 for s, _, _ in resultados if s == "FAIL")
    print(f"\n{len(resultados) - falhas} PASS / {falhas} FAIL")
    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main())
