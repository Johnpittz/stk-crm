#!/usr/bin/env python3
"""Sonda: lê a estrutura REAL da tela /atendimento para calibrar a bateria.

Não altera nada — só navega e imprime o que existe (classes, caixas, visibilidade).
Uso: STK_BASE_URL=http://localhost:3001 python3 tests/usabilidade/sonda_atendimento.py
"""
from __future__ import annotations

import json
import os
import pathlib
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("STK_BASE_URL", "http://localhost:3001")
SESSAO_ARQ = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE_NOME = "sb-nizreygwaqqojwrorpqo-auth-token"


def main() -> int:
    sessao = json.loads(SESSAO_ARQ.read_text())
    valor = None
    for parte in sessao.get("cookies", "").split(";"):
        if parte.strip().startswith(COOKIE_NOME + "="):
            valor = parte.split("=", 1)[1].strip()
    if not valor:
        print("sem sessão")
        return 2

    import urllib.parse

    host = urllib.parse.urlparse(BASE).netloc
    with sync_playwright() as pw:
        nav = pw.chromium.launch(headless=True)
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_cookies(
            [{
                "name": COOKIE_NOME,
                "value": valor,
                "domain": host,
                "path": "/",
                "httpOnly": False,
                "secure": BASE.startswith("https"),
            }]
        )
        page = ctx.new_page()
        page.goto(f"{BASE}/atendimento", wait_until="networkidle", timeout=60000)
        page.wait_for_timeout(3000)

        print("URL:", page.url)
        print("\n=== 1. elementos com texto 'Ativo' ou 'Oculto' ===")
        print(page.evaluate(
            """() => {
              const alvos = [...document.querySelectorAll('*')].filter(e =>
                e.children.length === 0 && /^(Ativo|Oculto)$/.test((e.textContent||'').trim()));
              return alvos.map(e => {
                const r = e.getBoundingClientRect();
                const p = e.closest('button,[role=switch],[role=checkbox],a');
                const pr = p ? p.getBoundingClientRect() : null;
                return {
                  tag: e.tagName, cls: (e.className||'').toString().slice(0,60),
                  caixa: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
                  pai: p ? p.tagName + '|' + (p.getAttribute('role')||'') + '|' + (p.className||'').toString().slice(0,70) : null,
                  paiCaixa: pr ? [Math.round(pr.x), Math.round(pr.y), Math.round(pr.width), Math.round(pr.height)] : null,
                };
              });
            }"""
        ))

        print("\n=== 2. 'Novo Contato' — botão e visibilidade ===")
        print(page.evaluate(
            """() => {
              const el = [...document.querySelectorAll('*')].find(e =>
                e.children.length === 0 && (e.textContent||'').trim() === 'Novo Contato');
              if (!el) return 'não encontrado';
              const r = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              const pai = el.closest('button,a,[role=button]');
              const pr = pai ? pai.getBoundingClientRect() : null;
              const topEl = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
              return {
                tag: el.tagName, cls: (el.className||'').toString(),
                caixa: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
                display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
                pai: pai ? {tag: pai.tagName, cls: (pai.className||'').toString().slice(0,80), caixa: pr && [Math.round(pr.x), Math.round(pr.y), Math.round(pr.width), Math.round(pr.height)]} : null,
                oQueEstaPorCima: topEl ? topEl.tagName + '|' + (topEl.className||'').toString().slice(0,80) : null,
                mesmoElemento: topEl === el || (pai ? topEl === pai : false),
              };
            }"""
        ))

        print("\n=== 3. linhas de conversa (estrutura) ===")
        print(page.evaluate(
            """() => {
              const busca = document.querySelector('input[placeholder="Buscar conversa..."]');
              if (!busca) return 'sem campo de busca';
              // sobe até o contêiner e acha elementos clicáveis com nome do cliente
              let no = busca;
              for (let i = 0; i < 6 && no; i++) no = no.parentElement;
              const cands = [...document.querySelectorAll('[class*="cursor-pointer"]')].slice(0, 8);
              return cands.map(e => {
                const r = e.getBoundingClientRect();
                return {
                  tag: e.tagName,
                  cls: (e.className||'').toString().slice(0,90),
                  texto: (e.innerText||'').replace(/\\n/g,' | ').slice(0,70),
                  caixa: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
                  visivel: r.width > 0 && r.height > 0,
                };
              });
            }"""
        ))

        print("\n=== 4. 'Fechar painel de contato' ===")
        print(page.evaluate(
            """() => {
              const b = document.querySelector('[title="Fechar painel de contato"]');
              if (!b) return 'não existe no DOM';
              const r = b.getBoundingClientRect();
              const cs = getComputedStyle(b);
              const top = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
              return {
                caixa: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
                display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
                pointerEvents: cs.pointerEvents,
                oQueEstaPorCima: top ? top.tagName + '|' + (top.getAttribute('title')||'') + '|' + (top.className||'').toString().slice(0,60) : null,
              };
            }"""
        ))

        print("\n=== 5. todos os botões/switches com role (inventário) ===")
        print(page.evaluate(
            """() => [...document.querySelectorAll('button,[role=switch],[role=checkbox],[role=tab]')]
              .map(e => {
                const r = e.getBoundingClientRect();
                return ((e.getAttribute('aria-label')||e.getAttribute('title')||(e.innerText||'').trim().slice(0,28)) || e.tagName)
                  + (r.width>0 && r.height>0 ? '' : ' [OCULTO]');
              })
              .filter((v,i,a)=>a.indexOf(v)===i)"""
        ))

        page.screenshot(path="/root/.hermes/cache/scratch/atendimento-sonda.png", full_page=False)
        print("\nscreenshot: /root/.hermes/cache/scratch/atendimento-sonda.png")
        nav.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
