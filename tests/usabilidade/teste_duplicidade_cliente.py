#!/usr/bin/env python3
"""Prova da correção de duplicidade — curta, para não estourar RAM.

Fluxo: cria um cliente de tenta criar OUTRO com o MESMO CNPJ e exige que a
tela mostre o aviso do 409 do servidor (em vez de criar em silêncio).
Remove tudo no final, sempre.

Uso: STK_BASE_URL=http://localhost:3001 python3 teste_duplicidade_cliente.py
"""
from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import sys
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

BASE = os.environ.get("STK_BASE_URL", "http://localhost:3001").rstrip("/")
SESSAO = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
MARCADOR = dt.datetime.now().strftime("%H%M%S")
NOME = f"TESTE DUP {MARCADOR}"
CNPJ = "11.222.333/0001-81"

resultado: list[str] = []


def tentar(nome: str, fn):
    try:
        r = fn()
        resultado.append(f"PASS {nome} — {r}")
        print(f"PASS {nome} — {r}")
    except Exception as e:  # noqa: BLE001
        resultado.append(f"FAIL {nome} — {type(e).__name__}: {e}")
        print(f"FAIL {nome} — {type(e).__name__}: {e}")


# ---------- limpeza via API ----------
def env():
    d = {}
    for linha in pathlib.Path("/root/stk-crm/.env.local").read_text().splitlines():
        if "=" in linha and not linha.startswith("#"):
            k, v = linha.split("=", 1)
            d[k.strip()] = v.strip().strip('"').strip("'")
    return d


def api_limpar() -> str:
    e = env()
    base = e["SUPABASE_URL"].rstrip("/") + "/rest/v1/clientes"
    chave = e["SUPABASE_SERVICE_ROLE_KEY"]

    def req(metodo, params):
        u = base + "?" + urllib.parse.urlencode(params)
        rq = urllib.request.Request(u, method=metodo, headers={
            "apikey": chave, "Authorization": "Bearer " + chave,
            "Content-Type": "application/json", "Prefer": "return=representation",
        })
        with urllib.request.urlopen(rq, timeout=30) as resp:
            t = resp.read().decode()
            return resp.status, (json.loads(t) if t else None)

    st, achados = req("GET", {"select": "id", "nome_razao_social": "ilike.*" + NOME + "*", "limit": "20"})
    ids = [a["id"] for a in achados or []]
    if not ids:
        return "nada para limpar"
    req("DELETE", {"id": "in.(" + ",".join(ids) + ")", "select": "id"})
    return f"{len(ids)} cliente(s) de teste removido(s)"


def main() -> int:
    if not SESSAO.exists():
        print("sem sessão")
        return 1
    cookies = json.loads(SESSAO.read_text())["cookies"]

    with sync_playwright() as pw:
        nav = pw.chromium.launch(headless=True, args=[
            "--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu",
        ])
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        partes = [p.strip() for p in cookies.split(";") if "=" in p]
        ck = []
        for p in partes:
            nome, _, valor = p.partition("=")
            ck.append({"name": nome, "value": valor,
                       "domain": "localhost", "path": "/"})
        ctx.add_cookies(ck)
        page = ctx.new_page()

        def preencher_e_salvar() -> str:
            page.goto(f"{BASE}/clientes/novo", wait_until="domcontentloaded")
            page.wait_for_timeout(3500)
            nome = page.get_by_placeholder("Ex: Rede ABC Ltda")
            assert nome.count() > 0, "campo de nome ausente"
            nome.fill(NOME)
            cnpj = page.get_by_placeholder("00.000.000/0000-00")
            assert cnpj.count() > 0, "campo de CNPJ ausente"
            cnpj.first.fill(CNPJ)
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
            page.wait_for_timeout(400)
            salvar = None
            for rótulo in ("Salvar", "Cadastrar", "Criar"):
                l = page.get_by_role("button", name=rótulo).first
                if l.count() > 0:
                    salvar = l
                    break
            assert salvar is not None, "botão de salvar ausente"
            salvar.click()
            page.wait_for_timeout(4000)
            return page.url

        def primeiro():
            url = preencher_e_salvar()
            assert "/clientes/novo" not in url, f"primeira criação não foi: {url}"
            return f"criou e navegou para {url.split(BASE)[-1][:60]}"

        def duplicado():
            url = preencher_e_salvar()
            corpo = page.locator("body").inner_text()
            baixo = corpo.lower()
            avisos = [p for p in ("já existe", "duplicad", "cnpj", "cpf")
                      if p in baixo]
            ficou_no_form = "/clientes/novo" in url
            assert ficou_no_form, (
                f"segunda criação foi para {url} — o servidor aceitou o CNPJ repetido"
            )
            assert avisos, (
                "ficou no formulário mas SEM mensagem de duplicidade; "
                f"trecho da tela: {corpo[:300]!r}"
            )
            # acha a frase de verdade
            linhas = [l for l in corpo.splitlines()
                      if any(a in l.lower() for a in ("já existe", "duplicad"))]
            return f"bloqueado com aviso: {(linhas or avisos)[0][:90]}"

        tentar("1 cria o primeiro cliente", primeiro)
        tentar("2 segundo com o MESMO CNPJ é bloqueado", duplicado)

        ctx.close()
        nav.close()

    tentar("3 limpeza", lambda: api_limpar())
    print("\n" + "=" * 60)
    for r in resultado:
        print(r)
    falhas = [r for r in resultado if r.startswith("FAIL")]
    print(f"\n{len(resultado) - len(falhas)}/{len(resultado)} PASS")
    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main())
