#!/usr/bin/env python3
"""
Usabilidade — Novo Disparo: o WhatsApp é o PRIMEIRO campo e o aviso
diz QUAL falta (pedido do João, 04/12).

Roda contra produção com cliques reais. NÃO cria disparo nenhum — só
abre o formulário, lê a ordem dos campos e tenta submeter vazio.
"""
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

BASE = "https://stk-crm-amber-delta.vercel.app"
SESSAO = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")

falhas = 0


def check(cond, msg):
    global falhas
    if cond:
        print(f"  PASS  {msg}")
    else:
        falhas += 1
        print(f"  FAIL  {msg}")


if not SESSAO.exists():
    print("sem sessão — rode gerar_sessao_teste.py antes")
    sys.exit(2)

cookie = json.loads(SESSAO.read_text())["cookies"]

# o arquivo guarda TODOS os cookies num string "n1=v1; n2=v2; ..."
cookies_navegador = []
for par in cookie.split(";"):
    par = par.strip()
    if "=" in par:
        k, _, v = par.partition("=")
        cookies_navegador.append({
            "name": k.strip(), "value": v.strip(),
            "domain": "stk-crm-amber-delta.vercel.app", "path": "/",
        })
print(f"cookies a injetar: {[c['name'] for c in cookies_navegador]}")

with sync_playwright() as pw:
    nav = pw.chromium.launch(
        headless=True,
        args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"],
    )
    ctx = nav.new_context(viewport={"width": 1440, "height": 900})
    ctx.add_cookies(cookies_navegador)
    page = ctx.new_page()

    print("\n1) abre /marketing/campanhas")
    page.goto(f"{BASE}/marketing/campanhas", wait_until="domcontentloaded")
    page.wait_for_timeout(5000)
    check("/login" not in page.url, f"não foi pro login (url={page.url})")

    print("2) abre o formulário de Novo Disparo")
    botao = page.get_by_role("button", name="Novo Disparo").or_(
        page.get_by_role("button", name="Novo disparo")
    ).or_(page.get_by_role("button", name="+ Novo"))
    if botao.count() == 0:
        # qualquer botão que abra o form
        candidatos = page.locator("button").filter(has_text="Novo")
        check(candidatos.count() > 0, "há um botão 'Novo' na tela")
        if candidatos.count():
            candidatos.first.click()
    else:
        botao.first.click()
    page.wait_for_timeout(2500)

    print("3) ordem dos campos")
    labels = page.locator("label").all_inner_texts()
    alvos = [l.strip() for l in labels
             if any(k in l for k in ("WhatsApp", "Nome do Disparo", "Meta de Mensagens"))]
    print(f"    labels achados: {alvos}")
    check(alvos[0].startswith("Selecionar WhatsApp") if alvos else False,
          "WhatsApp é o PRIMEIRO dos três")
    if len(alvos) >= 3:
        check("Nome do Disparo" in alvos[1], f"2º = Nome ({alvos[1]})")
        check("Meta de Mensagens" in alvos[2], f"3º = Meta ({alvos[2]})")

    print("4) submete SEM escolher o WhatsApp → aviso deve apontar o campo")
    # preenche nome (para o WhatsApp ser o único faltante)
    nome_input = page.locator('input[placeholder*="Envio 1"]')
    if nome_input.count():
        nome_input.first.fill("Teste ordem - nao salvar")
    btn_enviar = page.locator("button", has_text="Criar Disparo").or_(
        page.locator("button", has_text="Salvar Disparo")
    ).or_(page.locator("button", has_text="Criar"))
    if btn_enviar.count():
        btn_enviar.first.click()
        page.wait_for_timeout(2000)
        body = page.locator("body").inner_text()
        check("Selecione o WhatsApp" in body,
              "aviso cita o WhatsApp (não o genérico)")
    else:
        check(False, "achou o botão de criar/salvar")

    nav.close()

print(f"\n{'='*46}\n{'TODOS PASSARAM' if falhas == 0 else f'{falhas} FALHA(S)'}\n{'='*46}")
sys.exit(1 if falhas else 0)
