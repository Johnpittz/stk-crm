#!/usr/bin/env python3
"""Sonda CLIENTES — calibra seletores e mostra o que a tela realmente tem."""
from __future__ import annotations

import json
import os
import pathlib
import sys
import urllib.parse

from playwright.sync_api import sync_playwright

BASE = os.environ.get("STK_BASE_URL", "https://stk-crm-amber-delta.vercel.app")
SESSAO_ARQ = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE_NOME = "sb-nizreygwaqqojwrorpqo-auth-token"


def main() -> int:
    sessao = json.loads(SESSAO_ARQ.read_text())
    valor = next(
        (p.split("=", 1)[1].strip() for p in sessao.get("cookies", "").split(";")
         if p.strip().startswith(COOKIE_NOME + "=")),
        None,
    )
    if not valor:
        print("sem sessão")
        return 2
    host = urllib.parse.urlparse(BASE).netloc

    with sync_playwright() as pw:
        nav = pw.chromium.launch(
            headless=True, args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"]
        )
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_cookies([{
            "name": COOKIE_NOME, "value": valor, "domain": host, "path": "/",
            "httpOnly": False, "secure": BASE.startswith("https"),
        }])
        page = ctx.new_page()
        falhas: list[str] = []
        page.on("response", lambda r: falhas.append(f"{r.status} {r.url.split('?')[0][-70:]}")
                if r.status >= 400 and "/api/" in r.url else None)
        page.goto(f"{BASE}/clientes", wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(7000)

        print("=== (1) linhas / clientes na lista ===")
        print(page.evaluate("""() => ({
            linksCliente: document.querySelectorAll('a[href*="/clientes/"]').length,
            tr: document.querySelectorAll('tbody tr').length,
            cursorPointer: document.querySelectorAll('[class*="cursor-pointer"]').length,
            overflowCursor: document.querySelectorAll('[class*="overflow-hidden"][class*="cursor-pointer"]').length,
            titulo: (document.querySelector('h1,h2')||{}).innerText||'',
        })"""))

        print("\n=== (2) campos de busca (placeholder + tipo + visível) ===")
        for i in range(page.locator("input").count()):
            el = page.locator("input").nth(i)
            print("  ", {
                "i": i, "ph": el.get_attribute("placeholder"),
                "type": el.get_attribute("type"),
                "visivel": el.is_visible(),
            })

        print("\n=== (3) os 3 primeiros links de cliente ===")
        print(page.evaluate("""() => Array.from(document.querySelectorAll('a[href*="/clientes/"]'))
            .slice(0,3).map(a => ({ href: a.getAttribute('href'), txt: (a.innerText||'').replace(/\\n/g,' | ').slice(0,70) }))"""))

        print("\n=== (4) abrir o PRIMEIRO cliente real ===")
        alvo = page.locator('a[href*="/clientes/"]').filter(has_not_text="novo").first
        href = alvo.get_attribute("href") if alvo.count() else None
        print("   href:", href)
        if href and "/clientes/novo" not in href:
            page.goto(BASE + href, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(5000)
            print("   url:", page.url)
            print("   botões Editar:", page.get_by_role("button", name="Editar").count(),
                  "| links Editar:", page.get_by_text("Editar", exact=False).count())
            print("   tem 'Editar' no corpo:", "Editar" in page.locator("body").inner_text())

        print("\n=== (5) /clientes/novo — inputs reais ===")
        page.goto(f"{BASE}/clientes/novo", wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(5000)
        print(page.evaluate("""() => Array.from(document.querySelectorAll('input'))
            .slice(0,8).map((el,i) => ({ i, type: el.type, ph: el.placeholder||'',
                visivel: !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length),
                name: (el.name||'').slice(0,40) }))"""))

        print("\n=== (6) falhas de API ===")
        print("  ", falhas or "(nenhuma)")

        nav.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
