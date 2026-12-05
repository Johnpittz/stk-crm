#!/usr/bin/env python3
"""
Sessão TEMPORÁRIA para os testes de usabilidade do STK-CRM.

Por que existe: os baterias de usabilidade leem o cookie de um login real
guardado em /root/.hermes/cache/scratch/sessao-stk.json, e esse arquivo é
limpo pelo pruner de 24h — aí todo teste para de rodar. Este script cria um
usuário de teste NOVO (nunca toca no admin real), loga pela tela do app e
grava o cookie. Ao final o usuário é apagado.

Uso:
  python3 tests/usabilidade/gerar_sessao_teste.py          # cria
  python3 tests/usabilidade/gerar_sessao_teste.py --limpar # apaga

NUNCA imprime senha, token ou cookie: só o resultado.
"""
import json
import os
import pathlib
import secrets
import sys
import urllib.request

ENV = pathlib.Path("/app/stk-worker/env")
SAIDA = pathlib.Path("/root/.hermes/cache/scratch/sessao-stk.json")
COOKIE_NOME = "sb-nizreygwaqqojwrorpqo-auth-token"
EMAIL = "usab-temporario@stk-teste.com"


def env() -> tuple[str, str]:
    dados = {}
    for linha in ENV.read_text().splitlines():
        linha = linha.strip()
        if linha and not linha.startswith("#") and "=" in linha:
            k, _, v = linha.partition("=")
            dados[k] = v
    return dados["SUPABASE_URL"].rstrip("/"), dados["SUPABASE_SERVICE_ROLE_KEY"]


def api(url: str, chave: str, metodo: str, caminho: str, corpo: dict | None = None):
    req = urllib.request.Request(
        url + caminho,
        data=json.dumps(corpo).encode() if corpo is not None else None,
        method=metodo,
        headers={
            "apikey": chave,
            "Authorization": f"Bearer {chave}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        corpo_txt = r.read().decode()
        return r.status, (json.loads(corpo_txt) if corpo_txt else None)


def achar_usuario(url: str, chave: str) -> str | None:
    # O endpoint admin NÃO filtra por ?email= (devolve a lista inteira);
    # listamos e procuramos aqui. Sem isso todo login "achava" o primeiro
    # usuário do projeto e tentava entrar com um e-mail inexistente.
    _, dados = api(url, chave, "GET", "/auth/v1/admin/users?page=1&per_page=200")
    for u in (dados or {}).get("users", []):
        if (u.get("email") or "").lower() == EMAIL.lower():
            return u["id"]
    return None


def limpar() -> int:
    url, chave = env()
    uid = achar_usuario(url, chave)
    if not uid:
        print("nenhum usuário temporário para apagar (ok)")
        return 0
    api(url, chave, "DELETE", f"/auth/v1/admin/users/{uid}")
    # profile vai junto (a tabela referencia auth.users)
    try:
        api(
            url,
            chave,
            "DELETE",
            f"/rest/v1/profiles?id=eq.{uid}",
        )
    except Exception:  # noqa: BLE001
        pass
    if SAIDA.exists():
        SAIDA.unlink()
    print("usuário temporário e sessão apagados")
    return 0


def criar() -> int:
    from playwright.sync_api import sync_playwright

    url, chave = env()
    senha = secrets.token_urlsafe(18)

    uid = achar_usuario(url, chave)
    if not uid:
        _, dados = api(
            url,
            chave,
            "POST",
            "/auth/v1/admin/users",
            {
                "email": EMAIL,
                "password": senha,
                "email_confirm": True,
                "user_metadata": {"nome": "Usabilidade Temporário"},
            },
        )
        uid = dados["id"]
    else:
        # Usuário de execução anterior: a `senha` de agora é NOVA e não
        # vale para ele — sem redefinir, o login falha com 400 e todo
        # teste de usabilidade morre em "cookie não apareceu".
        api(
            url,
            chave,
            "PUT",
            f"/auth/v1/admin/users/{uid}",
            {"password": senha, "email_confirm": True},
        )

    # profile com cargo admin (vê vendas, atendimento e relatórios)
    try:
        api(
            url,
            chave,
            "POST",
            "/rest/v1/profiles",
            {
                "id": uid,
                "nome_completo": "Usabilidade Temporário",
                "cargo": "admin",
                "email": EMAIL,
            },
        )
    except Exception:  # noqa: BLE001  (profile já existe na reexecução)
        pass

    base = os.environ.get("STK_BASE_URL", "https://stk-crm-amber-delta.vercel.app").rstrip("/")

    with sync_playwright() as pw:
        nav = pw.chromium.launch(
            headless=True,
            args=["--disable-dev-shm-usage", "--disable-gpu", "--no-sandbox"],
        )
        ctx = nav.new_context(viewport={"width": 1440, "height": 900})
        page = ctx.new_page()
        page.goto(f"{base}/login", wait_until="domcontentloaded")
        page.wait_for_timeout(3000)

        page.get_by_label("E-mail").or_(
            page.locator('input[type="email"]')
        ).first.fill(EMAIL)
        page.locator('input[type="password"]').first.fill(senha)
        page.get_by_role(
            "button", name="Entrar"
        ).or_(page.locator('button[type="submit"]')).first.click()
        page.wait_for_timeout(6000)

        cookies = ctx.cookies()
        alvo = [c for c in cookies if c["name"] == COOKIE_NOME]
        if not alvo:
            nav.close()
            print("LOGIN FALHOU — cookie de sessão não apareceu")
            return 3

        # formato lido pelas baterias: {"cookies": "nome=valor; ..."}
        todos = "; ".join(f"{c['name']}={c['value']}" for c in cookies)
        SAIDA.write_text(json.dumps({"cookies": todos}))
        nav.close()

    print(f"sessão temporária gravada ({len(alvo)} cookie alvo)")
    return 0


if __name__ == "__main__":
    sys.exit(limpar() if "--limpar" in sys.argv else criar())
