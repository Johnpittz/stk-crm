#!/usr/bin/env python3
"""Sonda 4 — por que a tela mostra 0 conversas se a API devolve 200?

Compara, DENTRO da mesma página logada:
  (a) o que /api/atendimentos/page-data devolve para o navegador
  (b) o que os chips 'Todas (N)' / 'Sem resposta (N)' mostram
  (c) todos os textos 'Todas ...' da tela e em qual elemento estão
  (d) o que o filtro (line 172 da page) deixaria passar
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

    with sync_playwright() as pw:
        nav = pw.chromium.launch(headless=True)
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_cookies([{
            "name": COOKIE_NOME, "value": valor, "domain": host, "path": "/",
            "httpOnly": False, "secure": BASE.startswith("https"),
        }])
        page = ctx.new_page()
        page.goto(f"{BASE}/atendimento", wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(6000)

        print("=== (a) page-data lido PELO NAVEGADOR ===")
        api = page.evaluate(
            """async () => {
                 const r = await fetch('/api/atendimentos/page-data');
                 const d = await r.json();
                 return { status: r.status, n: (d.atendimentos||[]).length,
                          instancias: (d.instancias||[]).length,
                          mensagens: (d.mensagens||[]).length };
               }"""
        )
        print("  ", api)

        print("\n=== (b) chips e contagens na tela ===")
        chips = page.evaluate(
            """() => Array.from(document.querySelectorAll('button'))
                 .map(b => (b.innerText||'').replace(/\\n/g,' ').trim())
                 .filter(t => /Todas|Sem resposta|Carregando/.test(t))"""
        )
        print("  ", chips)

        print("\n=== (c) todos os elementos com 'Todas' (texto + tag + classe) ===")
        onde = page.evaluate(
            """() => Array.from(document.querySelectorAll('*'))
                 .filter(el => el.children.length === 0 && /Todas/.test(el.textContent||''))
                 .map(el => ({ tag: el.tagName, txt: (el.textContent||'').trim().slice(0,60),
                               cls: (el.className||'').toString().slice(0,80) }))"""
        )
        for o in onde:
            print("  ", o)

        print("\n=== (d) estado do loader / mensagem de vazio ===")
        corpo = page.evaluate(
            """() => {
                 const b = document.body.innerText;
                 return { temCarregando: /Carregando/i.test(b),
                          temVazio: /Nenhuma conversa|Nenhum atendimento|Selecione uma conversa/i.test(b),
                          recorte: (b.match(/Filtrar por etiqueta[^]{0,120}/)||[''])[0].replace(/\\n/g,' | ') };
               }"""
        )
        print("  ", corpo)

        # linhas renderizadas
        linhas = page.evaluate(
            """() => document.querySelectorAll('[class*="overflow-hidden"][class*="cursor-pointer"]').length"""
        )
        print(f"\n=== linhas de conversa renderizadas: {linhas} ===")

        page.screenshot(path="/root/.hermes/cache/scratch/atendimento-sonda4.png", full_page=False)
        print("screenshot: /root/.hermes/cache/scratch/atendimento-sonda4.png")
        nav.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
