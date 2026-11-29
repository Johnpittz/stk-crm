#!/usr/bin/env python3
"""Sonda 2 — confirma comportamento dos 4 itens que falharam na bateria.

Cada teste: tenta a ação de verdade e imprime o erro COMPLETO do Playwright,
para dizer se é bug do produto ou seletor errado do teste.
Uso: STK_BASE_URL=http://localhost:3001 python3 tests/usabilidade/sonda2_atendimento.py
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
        page.goto(f"{BASE}/atendimento", wait_until="networkidle", timeout=60000)
        page.wait_for_timeout(3500)

        # ---------- A. presença: onde está o switch de verdade ----------
        print("=== A. switch de presença (perto do rótulo Ativo) ===")
        print(page.evaluate(
            """() => {
              const rotulo = [...document.querySelectorAll('span')].find(e =>
                (e.textContent||'').trim() === 'Ativo' && e.children.length === 0);
              if (!rotulo) return 'sem rótulo Ativo';
              const cont = rotulo.closest('div');
              const sw = cont ? cont.querySelector('[role=switch],button.peer,button') : null;
              const sw2 = document.querySelector('button.peer');
              const alvo = sw || sw2;
              if (!alvo) return 'sem switch';
              const r = alvo.getBoundingClientRect();
              return {
                classe: (alvo.className||'').toString().slice(0,100),
                role: alvo.getAttribute('role'),
                aria: alvo.getAttribute('aria-checked'),
                caixa: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
                paiDoRotulo: (cont ? cont.className : '').toString().slice(0,80),
                textosIrmaos: cont ? [...cont.children].map(c => (c.innerText||'').trim().slice(0,20)) : [],
              };
            }"""
        ))

        print("\n--- A2. clicar no switch e ver se muda ---")
        try:
            antes = page.evaluate(
                "() => { const s = document.querySelector('button.peer');"
                " return s ? s.getAttribute('aria-checked') : 'sem switch'; }"
            )
            page.locator("button.peer").first.click(timeout=8000)
            page.wait_for_timeout(1200)
            depois = page.evaluate(
                "() => { const s = document.querySelector('button.peer');"
                " return s ? s.getAttribute('aria-checked') : 'sem switch'; }"
            )
            print(f"aria-checked: {antes} -> {depois}  |  {'MUDOU ✓' if antes != depois else 'NÃO MUDOU ✗'}")
            # restaura
            if antes != depois:
                page.locator("button.peer").first.click(timeout=8000)
                page.wait_for_timeout(800)
        except Exception as e:
            print("ERRO AO CLICAR:", str(e)[:600])

        # ---------- B. Novo Contato ----------
        print("\n=== B. botão 'Novo Contato' (por title) ===")
        try:
            alvo = page.get_by_title("Buscar contatos WhatsApp").first
            alvo.click(timeout=10000)
            page.wait_for_timeout(1500)
            dlg = page.evaluate(
                """() => {
                  const t = [...document.querySelectorAll('h1,h2,h3,[role=dialog],div')]
                    .map(e => (e.innerText||'').trim())
                    .filter(s => s && s.length < 60 && /contato|whatsapp|número|telefone/i.test(s));
                  return [...new Set(t)].slice(0, 8);
                }"""
            )
            print("clique OK. Textos após abrir:", dlg)
            page.keyboard.press("Escape")
            page.wait_for_timeout(600)
        except Exception as e:
            print("ERRO AO CLICAR Novo Contato:", str(e)[:900])

        # ---------- C. linhas de conversa ----------
        print("\n=== C. estrutura real da lista de conversas ===")
        print(page.evaluate(
            """() => {
              const busca = document.querySelector('input[placeholder="Buscar conversa..."]');
              if (!busca) return 'sem campo de busca';
              let caixa = busca;
              for (let i = 0; i < 8 && caixa; i++) {
                caixa = caixa.parentElement;
                if (caixa && caixa.querySelectorAll('li, [class*="rounded-lg"]').length > 3) break;
              }
              const itens = [...(caixa||document).querySelectorAll('li, [class*="rounded-lg"]')]
                .filter(e => (e.innerText||'').length > 8)
                .slice(0, 4);
              return itens.map(e => ({
                tag: e.tagName,
                classe: (e.className||'').toString().slice(0,120),
                texto: (e.innerText||'').replace(/\\n/g,' | ').slice(0,80),
                tem_onclick: typeof e.onclick === 'function',
                tem_role: e.getAttribute('role'),
              }));
            }"""
        ))

        print("\n--- C2. clicar na primeira conversa ---")
        try:
            linhas = page.locator('li, [class*="rounded-lg"]')
            # acha a linha cujo texto contenha "@" ou "CLIENTE" ou tenha 2+ quebras
            candidatas = page.evaluate(
                """() => [...document.querySelectorAll('li,[class*="rounded-lg"]')]
                  .filter(e => (e.innerText||'').split('\\n').length >= 2 && e.getBoundingClientRect().height > 40)
                  .map((e,i) => ({i, texto: (e.innerText||'').replace(/\\n/g,' | ').slice(0,60),
                                  classe: (e.className||'').toString().slice(0,90)}))"""
            )
            print("candidatas a linha de conversa:", candidatas[:4])
            if candidatas:
                idx = candidatas[0]["i"]
                seletor = '[class*="rounded-lg"]'
                alvos = page.locator(seletor)
                # re-descobre o índice no seletor usado
                total = alvos.count()
                alvo_final = None
                for k in range(total):
                    el = alvos.nth(k)
                    try:
                        txt = el.inner_text(timeout=500)
                    except Exception:
                        continue
                    if candidatas[0]["texto"].split(" | ")[0][:20] in txt and el.bounding_box():
                        alvo_final = el
                        break
                if alvo_final:
                    alvo_final.click(timeout=10000)
                    page.wait_for_timeout(1500)
                    estado = page.evaluate(
                        """() => ({
                          vazio: !!document.body.innerText.match(/Selecione uma conversa para iniciar/i),
                          temCaixaMsg: !!document.querySelector('textarea, input[placeholder*="mensagem" i], [contenteditable="true"]'),
                        })"""
                    )
                    print("após clicar na conversa:", estado)
                else:
                    print("não consegui apontar a linha")
        except Exception as e:
            print("ERRO AO CLICAR conversa:", str(e)[:900])

        # ---------- D. painel de contato ----------
        print("\n=== D. painel de contato ===")
        try:
            page.get_by_title("Fechar painel de contato").first.click(timeout=10000)
            page.wait_for_timeout(1200)
            depois = page.evaluate(
                "() => !!document.querySelector('[title=\"Fechar painel de contato\"]')"
            )
            print("painel ainda aberto após clicar em Fechar?", depois, "(esperado: False)")
        except Exception as e:
            print("ERRO AO CLICAR Fechar painel:", str(e)[:900])

        page.screenshot(path="/root/.hermes/cache/scratch/atendimento-sonda2.png")
        print("\nscreenshot: /root/.hermes/cache/scratch/atendimento-sonda2.png")
        nav.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
