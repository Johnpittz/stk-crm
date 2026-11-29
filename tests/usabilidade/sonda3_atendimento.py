#!/usr/bin/env python3
"""Sonda 3 — a lista de conversas do Atendimento carrega mesmo?

Mede: estado da lista após 20s, requisições que falharam (status >= 400),
e o que a API de página devolveu. Distingue bug de produto de ambiente local.
Uso: STK_BASE_URL=http://localhost:3001 python3 tests/usabilidade/sonda3_atendimento.py
"""
from __future__ import annotations

import json
import os
import pathlib
import sys
import urllib.parse

from playwright.sync_api import sync_playwright

BASE = os.environ.get("STK_BASE_URL", "http://localhost:3001")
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
    falhas: list[str] = []
    ok_api: list[str] = []
    console: list[str] = []

    with sync_playwright() as pw:
        nav = pw.chromium.launch(headless=True)
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_cookies([{
            "name": COOKIE_NOME, "value": valor, "domain": host, "path": "/",
            "httpOnly": False, "secure": BASE.startswith("https"),
        }])
        page = ctx.new_page()
        page.on(
            "response",
            lambda r: (
                falhas.append(f"{r.status} {r.url.split('?')[0][-90:]}")
                if r.status >= 400 and "/api/" in r.url
                else ok_api.append(f"{r.status} {r.url.split('?')[0][-70:]}")
                if "/api/" in r.url
                else None
            ),
        )
        page.on("console", lambda m: console.append(f"{m.type}: {m.text[:200]}")
                if m.type in ("error", "warning") else None)

        page.goto(f"{BASE}/atendimento", wait_until="domcontentloaded", timeout=60000)

        for espera in (5000, 10000, 20000):
            page.wait_for_timeout(espera if espera == 5000 else espera - (5000 if espera == 10000 else 10000))
            estado = page.evaluate(
                """() => {
                  const busca = document.querySelector('input[placeholder="Buscar conversa..."]');
                  let cont = busca;
                  for (let i = 0; i < 9 && cont; i++) {
                    cont = cont.parentElement;
                    if (cont && /Todas \\(/.test(cont.innerText||'')) break;
                  }
                  const txt = cont ? (cont.innerText||'').replace(/\\n/g,' | ').slice(0,220) : 'sem contêiner';
                  const linhas = document.querySelectorAll('[class*="overflow-hidden"][class*="cursor-pointer"]').length;
                  const carregando = /Carregando/i.test(txt);
                  return { txt, linhas, carregando };
                }"""
            )
            print(f"[{espera}ms] linhas={estado['linhas']} carregando={estado['carregando']}")
            print(f"          {estado['txt']}")

        print("\n=== requisições /api/ que FALHARAM ===")
        for f in sorted(set(falhas)):
            print("  ", f)
        if not falhas:
            print("   (nenhuma)")

        print("\n=== APIs de página (ok) ===")
        for o in sorted(set(ok_api))[:20]:
            print("  ", o)

        print("\n=== console (erros/avisos) ===")
        for c in console[:15]:
            print("  ", c)
        if not console:
            print("   (limpo)")

        page.screenshot(path="/root/.hermes/cache/scratch/atendimento-sonda3.png", full_page=False)
        print("\nscreenshot: /root/.hermes/cache/scratch/atendimento-sonda3.png")
        nav.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
