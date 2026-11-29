#!/usr/bin/env python3
"""Sonda: por que o clique no combobox do produto dá timeout em produção."""
import json, os, pathlib, sys, urllib.parse
from playwright.sync_api import sync_playwright

BASE = os.environ.get("STK_BASE_URL", "https://stk-crm-amber-delta.vercel.app")
SESSAO = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE = "sb-nizreygwaqqojwrorpqo-auth-token"

sessao = json.loads(SESSAO.read_text())
valor = None
for p in sessao.get("cookies", "").split(";"):
    if p.strip().startswith(COOKIE + "="):
        valor = p.split("=", 1)[1].strip()
if not valor:
    print("SEM SESSAO"); sys.exit(2)

with sync_playwright() as pw:
    nav = pw.chromium.launch(headless=True, args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"])
    ctx = nav.new_context(viewport={"width": 1440, "height": 900})
    ctx.add_cookies([{"name": COOKIE, "value": valor,
                      "domain": urllib.parse.urlparse(BASE).netloc,
                      "path": "/", "httpOnly": False,
                      "secure": BASE.startswith("https")}])
    page = ctx.new_page()
    page.goto(f"{BASE}/vendas", wait_until="domcontentloaded")
    page.wait_for_timeout(3500)

    page.locator('button:has-text("Nova Venda"):visible').first.click()
    page.wait_for_timeout(2500)
    print("modal aberto:", page.locator("#cliente").count())

    # 1) seleciona cliente
    page.locator("#cliente").click()
    page.wait_for_timeout(800)
    print("opcoes apos abrir cliente:", page.locator('[role="option"]:visible').count())
    page.keyboard.press("ArrowDown"); page.wait_for_timeout(200)
    page.keyboard.press("Enter"); page.wait_for_timeout(700)
    print("trigger cliente:", page.locator("#cliente").inner_text().strip()[:40])
    print("dropdown ainda aberto (option visivel):", page.locator('[role="option"]:visible').count())
    print("combobox count:", page.locator('[role="combobox"]').count())

    # 2) tenta SEM Escape e mede o que cobre o botao do produto
    combos = page.locator('[role="combobox"]')
    print("combos:", [combos.nth(i).inner_text().strip()[:30] for i in range(combos.count())])
    alvo = combos.nth(2)
    box = alvo.bounding_box()
    print("bounding box produto:", box)
    if box:
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        topo = page.evaluate(
            "([x,y]) => { const e = document.elementFromPoint(x,y);"
            " return e ? (e.tagName + '.' + (e.className||'').toString().slice(0,60) + ' role=' + e.getAttribute('role')) : 'null'; }",
            [cx, cy],
        )
        print("elementFromPoint no centro do produto:", topo)

    # 3) tenta clicar com force
    try:
        alvo.click(timeout=5000)
        print("click normal: OK")
    except Exception as e:
        print("click normal FALHOU:", str(e)[:150])
        try:
            alvo.click(timeout=5000, force=True)
            print("click force: OK")
        except Exception as e2:
            print("click force FALHOU:", str(e2)[:150])
    page.wait_for_timeout(800)
    print("dropdown do produto aberto:", page.locator('[role="option"]:visible').count())
    print("texto do trigger produto (apos clique):", page.locator('[role="combobox"]').nth(2).inner_text().strip()[:40])

    # --- TESTE A: clicar direto na opcao visivel
    opts = page.locator('[role="option"]:visible')
    print("A) opcoes visiveis:", opts.count())
    if opts.count():
        try:
            opts.first.click(timeout=5000)
            page.wait_for_timeout(700)
            print("A) trigger apos clique na opcao:", page.locator('[role="combobox"]').nth(2).inner_text().strip()[:40])
        except Exception as e:
            print("A) clique na opcao FALHOU:", str(e)[:200])

    # --- TESTE B: reabre e usa teclado com foco explicito
    t2 = page.locator('[role="combobox"]').nth(2)
    t2.click()
    page.wait_for_timeout(800)
    print("B) dropdown reabriu:", page.locator('[role="option"]:visible').count())
    # foca o listbox/content explicitamente
    focado = page.evaluate("() => { const c = document.querySelector('[role=\"listbox\"]'); if (c) { c.focus(); return document.activeElement.tagName + '/' + document.activeElement.getAttribute('role'); } return 'sem listbox'; }")
    print("B) foco apos focus():", focado)
    page.keyboard.press("ArrowDown"); page.wait_for_timeout(250)
    page.keyboard.press("Enter"); page.wait_for_timeout(700)
    print("B) trigger apos teclado:", page.locator('[role="combobox"]').nth(2).inner_text().strip()[:40])

    # --- TESTE C: dispatch de click na opcao (sem hit-testing)
    t2.click()
    page.wait_for_timeout(800)
    o = page.locator('[role="option"]:visible').first
    if o.count():
        o.dispatch_event("click")
        page.wait_for_timeout(700)
        print("C) trigger apos dispatch:", page.locator('[role="combobox"]').nth(2).inner_text().strip()[:40])

    page.screenshot(path="/root/.hermes/cache/scratch/sonda_vendas.png", full_page=False)
    print("screenshot: /root/.hermes/cache/scratch/sonda_vendas.png")
    nav.close()
