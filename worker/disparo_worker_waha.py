#!/usr/bin/env python3
"""
disparo_worker_waha.py — Worker de disparo em massa do STK-CRM via WAHA.

Substitui /root/disparo_worker.py (Evolution API) — docs/plano-migracao-waha.md Fase 7.

Comportamento (espelha o worker original documentado em PROGRESSO.MD, Fase 12):
  - Poll a cada 5s no Supabase por bulk_campaigns com status='running'
  - Envia via WAHA (sendText/sendImage/sendVoice/sendVideo) usando a sessão da campanha (instancia)
  - Fluxo de mensagens (fluxo_mensagens: texto/imagem/áudio/vídeo) com intervalo_passos entre passos
  - delay_inicial antes do primeiro contato; intervalo entre contatos
  - Substituição de {{nome}} (lookup em clientes.telefone) e {{telefone}}
  - Contadores sent/failed atualizados por contato; logs em disparo_logs
  - Retoma de onde parou (offset = sent + failed) se reiniciar no meio
  - Respeita status 'paused' (para e continua depois)

Uso:
  SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... WAHA_API_URL=... WAHA_API_KEY=... \
    python3 disparo_worker_waha.py

Somente stdlib (sem pip) — roda na VPS (supervisor) ou em qualquer container.
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

import agendador as agd
import fila_axs

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
WAHA_URL = os.environ.get("WAHA_API_URL", "").rstrip("/")
WAHA_KEY = os.environ.get("WAHA_API_KEY", "")
POLL_SECONDS = float(os.environ.get("DISPARO_POLL_SECONDS", "5"))
REQUEST_TIMEOUT = float(os.environ.get("DISPARO_TIMEOUT", "30"))
# F0.2 — agendador único (docs/plano-acao-modulos.md)
AGENDADOR_POLL_SECONDS = float(os.environ.get("DISPARO_AGENDADOR_POLL", "60"))
# Vigia as sessões do WAHA de quanto em quanto segundos (queda vira
# alerta no Telegram). Padrão 6h = 4 leituras/dia: João pediu para não
# ficar batendo no WAHA a cada minuto (60s seriam 1440 req/dia).
# Quem quiser mais aperto passa DISPARO_MONITOR_SESSOES=300 no env.
MONITOR_SESSOES_SEG = float(os.environ.get("DISPARO_MONITOR_SESSOES", "21600"))
# O WhatsApp bane a CONTA (TemporaryBan, codigo 101: "muitas mensagens
# para quem nao tem voce na agenda") por volta de 50 mensagens frias —
# e a sessao vai para FAILED. Cortamos ANTES disso: o ban nao resolve
# escaneando QR, so esperando o prazo.
LIMITE_SESSAO = int(os.environ.get("DISPARO_LIMITE_SESSAO", "45"))
# AGENDAMENTO FASE 2 (09/12) — ritmo diário: campanha com `por_dia`
# (migration 111 do CRM) troca o LIMITE_SESSAO vitalício por tetos do
# dia. Teto de segurança DA SESSÃO no dia, somando todas as campanhas
# dela (mesma unidade do LIMITE_SESSAO: contato com todos os passos
# ok). 40 = abaixo do gatilho de ban (~50), como o LIMITE_SESSAO.
LIMITE_SESSAO_DIA = int(os.environ.get("DISPARO_LIMITE_SESSAO_DIA", "40"))
# America/Sao_Paulo não tem horário de verão desde 2019: UTC-3 fixo.
# (zoneinfo dependeria do tzdata do sistema; o offset fixo é exato
# para qualquer data atual e não quebra em imagem slim sem tzdata.)
FUSO_SP = timezone(timedelta(hours=-3))
# Campanha de ritmo que bateu a cota de hoje: o loop principal (poll
# de 5s) nem tenta reprocessar por esta janela — sem isso, cada ciclo
# gastaria claim + status da sessão + contagem de logs até virar o dia.
RITMO_ESPERA_SEG = 120
_RITMO_ESPERA_ATE: dict = {}
# Padrão 1 = dry-run (só imprime). Na Fase 0 os handlers são somente-leitura;
# nas Fases 1/2 cada handler ganha o próprio corte de segurança.
AGENDADOR_DRY_RUN = os.environ.get("AGENDADOR_DRY_RUN", "1").strip().lower() not in ("0", "false", "no")


# ─── HTTP helpers (stdlib) ────────────────────────────────────────────

def _http(method: str, url: str, payload=None, headers=None, timeout=REQUEST_TIMEOUT):
    """Retorna (status, body_json_ou_texto). Não lança em HTTPError."""
    hdrs = {"Content-Type": "application/json"}
    if headers:
        hdrs.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(raw) if raw else None
            except json.JSONDecodeError:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw) if raw else raw
        except json.JSONDecodeError:
            return e.code, raw
    except Exception as e:  # rede/timeout
        return 0, str(e)


def supabase_rest(method: str, table: str, query: str = "", payload=None):
    url = f"{SUPABASE_URL}/rest/v1/{table}{query}"
    return _http(
        method,
        url,
        payload,
        headers={
            "apikey": SUPABASE_KEY,
            "Authorization": f"Bearer {SUPABASE_KEY}",
            "Prefer": "return=representation",
        },
    )


def waha_send(endpoint: str, payload: dict):
    status, body = _http(
        "POST",
        f"{WAHA_URL}/api/{endpoint}",
        payload,
        headers={"X-Api-Key": WAHA_KEY},
    )
    return status, body


def waha_get(path: str, params: dict):
    query = urllib.parse.urlencode(params)
    return _http("GET", f"{WAHA_URL}{path}?{query}", None,
                 headers={"X-Api-Key": WAHA_KEY})


def status_sessao(session: str, consultar=None) -> str | None:
    """Status atual da sessão no WAHA (WORKING / FAILED / SCAN_QR_CODE...).

    None = não conseguiu consultar (rede fora, sessão inexistente) — o
    chamador decide; devolvemos None para NUNCA travar uma campanha
    saudável por causa de um timeout de leitura.
    """
    consulta = consultar or (lambda p, q: waha_get(p, q))
    try:
        status, data = consulta("/api/sessions", {})
    except Exception:
        return None
    if status != 200 or not isinstance(data, list):
        return None
    for s in data:
        if isinstance(s, dict) and s.get("name") == session:
            return s.get("status")
    return None


def listar_sessoes(consultar=None) -> dict:
    """{nome: status} de todas as sessões do WAHA ({} se não conseguiu)."""
    consulta = consultar or (lambda p, q: waha_get(p, q))
    try:
        status, data = consulta("/api/sessions", {})
    except Exception:
        return {}
    if status != 200 or not isinstance(data, list):
        return {}
    return {
        s.get("name"): s.get("status")
        for s in data
        if isinstance(s, dict) and s.get("name")
    }


# Estado do monitor: última sessão vista por nome. Só assim o alerta sai
# na TRANSIÇÃO (caindo) e não a cada ciclo — senão vira spam.
_ultimas_sessoes: dict = {}


def monitorar_sessoes(listar=None, avisar=None, gravar=None) -> list:
    """Compara o status atual com o anterior e avisa só quando CAI.

    - gravar: histórico completo em waha_session_status (é o que permite
      responder "por que caiu tanto" na próxima vez);
    - avisar: Telegram, apenas na transição WORKING -> fora de WORKING;
      volta para WORKING não gera alerta (o importante é a queda).
    """
    status_atual_map = (listar or listar_sessoes)()
    eventos = []
    for nome, st in status_atual_map.items():
        anterior = _ultimas_sessoes.get(nome)
        _ultimas_sessoes[nome] = st
        if gravar:
            try:
                gravar(nome, st)
            except Exception:
                pass
        # primeiro ciclo: ainda não tínhamos referência, não alerta
        if anterior is None or anterior == st:
            continue
        if anterior == "WORKING" and st != "WORKING":
            evento = {"session": nome, "de": anterior, "para": st}
            eventos.append(evento)
            if avisar:
                msg = (
                    f"⚠️ Sessão do WhatsApp {nome} caiu: {anterior} → {st}\n"
                    f"Escaneie o QR Code (WhatsApp → Aparelhos conectados → "
                    f"Conectar aparelho). Disparos ficam bloqueados até isso."
                )
                try:
                    avisar(msg)
                except Exception:
                    pass
    return eventos


def gravar_status_sessao(nome: str, status: str) -> None:
    """Histórico em waha_session_status — é o que permite responder
    'por que caiu tanto' olhando as transições de um período."""
    supabase_rest(
        "POST", "waha_session_status",
        payload={"session": nome, "status": status},
    )


def enviar_telegram(texto: str) -> bool:
    """Envia alerta ao Telegram. Sem token/chat configurados: faz nada
    (o worker continua funcionando, só sem o aviso)."""
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "")
    chat = os.environ.get("TELEGRAM_CHAT_ID", "")
    if not token or not chat:
        return False
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    status, body = _http("POST", url, {"chat_id": chat, "text": texto},
                         headers={"Content-Type": "application/json"})
    ok = 200 <= status < 300
    if not ok:
        print(f"[Worker] Telegram falhou: HTTP {status} {str(body)[:200]}",
              file=sys.stderr)
    return ok


def resolver_contato(chat_id: str, session: str, consultar=None) -> tuple:
    """Checagem oficial ANTES de enviar (doc WAHA '🇧🇷 Brazilian numbers'):
    GET /api/contacts/check-exists devolve numberExists e o chatId certo
    (resolve o 9 extra e o @lid — é ele que a WAHA manda usar antes do envio).

    Devolve (chat_id, existe):
      existe=False -> número SEM WhatsApp: pular o contato
      existe=True  -> usar o chatId que ela devolveu (formato oficial)
      existe=None  -> checagem falhou -> envia do jeito antigo (com variantes)
    Diagnóstico 22/10: os 12 'no LID found' de um disparo eram todos
    numberExists: false — lista com números sem WhatsApp, não bug do robô.
    """
    numero = chat_id[:-len("@c.us")] if chat_id.endswith("@c.us") else chat_id
    consultar = consultar or waha_get
    status, body = consultar("/api/contacts/check-exists",
                             {"phone": numero, "session": session})
    if not isinstance(body, dict) or not (200 <= status < 300):
        return chat_id, None
    if body.get("numberExists") is False:
        return chat_id, False
    return (body.get("chatId") or chat_id), True


# ─── Regras de negócio (testáveis sem rede) ───────────────────────────

def normalizar_digits(v: str) -> str:
    return re.sub(r"\D", "", v or "")


def formatar_chat_id(telefone: str) -> str:
    d = normalizar_digits(telefone)
    if d and not d.startswith("55") and len(d) <= 11:
        d = "55" + d
    return f"{d}@c.us"


def eh_contato(valor) -> bool:
    """true se o valor parece um telefone (>=10 dígitos).

    Bug 03/10: a tela de campanhas prefixava a instância na lista
    ('STK-3'), o robô formatava em '553@c.us' e a WAHA respondia
    timeout — 1 de 6 falhava no teste do João.
    """
    return len(normalizar_digits(str(valor) if valor is not None else "")) >= 10


def limpar_base64(valor: str) -> str:
    """Remove o prefixo data:...;base64, do FileReader.

    Bug 03/10: a tela grava o passo de imagem COM o prefixo e a WAHA exige
    base64 puro — com o prefixo a decodificação sai corrompida (432.548 bytes
    sem mágica JPEG) e o WhatsApp renderiza a imagem como arquivo de 422 KB.
    """
    return re.sub(r"^data:[^;,]+;base64,", "", valor or "")


def eh_erro_lid(body) -> bool:
    """GOWS (WAHA 2026.9.1) devolve 500 com 'no LID found ...
    @s.whatsapp.net from server' quando o WhatsApp não resolve PN -> LID.
    Bug conhecido: WAHA #1714/#2094/#2214. Derrubou 49 de 50 no disparo
    de 05/10."""
    return "no lid found" in str(body).lower()


def variantes_chat_id(chat_id: str) -> list:
    """[chat_id original, variante BR com/sem o 9 extra] (sem duplicar).

    Número brasileiro é o único com a regra do 9 extra na 5ª posição:
    o WhatsApp ora só resolve a grafia COM o 9, ora só a SEM (wuzapi#243).
    55 + DDD + 9XXXXXXXX -> 55 + DDD + 8XXXXXXXX e vice-versa.
    """
    base = (chat_id or "").strip()
    if not base.endswith("@c.us"):
        return [base] if base else []
    numero = base[: -len("@c.us")]
    variantes = [base]
    # BR: 55 + DDD + 8 (sem o 9 extra) = 12 dígitos; com o 9 = 13.
    if numero.startswith("55") and len(numero) in (12, 13):
        ddd, assinante = numero[2:4], numero[4:]
        if len(assinante) == 9 and assinante.startswith("9"):
            alt = "55" + ddd + assinante[1:]
        elif len(assinante) == 8:
            alt = "55" + ddd + "9" + assinante
        else:
            alt = None
        if alt and alt != numero:
            variantes.append(f"{alt}@c.us")
    return variantes


def enviar_passo(endpoint: str, payload: dict, chat_id: str, enviar=None):
    """Envia um passo; se o GOWS falhar com 'no LID found', repete na
    variante BR do número. Retorna (status, body, chat_id_usado).

    Só insiste na variante quando o erro é de LID — outro erro (rede,
    502) não ganha retry aqui.
    """
    enviar = enviar or waha_send
    status, body = enviar(endpoint, payload)
    if 200 <= status < 300 or not eh_erro_lid(body):
        return status, body, chat_id
    for alt in variantes_chat_id(chat_id)[1:]:
        payload_alt = dict(payload)
        payload_alt["chatId"] = alt
        status, body = enviar(endpoint, payload_alt)
        if 200 <= status < 300:
            return status, body, alt
        if not eh_erro_lid(body):
            break
    return status, body, chat_id


def sessao_morta(body) -> bool:
    """O WAHA devolve isto quando a sessao saiu de WORKING DURANTE o envio.

    Caso real (02/12): STK-2, STK-3 e STK-ADM bateram no limite do
    WhatsApp e o worker seguiu tentando todos os restantes (12/42/56
    falhas seguidas) — tentar com a sessao morta so gasta tempo.
    """
    if not isinstance(body, dict):
        return False
    if str(body.get("status", "")).upper() in ("FAILED", "STOPPED"):
        return True
    return "Session status is not as expected" in str(body.get("error", ""))


def substituir_variaveis(texto: str, nome: str, telefone: str) -> str:
    """Substitui {{nome}} e {{telefone}} ({{promocao}} já vem resolvido do frontend)."""
    if not texto:
        return texto
    out = texto.replace("{{nome}}", nome or "").replace("{{telefone}}", telefone or "")
    return out


def offset_retomada(campaign: dict) -> int:
    """Contatos já processados = sent + failed (permite retomar após restart)."""
    return int(campaign.get("sent") or 0) + int(campaign.get("failed") or 0)


def montar_passos(campaign: dict) -> list:
    """
    Lista de passos a enviar por contato.
    - fluxo_mensagens presente: usa a sequência [{type, content|url, mimetype}]
    - legado: imagem_url primeiro (se houver) e depois a mensagem texto
    """
    fluxo = campaign.get("fluxo_mensagens")
    if isinstance(fluxo, list) and fluxo:
        passos = []
        for i, p in enumerate(fluxo):
            tipo = (p or {}).get("type")
            if tipo == "text" and p.get("content"):
                passos.append({"type": "text", "content": p["content"], "index": i})
            elif tipo == "image" and (p.get("url") or p.get("base64")):
                passos.append(
                    {
                        "type": "image",
                        "url": p.get("url"),
                        "base64": p.get("base64"),
                        "mimetype": p.get("mimetype") or "image/jpeg",
                        "filename": p.get("filename") or "imagem.jpg",
                        "index": i,
                    }
                )
            elif tipo in ("audio", "video") and (p.get("url") or p.get("base64")):
                # 12/12 — áudio chega como MENSAGEM DE VOZ (sendVoice) e
                # vídeo como sendVideo; defaults por tipo quando o passo
                # não traz mimetype/filename.
                if tipo == "audio":
                    mime_padrao, arq_padrao = "audio/mpeg", "audio.mp3"
                else:
                    mime_padrao, arq_padrao = "video/mp4", "video.mp4"
                passos.append(
                    {
                        "type": tipo,
                        "url": p.get("url"),
                        "base64": p.get("base64"),
                        "mimetype": p.get("mimetype") or mime_padrao,
                        "filename": p.get("filename") or arq_padrao,
                        "index": i,
                    }
                )
        if passos:
            return passos

    passos = []
    if campaign.get("imagem_url"):
        passos.append(
            {
                "type": "image",
                "url": campaign["imagem_url"],
                "mimetype": campaign.get("imagem_mimetype") or "image/jpeg",
                "filename": "imagem.jpg",
                "index": 0,
            }
        )
    msg = campaign.get("message") or campaign.get("mensagem") or ""
    if msg:
        passos.append({"type": "text", "content": msg, "index": len(passos)})
    return passos


def passo_payload(passo: dict, chat_id: str, session: str, nome: str, telefone: str):
    """Retorna (endpoint, payload) do WAHA para o passo."""
    if passo["type"] == "text":
        return "sendText", {
            "session": session,
            "chatId": chat_id,
            "text": substituir_variaveis(passo["content"], nome, telefone),
        }
    # mídia (image/audio/video): mesmo formato de arquivo do WAHA
    if passo.get("url"):
        file = {"url": passo["url"], "mimetype": passo["mimetype"]}
    else:
        file = {"data": limpar_base64(passo["base64"]), "mimetype": passo["mimetype"]}
    tipo = passo["type"]
    if tipo == "audio":
        # Áudio = mensagem de voz (bolha do WhatsApp), não arquivo solto.
        file["filename"] = passo.get("filename") or "audio.mp3"
        return "sendVoice", {"session": session, "chatId": chat_id, "file": file}
    if tipo == "video":
        file["filename"] = passo.get("filename") or "video.mp4"
        return "sendVideo", {"session": session, "chatId": chat_id, "file": file}
    # image
    file["filename"] = passo.get("filename") or "imagem.jpg"
    return "sendImage", {"session": session, "chatId": chat_id, "file": file}


# ─── Acesso a dados ───────────────────────────────────────────────────

def buscar_campanhas_running() -> list:
    status, data = supabase_rest(
        "GET", "bulk_campaigns", "?status=eq.running&select=*&order=created_at.asc"
    )
    if status != 200 or not isinstance(data, list):
        print(f"[Worker] Erro ao buscar campanhas: HTTP {status} {data}", file=sys.stderr)
        return []
    return data


def reclamar_campanha(campaign_id: str) -> bool:
    """Claim: só processa se ainda estiver 'running' (evita duplo worker)."""
    status, data = supabase_rest(
        "PATCH",
        "bulk_campaigns",
        f"?id=eq.{campaign_id}&status=eq.running&select=id",
        {"updated_at": datetime.now(timezone.utc).isoformat()},
    )
    return status == 200 and isinstance(data, list) and len(data) == 1


# ─── AGENDAMENTO FASE 1 (09/12) — disparos agendados ──────────────────
# A UI grava o disparo com status 'agendada' + `agendado_para` (migration
# 109 do CRM). A cada ciclo do agendador (60s), os vencidos viram
# 'running' e o loop principal os processa como qualquer disparo
# imediato. Sem tocar no LIMITE_SESSAO nem nas rotinas existentes.

def disparo_agendado_vencido(disparo: dict, agora: datetime) -> bool:
    """Puro/testável: True se está 'agendada' e o horário já chegou."""
    if (disparo or {}).get("status") != "agendada":
        return False
    para = agd._parse_quando((disparo or {}).get("agendado_para"))
    return para is not None and para <= agora


def buscar_agendadas() -> list:
    # select=* de propósito: sem a migration 109 a coluna `agendado_para`
    # não existe e um select nomeado quebraria o ciclo; sem a coluna,
    # nenhuma linha está 'agendada' de qualquer forma.
    status, data = supabase_rest(
        "GET", "bulk_campaigns", "?status=eq.agendada&select=*&order=created_at.asc"
    )
    if status != 200 or not isinstance(data, list):
        print(f"[Worker] Erro ao buscar disparos agendados: HTTP {status} {data}", file=sys.stderr)
        return []
    return data


def _promover_disparo(campaign_id: str) -> bool:
    """Claim da promoção: só vira 'running' se AINDA estiver 'agendada'."""
    status, data = supabase_rest(
        "PATCH",
        "bulk_campaigns",
        f"?id=eq.{campaign_id}&status=eq.agendada&select=id",
        {"status": "running", "updated_at": datetime.now(timezone.utc).isoformat()},
    )
    return status == 200 and isinstance(data, list) and len(data) == 1


def promover_agendadas(agora=None, buscar=None, promover=None) -> list:
    """Um ciclo de promoção dos agendados vencidos. Nunca lança exceção.
    Retorna os ids promovidos. I/O injetável para teste (buscar/promover)."""
    agora = agora or datetime.now(timezone.utc)
    buscar = buscar or buscar_agendadas
    promover = promover or _promover_disparo
    promovidos: list = []
    try:
        for disparo in buscar() or []:
            if not disparo_agendado_vencido(disparo, agora):
                continue
            if promover(disparo.get("id")):
                promovidos.append(disparo.get("id"))
                print(f"[Agendador] Disparo agendado '{disparo.get('name')}' "
                      f"({disparo.get('id')}) promovido a running "
                      f"(agendado para {disparo.get('agendado_para')})")
    except Exception as e:  # nunca derrubar o ciclo do agendador
        print(f"[Worker] Erro ao promover disparos agendados: {e}", file=sys.stderr)
    return promovidos


def atualizar_contadores(campaign_id: str, sent: int, failed: int, status=None, error_log=None):
    body = {"sent": sent, "failed": failed}
    if status:
        body["status"] = status
    if error_log is not None:
        body["error_log"] = error_log
    supabase_rest("PATCH", "bulk_campaigns", f"?id=eq.{campaign_id}", body)


def status_atual(campaign_id: str) -> str:
    status, data = supabase_rest("GET", "bulk_campaigns", f"?id=eq.{campaign_id}&select=status")
    if status == 200 and isinstance(data, list) and data:
        return data[0].get("status") or ""
    return ""


def extrair_message_id(body):
    """Id da mensagem na resposta de envio do WAHA (sendText/sendImage).

    O WAHA devolve o objeto da mensagem com `id` no topo (ex.:
    'true_5562999990000@c.us_4CC5...'); algumas respostas aninham o id
    em `message`/`data`. Sem id reconhecível, devolve None.
    """
    if not isinstance(body, dict):
        return None
    candidatos = [body.get("id")]
    for chave in ("message", "data"):
        sub = body.get(chave)
        if isinstance(sub, dict):
            candidatos.append(sub.get("id"))
    for cand in candidatos:
        if isinstance(cand, str) and cand.strip():
            return cand
    return None


def registrar_log(campaign_id, phone, step_index, step_type, ok, detail=None,
                  waha_message_id=None):
    row = {
        "campaign_id": campaign_id,
        "contact_phone": phone,
        "step_index": step_index,
        "step_type": step_type,
        "status": "ok" if ok else "err",
        "detail": detail,
    }
    if waha_message_id:
        # Fase 4 (migration 110): o id liga este log aos eventos
        # message.ack do webhook, que alimentam Entregues/Lidos.
        # Best-effort: pré-migration a coluna não existe, o POST volta
        # erro e regravamos SEM o id — o log do envio nunca se perde
        # por causa do ack.
        status, _resp = supabase_rest(
            "POST", "disparo_logs", "", {**row, "waha_message_id": waha_message_id}
        )
        if status in (200, 201):
            return
    supabase_rest("POST", "disparo_logs", "", row)


_nome_cache: dict = {}


def resolver_nome(telefone: str) -> str:
    """{{nome}}: primeiro o cache, depois clientes.telefone (dígitos)."""
    d = normalizar_digits(telefone)
    if not d:
        return ""
    if d in _nome_cache:
        return _nome_cache[d]
    nome = ""
    try:
        # Tenta correspondência exata e depois 'contém' (telefone formatado)
        for q in (f"?telefone=eq.{urllib.parse.quote(telefone)}&select=nome_razao_social&limit=1",
                  f"?telefone=ilike.*{d[-8:]}*&select=nome_razao_social&limit=1"):
            status, data = supabase_rest("GET", "clientes", q)
            if status == 200 and isinstance(data, list) and data:
                nome = data[0].get("nome_razao_social") or data[0].get("nome") or ""
                if nome:
                    break
    except Exception:
        pass
    _nome_cache[d] = nome
    return nome



# ─── ATENDIMENTO AUTOMÁTICO — FASE 1 (12/12) ─────────────────────────
# Desenho: goals/stk-crm/files/atendimento-automatico-desenho.md
# Decisões do João (12/12): o atendimento nasce SÓ no envio com sucesso
# (todos os passos ok); a conversa é da PESSOA — find-or-create pelo
# telefone normalizado + sessão (as tabelas já guardam um fio por
# telefone+sessão e a ficha junta os fios na leitura); disparo no MESMO
# fio de quem já conversa, com selo da campanha (origem + campaign_id);
# mídia só por REFERÊNCIA; sessões participantes abaixo (SALAO_1 fora —
# é o número do salão e nem webhook tem).

SESSOES_ATENDIMENTO = {"STK-1", "STK-2", "STK-3", "STK-ADM"}


def telefone_atendimento(telefone: str) -> str:
    """Normalização da identidade do atendimento — MESMA regra de
    lib/telefone.ts (telefoneInternacional): até 11 dígitos = nacional
    (DDD+número) → prefixa 55; 12+ = já internacional, mantém.

    (formatar_chat_id usa outra regra — startsWith('55') — e serve ao
    ENVIO; aqui vale a regra do webhook/atendimentos, senão o disparo
    criaria um fio gêmeo para o mesmo número.)
    """
    d = normalizar_digits(telefone)
    if not d:
        return ""
    return "55" + d if len(d) <= 11 else d


def _telefones_casam(a: str, b: str) -> bool:
    """Casamento telefone × telefone da regra do webhook
    (buscarClientePorTelefone, bug da Michele de 12/11): exato, ou
    sufixo com >= 10 dígitos — trecho menor que isso casa com estranhos
    e vincula a conversa ao cliente errado."""
    if not a or not b:
        return False
    if a == b:
        return True
    return len(a) >= 10 and len(b) >= 10 and (a.endswith(b) or b.endswith(a))


def _buscar_cliente_atendimento(telefone_norm: str, rest=None):
    """Cliente cadastrado dono do telefone, para o atendimento já nascer
    vinculado (como o webhook faz). Devolve a linha de `clientes` ou None."""
    rest = rest or supabase_rest
    prefixo = telefone_norm[:6]
    if len(prefixo) < 6:
        return None
    candidatos = []
    for campo in ("telefone", "celular"):
        status, data = rest(
            "GET", "clientes",
            f"?{campo}=ilike.*{prefixo}*"
            "&select=id,vendedor_responsavel_id,nome_razao_social,telefone,celular"
            "&limit=50")
        if status == 200 and isinstance(data, list):
            candidatos.extend(data)
    for c in candidatos:
        for campo in ("telefone", "celular"):
            if _telefones_casam(telefone_norm,
                                 normalizar_digits(str(c.get(campo) or ""))):
                return c
    return None


def _buscar_atendimento_aberto(telefone_norm: str, session: str, rest=None):
    """Find do webhook (buscarAtendimentoAberto): atendimento ABERTO do
    telefone NA SESSÃO do disparo; fallback pelos últimos 8 dígitos
    entre os abertos da mesma sessão."""
    rest = rest or supabase_rest
    sessao_q = urllib.parse.quote(str(session))
    status, data = rest(
        "GET", "atendimentos",
        f"?telefone_cliente=eq.{telefone_norm}&status=eq.aberto"
        f"&instancia=eq.{sessao_q}"
        "&select=id,nome_cliente,cliente_id,vendedor_id,instancia&limit=1")
    if status == 200 and isinstance(data, list) and data:
        return data[0]
    ultimos8 = telefone_norm[-8:]
    if len(ultimos8) < 8:
        return None
    status, data = rest(
        "GET", "atendimentos",
        f"?status=eq.aberto&instancia=eq.{sessao_q}"
        "&select=id,nome_cliente,cliente_id,vendedor_id,instancia,telefone_cliente"
        "&order=ultima_mensagem_data.desc&limit=50")
    if status == 200 and isinstance(data, list):
        for a in data:
            tel_banco = normalizar_digits(str(a.get("telefone_cliente") or ""))
            if tel_banco[-8:] == ultimos8:
                return a
    return None


def _criar_atendimento(telefone_norm: str, session: str, nome: str,
                       cliente, assunto: str, rest=None):
    """Create espelhando o bloco NOVO ATENDIMENTO do webhook (sem a
    automação): nasce pelo telefone; cliente/vendedor entram quando o
    cadastro casa — sem cadastro, vendedor fica nulo e o webhook
    completa na primeira resposta (é o comportamento de hoje)."""
    rest = rest or supabase_rest
    row = {
        "cliente_id": (cliente or {}).get("id"),
        "vendedor_id": (cliente or {}).get("vendedor_responsavel_id"),
        "canal": "whatsapp",
        "telefone_cliente": telefone_norm,
        "nome_cliente": nome or (cliente or {}).get("nome_razao_social") or "",
        "status": "aberto",
        "prioridade": "normal" if cliente else "alta",
        "assunto": (assunto or "")[:100],
        "ultima_mensagem": assunto or "",
        "ultima_mensagem_data": datetime.now(timezone.utc).isoformat(),
        "ultima_mensagem_remetente": "vendedor",
        "nao_lido": False,
        "instancia": session,
    }
    status, data = rest("POST", "atendimentos", "", row)
    if status in (200, 201) and isinstance(data, list) and data:
        return data[0]
    return None


def _carimbar_selo_disparo(linha, campaign_id, rest=None) -> None:
    """FASE 2 (13/12) — carimbo do selo do disparo numa linha que o
    WEBHOOK gravou primeiro.

    A corrida foi provada ao vivo na prova da Fase 1: o webhook também
    grava os envios da sessão, e quando ELE grava antes do worker, a
    linha nasce com origem='webhook' e o dedup do worker só pulava a
    cópia (correto — nada de duplicar), mas o selo da campanha não
    entrava nunca. Aqui o worker ATUALIZA a linha do webhook gravando
    origem='disparo' + campaign_id: o whatsapp_message_id idêntico é a
    prova de que é ESTE envio, não outra mensagem.

    Só mexe em linha com origem='webhook' — 'disparo' já carimbada,
    'manual', 'sistema' e linha sem origem ficam exatamente como estão.
    Best-effort absoluto: qualquer erro vai para stderr e NUNCA levanta
    — o selo é decoração da memória; o disparo não atrasa por ele.
    """
    rest = rest or supabase_rest
    try:
        if not linha or linha.get("origem") != "webhook":
            return
        linha_id = linha.get("id")
        if not linha_id:
            return
        status, _resp = rest(
            "PATCH", "atendimento_mensagens", f"?id=eq.{linha_id}",
            {"origem": "disparo", "campaign_id": campaign_id})
        if status not in (200, 201, 204):
            print(f"[Worker] ATENDIMENTO: carimbo do selo -> {status} "
                  f"(mensagem {linha_id})", file=sys.stderr)
    except Exception as e:
        print(f"[Worker] ATENDIMENTO: erro ao carimbar o selo "
              f"(disparo segue): {e}", file=sys.stderr)


def registrar_atendimento_disparo(campaign: dict, session: str, telefone: str,
                                  nome: str, enviados: list, rest=None) -> bool:
    """FASE 1 — grava os passos ENVIADOS de um contato (todos ok) no
    atendimento daquele telefone, com o selo da campanha.

    `enviados`: [{tipo: 'text'|'image'|'audio'|'video', texto (só text),
    url/filename (só mídia), waha_message_id}] — na ordem do fluxo.

    A costura com o resto do sistema é o whatsapp_message_id: é o MESMO
    id que vai para disparo_logs, então o message.ack do webhook atualiza
    o entregue/lido desta linha da conversa, a resposta do cliente cai
    no mesmo fio (webhook) e o eco do envio é deduplicado por id.

    Devolve True se gravou (ou se já estava tudo gravado), False quando
    pulou/falhou. NUNCA levanta exceção: atendimento é memória — erro
    aqui é logado e o disparo segue, sem atraso.
    """
    rest = rest or supabase_rest
    try:
        # Decisão 5 do João: só as sessões comerciais com webhook.
        if session not in SESSOES_ATENDIMENTO:
            return False
        if not enviados:
            return False
        tel = telefone_atendimento(telefone)
        if len(tel) < 10:
            return False

        atendimento = _buscar_atendimento_aberto(tel, session, rest=rest)
        if atendimento is None:
            cliente = _buscar_cliente_atendimento(tel, rest=rest)
            primeiro_texto = next(
                (e.get("texto") for e in enviados
                 if e.get("tipo") == "text" and e.get("texto")), "")
            assunto = primeiro_texto or f"[{enviados[0].get('tipo')}]"
            atendimento = _criar_atendimento(tel, session, nome, cliente,
                                             assunto, rest=rest)
            if atendimento is None:
                print(f"[Worker] ATENDIMENTO: não consegui criar o "
                      f"atendimento de {tel} (campanha {campaign.get('id')})",
                      file=sys.stderr)
                return False
        atendimento_id = atendimento["id"]

        # Dedup (a mesma trava do webhook, do outro lado): retomada da
        # campanha ou eco já gravado não duplicam a conversa.
        ids = [e.get("waha_message_id") for e in enviados
               if e.get("waha_message_id")]
        ja_gravados = set()
        linhas_por_mid = {}
        if ids:
            # FASE 2 (13/12): a consulta traz id+origem junto — quando o
            # webhook gravou o envio PRIMEIRO, a linha dele recebe o
            # CARIMBO do selo em vez de só ser pulada (ver
            # _carimbar_selo_disparo). Pré-migration 113 a coluna origem
            # não existe e esta consulta falha: cai na versão simples
            # (só os ids), sem carimbo — degrada sem erro, como o resto
            # da Fase 1 fazia.
            status, data = rest(
                "GET", "atendimento_mensagens",
                f"?atendimento_id=eq.{atendimento_id}"
                "&whatsapp_message_id=not.is.null"
                "&select=id,whatsapp_message_id,origem&limit=500")
            if status == 200 and isinstance(data, list):
                for d in data:
                    mid_gravado = d.get("whatsapp_message_id")
                    if mid_gravado:
                        ja_gravados.add(mid_gravado)
                        linhas_por_mid[mid_gravado] = d
            else:
                status, data = rest(
                    "GET", "atendimento_mensagens",
                    f"?atendimento_id=eq.{atendimento_id}"
                    "&whatsapp_message_id=not.is.null"
                    "&select=whatsapp_message_id&limit=500")
                if status == 200 and isinstance(data, list):
                    ja_gravados = {d.get("whatsapp_message_id") for d in data}

        rows = []
        for e in enviados:
            mid = e.get("waha_message_id")
            if mid and mid in ja_gravados:
                # Já está na conversa: NUNCA duplica. Se quem gravou foi
                # o webhook, a linha está sem o selo — carimba agora.
                _carimbar_selo_disparo(linhas_por_mid.get(mid),
                                       campaign.get("id"), rest=rest)
                continue
            if e.get("tipo") == "text":
                conteudo = e.get("texto") or ""
                media_url = media_type = file_name = None
            else:
                # Convenção do webhook (montarConteudo): mídia sem
                # legenda vira o placeholder [image]/[audio]/[video].
                conteudo = f"[{e.get('tipo')}]"
                # Decisão 4 do João: mídia por REFERÊNCIA — a URL que o
                # disparo já usa no Storage. NUNCA o arquivo/base64.
                media_url = e.get("url")
                media_type = e.get("tipo")
                file_name = e.get("filename")
            rows.append({
                "atendimento_id": atendimento_id,
                "remetente": "vendedor",
                "conteudo": conteudo,
                "enviada_por": None,
                "media_url": media_url,
                "media_type": media_type,
                "media_key": None,  # WAHA entrega mídia pronta (webhook idem)
                "file_name": file_name,
                "whatsapp_message_id": mid,
                # Selo da campanha (migration 113): origem + campaign_id
                # preservam a informação de origem/sessão — uma futura
                # separação de fios por assunto lê daqui, sem reconstruir.
                "origem": "disparo",
                "campaign_id": campaign.get("id"),
            })
        if not rows:
            return True

        status, _resp = rest("POST", "atendimento_mensagens", "", rows)
        if status in (200, 201):
            return True
        # Pré-migration 113 (origem/campaign_id ainda não existem no
        # banco): regrava SEM as colunas novas — mesmo espírito
        # best-effort do waha_message_id em registrar_log. A conversa
        # nasce mesmo assim; só o selo espera a migration.
        rows_legado = [
            {k: v for k, v in r.items() if k not in ("origem", "campaign_id")}
            for r in rows
        ]
        status, _resp = rest("POST", "atendimento_mensagens", "", rows_legado)
        if status in (200, 201):
            print("[Worker] ATENDIMENTO: mensagens gravadas sem "
                  "origem/campaign_id (migration 113 pendente)",
                  file=sys.stderr)
            return True
        print(f"[Worker] ATENDIMENTO: POST atendimento_mensagens -> "
              f"{status} (campanha {campaign.get('id')})", file=sys.stderr)
        return False
    except Exception as e:  # best-effort absoluto: nunca derruba o disparo
        print(f"[Worker] ATENDIMENTO: erro ao gravar (disparo segue): {e}",
              file=sys.stderr)
        return False


# ─── AGENDAMENTO FASE 2 (09/12) — ritmo diário ───────────────────────
# A UI grava `por_dia` (migration 111) quando o João escolhe "Enviar
# aos poucos" no Novo Disparo. Campanha COM por_dia troca o
# LIMITE_SESSAO vitalício por dois tetos do dia (dia civil de
# America/Sao_Paulo):
#   (a) orçamento da campanha no dia = por_dia;
#   (b) teto da sessão no dia = LIMITE_SESSAO_DIA, somando TODAS as
#       campanhas da mesma sessão.
# A contagem sai de disparo_logs (mesma unidade do LIMITE_SESSAO:
# contato com todos os passos ok). Ao bater qualquer teto o worker
# para SEM mudar o status — a campanha continua 'running' e o loop
# principal retoma no dia seguinte, do offset (sent+failed) de sempre.
# Campanha 'agendada' com por_dia é promovida pela Fase 1 e cai aqui.

def janela_dia_sp(agora=None):
    """(inicio, fim) em UTC do dia civil de America/Sao_Paulo que
    contém `agora`, como strings ISO com 'Z' (o '+' do +00:00 vira
    espaço na query string e o PostgREST responde 400 — mesmo
    cuidado de _janela)."""
    agora = agora or datetime.now(timezone.utc)
    dia = agora.astimezone(FUSO_SP).date()
    inicio = datetime(dia.year, dia.month, dia.day,
                      tzinfo=FUSO_SP).astimezone(timezone.utc)
    fim = inicio + timedelta(days=1)
    fmt = "%Y-%m-%dT%H:%M:%S.%fZ"
    return inicio.strftime(fmt), fim.strftime(fmt)


def contar_contatos_enviados(logs, campanha_id=None):
    """Puro/testável: quantos contatos foram ENVIADOS (todos os passos
    ok) nas linhas de disparo_logs de um dia.

    Agrupa por (campanha, telefone) só com passos de envio (o passo
    'check', de existência do número, não é envio): contato enviado =
    pelo menos um passo ok e NENHUM passo com erro — um passo que
    falhou no meio quebra a sequência (o worker dá break), então esse
    contato contou como `failed`, não como `sent`. Telefone repetido
    na mesma campanha conta uma vez só: nos logs não há como
    distinguir as duas passagens (o progresso/offset segue vindo do
    contador `sent` da campanha; isto aqui é só a cota do dia)."""
    grupos: dict = {}
    for log in logs or []:
        if not isinstance(log, dict):
            continue
        if log.get("step_type") in (None, "check"):
            continue
        cid = log.get("campaign_id")
        if campanha_id is not None and cid != campanha_id:
            continue
        chave = (cid, log.get("contact_phone"))
        ok, err = grupos.get(chave, (False, False))
        if log.get("status") == "ok":
            ok = True
        else:
            err = True
        grupos[chave] = (ok, err)
    return sum(1 for ok, err in grupos.values() if ok and not err)


def buscar_logs_envio_do_dia(agora=None, rest=None):
    """Linhas de envio de disparo_logs do dia (SP), paginado de 1000
    em 1000 (teto de resposta do PostgREST). Em falha de leitura
    devolve None — quem chama trata None como 'não sei a cota; não
    envia neste ciclo'."""
    rest = rest or supabase_rest
    inicio, fim = janela_dia_sp(agora)
    logs: list = []
    offset = 0
    while True:
        query = ("?select=campaign_id,contact_phone,step_type,status"
                 f"&created_at=gte.{inicio}&created_at=lt.{fim}"
                 "&step_type=neq.check&order=created_at.asc"
                 f"&limit=1000&offset={offset}")
        status, data = rest("GET", "disparo_logs", query)
        if status != 200 or not isinstance(data, list):
            print(f"[Worker] Erro ao contar envios do dia: "
                  f"HTTP {status} {data}", file=sys.stderr)
            return None
        logs.extend(data)
        if len(data) < 1000:
            return logs
        offset += 1000


def ids_campanhas_da_sessao(session, rest=None):
    """Ids das campanhas que usam a sessão — o teto diário da sessão
    soma as campanhas irmãs, não só a que está processando."""
    rest = rest or supabase_rest
    status, data = rest(
        "GET", "bulk_campaigns",
        f"?instancia=eq.{urllib.parse.quote(str(session))}&select=id")
    if status != 200 or not isinstance(data, list):
        return []
    return [c.get("id") for c in data if c.get("id")]


def orcamento_ritmo(campaign, session, agora=None, rest=None,
                    buscar_logs=None, teto_sessao_dia=None):
    """Quanto a campanha de ritmo ainda pode enviar HOJE.

    Devolve {por_dia, enviados_campanha, enviados_sessao,
    restante_campanha, restante_sessao, restante} — `restante` é o
    menor dos dois. Teto da sessão <= 0 desliga aquele teto. Se a
    contagem falhar, devolve None (o worker aguarda o próximo ciclo
    em vez de enviar sem saber a cota)."""
    por_dia = int(campaign.get("por_dia") or 0)
    teto = LIMITE_SESSAO_DIA if teto_sessao_dia is None else teto_sessao_dia
    buscar_logs = buscar_logs or buscar_logs_envio_do_dia
    logs = buscar_logs(agora=agora, rest=rest)
    if logs is None:
        return None
    enviados_campanha = contar_contatos_enviados(logs, campaign.get("id"))
    ids = set(ids_campanhas_da_sessao(session, rest=rest))
    ids.add(campaign.get("id"))
    enviados_sessao = contar_contatos_enviados(
        [l for l in logs if l.get("campaign_id") in ids])
    restante_campanha = max(por_dia - enviados_campanha, 0)
    restante_sessao = (max(teto - enviados_sessao, 0)
                       if teto and teto > 0 else restante_campanha)
    return {
        "por_dia": por_dia,
        "enviados_campanha": enviados_campanha,
        "enviados_sessao": enviados_sessao,
        "restante_campanha": restante_campanha,
        "restante_sessao": restante_sessao,
        "restante": min(restante_campanha, restante_sessao),
    }


def _ritmo_aguardar(cid, segundos=RITMO_ESPERA_SEG):
    _RITMO_ESPERA_ATE[cid] = time.time() + segundos


def _ritmo_em_espera(cid) -> bool:
    return time.time() < _RITMO_ESPERA_ATE.get(cid, 0)


# ─── AGENDAMENTO FASE 3 (10/12) — janela de horário de envio ─────────
# A UI grava `janela_inicio`/`janela_fim` (migration 112, colunas time)
# quando o João ativa "Só dentro de um horário" no Novo Disparo. Fora
# da janela o worker aguarda SEM enviar e SEM mudar o status — a
# campanha segue 'running' e o loop retoma quando a janela abre, com a
# mesma espera curta do ritmo (Fase 2). Janela que viraria a
# meia-noite (fim <= início) NÃO é suportada nesta versão: a UI valida
# na criação, e aqui uma janela inválida é tratada como "sem janela"
# (nunca trava a campanha). Campanha sem janela: comportamento
# idêntico ao de hoje. Janela + ritmo combinam: a cota do dia só anda
# dentro da janela.

def _minutos_da_hora(valor):
    """'HH:MM' ou 'HH:MM:SS' (o Postgres devolve a coluna time com
    segundos) -> minutos desde 00:00. Inválido -> None."""
    if not valor:
        return None
    partes = str(valor).strip().split(":")
    try:
        h = int(partes[0])
        m = int(partes[1]) if len(partes) > 1 else 0
    except (ValueError, IndexError):
        return None
    if not (0 <= h <= 23 and 0 <= m <= 59):
        return None
    return h * 60 + m


def janela_envio(campaign):
    """(inicio_min, fim_min) da janela da campanha, ou None quando
    não há janela válida (colunas ausentes, valores ruins ou fim <=
    início — virada de meia-noite fora do escopo desta versão)."""
    ini = _minutos_da_hora(campaign.get("janela_inicio"))
    fim = _minutos_da_hora(campaign.get("janela_fim"))
    if ini is None or fim is None or fim <= ini:
        return None
    return ini, fim


def dentro_da_janela_envio(campaign, agora=None):
    """True quando pode enviar agora: sem janela (sempre True) ou o
    horário atual de America/Sao_Paulo dentro de [início, fim)."""
    j = janela_envio(campaign)
    if j is None:
        return True
    agora = agora or datetime.now(timezone.utc)
    local = agora.astimezone(FUSO_SP)
    minutos = local.hour * 60 + local.minute
    return j[0] <= minutos < j[1]


# ─── Processamento ────────────────────────────────────────────────────

def processar_campanha(campaign: dict) -> None:
    cid = campaign["id"]
    # AGENDAMENTO FASE 2 — campanha de ritmo que já bateu a cota de
    # hoje fica em espera curta: nem reclama, nem consulta nada.
    # AGENDAMENTO FASE 3 — a mesma espera vale para a campanha com
    # janela de horário aguardando a janela abrir.
    if (campaign.get("por_dia") or janela_envio(campaign)) and _ritmo_em_espera(cid):
        return
    if not reclamar_campanha(cid):
        print(f"[Worker] Campanha {cid} não reclamada (outro worker?) — pulando")
        return

    numbers = campaign.get("numbers") or []
    session = campaign.get("instancia") or os.environ.get("WAHA_SESSION", "STK-1")
    intervalo = max(int(campaign.get("intervalo") or 5), 1)
    intervalo_passos = max(int(campaign.get("intervalo_passos") or 2), 1)
    delay_inicial = max(int(campaign.get("delay_inicial") or 0), 0)

    passos = montar_passos(campaign)
    if not passos:
        atualizar_contadores(cid, campaign.get("sent", 0), campaign.get("failed", 0),
                             status="failed", error_log="Campanha sem mensagem/imagem")
        return

    start = offset_retomada(campaign)
    sent = int(campaign.get("sent") or 0)
    failed = int(campaign.get("failed") or 0)

    # ── Checagem ANTES de disparar ────────────────────────────────────
    # Sessão morta não recebe nada, e tentar assim só gasta horas:
    # em 01/12 a campanha "GD 30% grupo B" levou ~4 h para falhar102
    # números (2,3 min cada) porque a STK-ADM estava FAILED. Aqui a
    # pergunta é uma; se a leitura falhar (rede), segue do mesmo jeito.
    st_sessao = status_sessao(session)
    if st_sessao is not None and st_sessao != "WORKING":
        motivo = (
            f"Sessão {session} está '{st_sessao}' — escaneie o QR Code no "
            f"WhatsApp (disparo interrompido antes de enviar qualquer mensagem)"
        )
        print(f"[Worker] BLOQUEADO: {motivo}", file=sys.stderr)
        atualizar_contadores(cid, sent, failed,
                             status="failed", error_log=motivo)
        return

    # AGENDAMENTO FASE 3 — janela de horário: fora dela, aguarda sem
    # enviar e sem mudar o status (segue 'running'; o loop retoma
    # quando a janela abrir). Sem janela, `dentro_da_janela_envio`
    # devolve True e nada muda. A conferência vem antes do orçamento
    # do ritmo: fora da janela nem vale gastar a contagem do dia.
    if not dentro_da_janela_envio(campaign):
        _ritmo_aguardar(cid)
        print(f"[Worker] JANELA: campanha '{campaign.get('name')}' fora "
              f"da janela de envio ({campaign.get('janela_inicio')} as "
              f"{campaign.get('janela_fim')}) — aguardando abrir",
              file=sys.stderr)
        return

    # AGENDAMENTO FASE 2 — campanha COM por_dia troca o limite
    # vitalício pelos tetos do dia: bateu a cota, para SEM mudar o
    # status (segue 'running'; amanhã o loop retoma do mesmo offset).
    ritmo = None
    if campaign.get("por_dia"):
        ritmo = orcamento_ritmo(campaign, session)
        if ritmo is None or ritmo["restante"] <= 0:
            _ritmo_aguardar(cid)
            if ritmo is None:
                print(f"[Worker] RITMO: campanha {cid} — contagem do dia "
                      f"indisponível; aguardando o próximo ciclo",
                      file=sys.stderr)
            else:
                print(f"[Worker] RITMO: campanha '{campaign.get('name')}' "
                      f"já enviou {ritmo['enviados_campanha']}/"
                      f"{ritmo['por_dia']} hoje (sessão {session}: "
                      f"{ritmo['enviados_sessao']} no dia) — retoma amanhã",
                      file=sys.stderr)
            return
    # Já passou do limite em lote anterior? Não avança mais (o ban do
    # WhatsApp não resolve escaneando QR, só esperando o prazo).
    elif LIMITE_SESSAO > 0 and sent >= LIMITE_SESSAO:
        motivo = (f"Limite de {LIMITE_SESSAO} mensagens por sessão já atingido "
                  f"({sent} enviadas) — faça um novo lote mais tarde.")
        print(f"[Worker] LIMITE: {motivo}", file=sys.stderr)
        atualizar_contadores(cid, sent, failed,
                             status="paused", error_log=motivo)
        return

    print(f"[Worker] Campanha '{campaign.get('name')}' sessão={session} "
          f"contatos={len(numbers)} offset={start} passos={len(passos)}")

    if start == 0 and delay_inicial > 0:
        print(f"[Worker] delay_inicial: {delay_inicial}s")
        time.sleep(delay_inicial)

    for idx in range(start, len(numbers)):
        # Retomada/pausa: se a campanha saiu de 'running', para (UI pode retomar)
        st = status_atual(cid)
        if st != "running":
            print(f"[Worker] Campanha {cid} status='{st}' — parando")
            return

        # AGENDAMENTO FASE 2 — cota do dia conferida ANTES de cada
        # contato (os contadores locais descem a cada envio ok):
        # bateu, para sem tocar no status; amanhã continua daqui. A
        # conferência fica antes do contato — nunca depois — para o
        # último contato da lista ainda fechar a campanha 'completed'.
        if ritmo is not None and ritmo["restante"] <= 0:
            _ritmo_aguardar(cid)
            print(f"[Worker] RITMO: cota do dia atingida na campanha "
                  f"'{campaign.get('name')}' — retoma amanhã",
                  file=sys.stderr)
            return

        # AGENDAMENTO FASE 3 — a janela pode FECHAR no meio do envio
        # (ritmo + janela: a cota do dia só anda dentro da janela):
        # fechou, para sem tocar no status e retoma quando abrir, do
        # mesmo offset. Sem janela, a conferência é sempre True.
        if not dentro_da_janela_envio(campaign):
            _ritmo_aguardar(cid)
            print(f"[Worker] JANELA: a janela de envio fechou no meio "
                  f"da campanha '{campaign.get('name')}' — retoma "
                  f"quando abrir", file=sys.stderr)
            return

        contato = numbers[idx]
        if isinstance(contato, dict):
            telefone = contato.get("telefone") or contato.get("phone") or ""
            nome = contato.get("nome") or resolver_nome(telefone)
        else:
            telefone = str(contato)
            nome = resolver_nome(telefone)

        # Lista pode conter lixo (ex.: a própria instância 'STK-3'):
        # não é contato — não envia, conta como falha (retomada = sent+failed).
        if not eh_contato(telefone):
            failed += 1
            atualizar_contadores(cid, sent, failed)
            print(f"[Worker] {idx + 1}/{len(numbers)} entrada inválida "
                  f"'{telefone}' — não é telefone, pulando", file=sys.stderr)
            continue

        chat_id = formatar_chat_id(telefone)
        # Oficial: pergunta ao WhatsApp ANTES de enviar — evita o 'no LID
        # found' de números sem WhatsApp e pega o chatId resolvido (@lid).
        chat_resolvido, existe = resolver_contato(chat_id, session)
        if existe is False:
            failed += 1
            registrar_log(cid, telefone, 0, "check", False,
                          "Sem WhatsApp: o número não existe na plataforma (não enviado)")
            atualizar_contadores(cid, sent, failed)
            print(f"[Worker] {idx + 1}/{len(numbers)} {telefone} sem WhatsApp — pulando",
                  file=sys.stderr)
            continue
        chat_id = chat_resolvido
        ok_all = True
        sessao_caiu = False
        enviados = []  # ATENDIMENTO FASE 1: passos ok deste contato
        for passo in passos:
            endpoint, payload = passo_payload(passo, chat_id, session, nome, telefone)
            chat_anterior = chat_id
            # LID do GOWS: ao falhar, tenta a variante BR (9 extra) e passa
            # a usá-la nos próximos passos do mesmo contato.
            status, body, chat_id = enviar_passo(endpoint, payload, chat_id)
            ok = 200 <= status < 300
            if ok and chat_id != chat_anterior:
                print(f"[Worker] LID: {chat_anterior} sem resolucao -> "
                      f"enviado via {chat_id}", file=sys.stderr)
            detail = None
            if not ok:
                ok_all = False
                detail = str(body)[:500]
            mid = extrair_message_id(body) if ok else None
            registrar_log(cid, telefone, passo.get("index", 0), passo["type"], ok, detail,
                          waha_message_id=mid)
            if ok:
                # Guarda o passo como ele SAIU (texto já com as variáveis
                # substituídas; mídia pela URL de referência) para a
                # conversa do atendimento, se o contato fechar todo ok.
                registro = {"tipo": passo["type"], "waha_message_id": mid}
                if passo["type"] == "text":
                    registro["texto"] = payload.get("text") or ""
                else:
                    registro["url"] = passo.get("url")
                    registro["filename"] = passo.get("filename")
                enviados.append(registro)
            if not ok:
                print(f"[Worker] ERRO {endpoint} {chat_id}: {body}", file=sys.stderr)
                sessao_caiu = sessao_morta(body)
                break
            if passo is not passos[-1]:
                time.sleep(intervalo_passos)

        if ok_all:
            sent += 1
            if ritmo is not None:
                ritmo["restante_campanha"] -= 1
                ritmo["restante_sessao"] -= 1
                ritmo["restante"] = min(ritmo["restante_campanha"],
                                        ritmo["restante_sessao"])
        else:
            failed += 1
        atualizar_contadores(cid, sent, failed)

        # ATENDIMENTO AUTOMÁTICO — FASE 1 (12/12): contato todo ok vira
        # conversa no atendimento do telefone (find-or-create + passos
        # com selo da campanha). Best-effort absoluto: a função nunca
        # levanta e este try é a segunda trava — falha ao gravar NÃO
        # derruba nem atrasa o disparo, só fica registrada no log.
        if ok_all:
            try:
                registrar_atendimento_disparo(campaign, session, telefone,
                                              nome, enviados)
            except Exception as e:
                print(f"[Worker] ATENDIMENTO: erro inesperado (disparo "
                      f"segue): {e}", file=sys.stderr)

        print(f"[Worker] {idx + 1}/{len(numbers)} {telefone} -> {'ok' if ok_all else 'falhou'}")

        # ── Sessão caiu no meio: para TUDO e avisa na hora ─────────────
        # (02/12:3 sessões caíram assim e o worker seguiu tentando o resto)
        if sessao_caiu:
            motivo = (f"Sessão {session} caiu DURANTE o envio — parada em "
                      f"{sent} enviadas. Escaneie o QR e retome a campanha.")
            atualizar_contadores(cid, sent, failed,
                                 status="paused", error_log=motivo)
            print(f"[Worker] BLOQUEADO: {motivo}", file=sys.stderr)
            try:
                enviar_telegram(
                    f"🛑 {campaign.get('name')}: sessão {session} caiu durante o envio "
                    f"({sent} enviadas). Campanha pausada — escaneie o QR Code."
                )
            except Exception:
                pass
            return

        # ── Limite da sessão: corta ANTES do gatilho do ban ────────────
        # (só sem ritmo: campanha com por_dia usa os tetos do dia)
        if ritmo is None and LIMITE_SESSAO > 0 and sent >= LIMITE_SESSAO:
            motivo = (f"Limite de {LIMITE_SESSAO} mensagens por sessão atingido "
                      f"(o WhatsApp bane por volta de 50 para números frios). "
                      f"Campanha pausada — faça um novo lote mais tarde.")
            atualizar_contadores(cid, sent, failed,
                                 status="paused", error_log=motivo)
            print(f"[Worker] LIMITE: {motivo}", file=sys.stderr)
            return

        if idx < len(numbers) - 1:
            time.sleep(intervalo)

    final_status = "completed" if sent > 0 else "failed"
    if final_status == "failed":
        # 12/12 (correção do Painel de Envios): TODA transição para
        # 'failed' precisa nascer explicada. Esta fechava sem error_log —
        # e quando o loop não processava ninguém (0 enviados, 0 falhas),
        # o painel mostrava um "falhou 0/0" fantasma, sem motivo em
        # lugar nenhum. O motivo distingue os dois casos.
        if failed > 0:
            motivo_final = (f"Nenhuma mensagem enviada: {failed} contato(s) "
                            f"processado(s) falharam — ver os registros de envio")
        else:
            motivo_final = ("Campanha encerrada sem processar nenhum contato "
                            "(0 enviados e 0 falhas registrados)")
        atualizar_contadores(cid, sent, failed, status=final_status,
                             error_log=motivo_final)
    else:
        atualizar_contadores(cid, sent, failed, status=final_status)
    print(f"[Worker] Campanha {cid} finalizada: {final_status} (sent={sent}, failed={failed})")


# ─── F1 — agendador único (C1 conta; C2 já sabe ALERTAR, com corte próprio) ───
# C1 (conversas sem resposta) só CONTA: o filtro fica na UI do atendimento.
# C2 (kanban parado) insere notificação, mas só com config.dry_run = false —
# o corte de segurança de cada rotina é a própria config, não o dry-run global.

_ULTIMO_LOG_ROTINA: dict = {}
_AVISO_TABELA_AUSENTE = {"visto": False}

# Última coluna do funil = oportunidade concluída (nunca alerta).
ETAPA_FINAL_KANBAN = "comissao_paga"
# O alerta vai para o DONO da oportunidade + estes cargos (mesmos gestores da UI).
CARGOS_GESTOR_KANBAN = ("admin", "diretor", "gerente_comercial")


def _contar(table: str, query: str):
    status, data = supabase_rest("GET", table, query)
    if status != 200 or not isinstance(data, list):
        print(f"[Agendador] falha ao contar {table}: HTTP {status} {data}", file=sys.stderr)
        return None
    return len(data)


def _janela(agora, horas):
    """Corte ISO em UTC. Sai com 'Z' e nunca com '+00:00': '+' na query string
    vira espaço no urllib e o PostgREST responde 400 (bug visto em 26/09)."""
    try:
        h = float(horas)
    except (TypeError, ValueError):
        h = 24.0
    if h <= 0:
        h = 24.0
    corte = (agora - timedelta(hours=h)).astimezone(timezone.utc)
    return h, corte.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def handler_conversas_sem_resposta(rotina, agora, ctx):
    """C1 — conversas em que o CLIENTE foi o último a falar há mais de X horas."""
    cfg = rotina.get("config") or {}
    h, corte = _janela(agora, cfg.get("janela_horas", 24))
    n = _contar(
        "atendimentos",
        "?select=id&status=in.(aberto,em_andamento)"
        f"&ultima_mensagem_remetente=eq.cliente&ultima_mensagem_data=lte.{corte}",
    )
    if n is None:
        return {"resumo": "falha ao contar atendimentos", "acoes": []}
    return {
        "resumo": f"{n} conversa(s) >{h:.0f}h sem resposta nossa",
        "acoes": [],
        "contagem": n,
    }


def handler_oportunidades_paradas(rotina, agora, ctx):
    """C2 — oportunidades sem mudança de etapa há mais de X horas (Fase 1).

    Corte de segurança (docs/HANDOFF.md): por padrão só MOSTRA o plano
    (config.dry_run = true). Para o alerta sair de verdade:

        UPDATE worker_rotinas
           SET config = config || '{"dry_run": false}'
         WHERE nome = 'preparacao_alerta_kanban';

    Anti-spam: a mesma oportunidade só gera outro alerta depois que MUDAR
    (updated_at maior que a data do último alerta emitido para ela).
    Regra espelhada em lib/oportunidades/parada.ts — mudou lá, muda aqui.
    """
    rest = ctx.get("rest") or supabase_rest
    cfg = rotina.get("config") if isinstance(rotina.get("config"), dict) else {}

    dry_run = agd._ativo(cfg.get("dry_run", True))        # padrão: ligado
    padrao = _horas_alerta(cfg.get("parada_horas"))
    por_etapa_cfg = cfg.get("por_etapa")
    por_etapa = {k: _horas_alerta(v, padrao)
                 for k, v in (por_etapa_cfg.items() if isinstance(por_etapa_cfg, dict) else [])}
    max_alertas = _inteiro_alerta(cfg.get("max_alertas"), 20)

    # Menor janela entre todas as etapas = superconjunto dos candidatas;
    # o recorte por etapa é feito depois, em Python.
    menor_janela = min([padrao] + list(por_etapa.values()))
    _, corte = _janela(agora, menor_janela)
    status, paradas = rest(
        "GET", "oportunidades",
        f"?select=id,titulo,cliente_nome,etapa,updated_at,vendedor_id"
        f"&etapa=neq.{ETAPA_FINAL_KANBAN}&updated_at=lte.{corte}"
        f"&order=updated_at.asc&limit=200",
    )
    if status != 200 or not isinstance(paradas, list):
        return {"resumo": f"falha ao buscar oportunidades paradas (HTTP {status})",
                "acoes": [], "contagem": 0, "alertas": 0, "cortadas": 0}

    # Recorte por etapa (limite configurável individualmente)
    candidatas = []
    for o in paradas:
        if not isinstance(o, dict):
            continue
        etapa = o.get("etapa") or ""
        if etapa == ETAPA_FINAL_KANBAN:
            continue
        atualizado = agd._parse_quando(o.get("updated_at"))
        if atualizado is None:
            continue
        horas = por_etapa.get(etapa, padrao)
        if (agora - atualizado) >= timedelta(hours=horas):
            candidatas.append((atualizado, horas, o))
    candidatas.sort(key=lambda t: t[0])          # mais antigas primeiro

    # Anti-spam: último alerta por oportunidade
    avisadas = _ultimos_alertas_kanban(rest)
    novas = [(d, h, o) for d, h, o in candidatas
             if avisadas.get(o.get("id")) is None or avisadas[o.get("id")] < d]

    total_novas = len(novas)
    lote = novas[:max_alertas]            # o que entra no lote = o que foi alertado
    cortadas = total_novas - len(lote)
    alertas = len(lote)

    base = f"{len(candidatas)} parada(s) >{padrao:.0f}h | {total_novas} alerta(s) novo(s)"
    acoes = [f"{o.get('cliente_nome') or o.get('titulo') or o.get('id')}"
             f" — {o.get('etapa')} ({h:.0f}h)" for _, h, o in lote]

    if dry_run:
        return {"resumo": f"{base} | dry_run: nada enviado",
                "acoes": acoes, "contagem": len(candidatas),
                "alertas": alertas, "cortadas": cortadas}

    if not lote:
        return {"resumo": f"{base} | nada a enviar", "acoes": acoes,
                "contagem": len(candidatas), "alertas": 0,
                "cortadas": cortadas}

    # Destinatário: o DONO da oportunidade + gestores. Avisar a equipe toda
    # transformaria o sino em ruído — cada vendedor cuida do próprio funil.
    status, perfis = rest("GET", "profiles", "?select=id,cargo")
    if status != 200 or not isinstance(perfis, list):
        return {"resumo": f"{base} | sem destinatário (falha ao ler profiles)",
                "acoes": acoes, "contagem": len(candidatas),
                "alertas": 0, "cortadas": cortadas}
    ids_validos = {p.get("id") for p in perfis
                   if isinstance(p, dict) and p.get("id")}
    gestores = {p.get("id") for p in perfis
                if isinstance(p, dict) and p.get("cargo") in CARGOS_GESTOR_KANBAN}

    linhas = []
    for _, h, o in lote:
        dests = set(gestores)
        if o.get("vendedor_id") in ids_validos:
            dests.add(o["vendedor_id"])
        for user_id in sorted(dests):
            linhas.append(
                {"user_id": user_id,
                 "tipo": "kanban_parado",
                 "titulo": f"{len(lote)} oportunidade(s) parada(s) no funil",
                 "mensagem": _mensagem_alerta_kanban(lote),
                 "lida": False,
                 "dados": {"oportunidade_id": o.get("id"),
                           "etapa": o.get("etapa"),
                           "cliente": o.get("cliente_nome") or o.get("titulo"),
                           "horas_parado": round(h, 1)}})

    if not linhas:
        return {"resumo": f"{base} | sem destinatário (dono ausente e sem gestor)",
                "acoes": acoes, "contagem": len(candidatas),
                "alertas": 0, "cortadas": cortadas}

    # Lote único com as MESMAS chaves (PostgREST: "All object keys must match")
    status, corpo = rest("POST", "notificacoes", "", linhas)
    if status >= 300:
        return {"resumo": f"{base} | falha ao gravar alerta (HTTP {status}) {corpo}",
                "acoes": acoes, "contagem": len(candidatas),
                "alertas": 0, "cortadas": cortadas}

    dests = {l["user_id"] for l in linhas}
    return {"resumo": f"{base} | alerta enviado para {len(dests)} perfil(is)",
            "acoes": acoes, "contagem": len(candidatas),
            "alertas": alertas, "cortadas": cortadas}


def _horas_alerta(valor, padrao=72.0):
    try:
        h = float(valor)
    except (TypeError, ValueError):
        return padrao
    return h if h > 0 else padrao


def _inteiro_alerta(valor, padrao):
    try:
        n = int(valor)
    except (TypeError, ValueError):
        return padrao
    return n if n > 0 else padrao


def _ultimos_alertas_kanban(rest) -> dict:
    """{oportunidade_id: data do último alerta} — para não avisar 2x seguidas."""
    status, alertas = rest(
        "GET", "notificacoes",
        "?select=dados,created_at&tipo=eq.kanban_parado"
        "&order=created_at.desc&limit=500",
    )
    if status != 200 or not isinstance(alertas, list):
        return {}
    mapa: dict = {}
    for a in alertas:
        dados = a.get("dados") if isinstance(a, dict) else None
        oid = dados.get("oportunidade_id") if isinstance(dados, dict) else None
        quando = agd._parse_quando(a.get("created_at")) if isinstance(a, dict) else None
        if oid and quando is not None and (oid not in mapa or quando > mapa[oid]):
            mapa[oid] = quando
    return mapa


def _mensagem_alerta_kanban(lote) -> str:
    linhas = [f"• {o.get('cliente_nome') or o.get('titulo') or o.get('id')}"
              f" — {o.get('etapa') or 's/ etapa'} ({h:.0f}h parada)"
              for _, h, o in lote[:3]]
    resto = len(lote) - len(linhas)
    if resto > 0:
        linhas.append(f"... e mais {resto}")
    return "\n".join(linhas)


def handler_remarketing_diario(rotina, agora, ctx):
    """M1 — cria e roda a campanha diária de remarketing (Fase 2).

    Público (decisão D1, NÃO confundir com o C1): NÓS falamos por último e o
    cliente não respondeu em 24h. O C1 é a fila do CRM (cliente esperando).

    Corte de segurança: config.dry_run = True é o PADRÃO. Para valer é preciso
    editar a linha em worker_rotinas (dry_run: false) E religar o worker com
    AGENDADOR_DRY_RUN=0 — senão o agendador reexecuta a rotina a cada poll.

    Guardas (risco real: número banido por volume):
      1. cadência — 1 campanha a cada intervalo_horas_min (padrão 24h);
      2. template obrigatório;
      3. teto_diario (padrão 20 contatos);
      4. não remarcar o mesmo telefone em nao_rematar_dias (padrão 7);
      5. opt-out (remarketing_opt_out) — inegociável, sai sempre.
    """
    rest = ctx.get("rest") or supabase_rest
    cfg = rotina.get("config") or {}
    if not isinstance(cfg, dict):
        cfg = {}

    dry_run = agd._ativo(cfg.get("dry_run", True))
    janela = _horas_alerta(cfg.get("janela_horas"), 24.0)
    teto = _inteiro_alerta(cfg.get("teto_diario"), 20)
    cadencia_h = _horas_alerta(cfg.get("intervalo_horas_min"), 24.0)
    rematar_dias = _horas_alerta(cfg.get("nao_rematar_dias"), 7.0)
    template = str(cfg.get("template") or "").strip()
    instancia = str(cfg.get("instancia") or "") or os.environ.get("WAHA_SESSION") or "STK-3"
    intervalo = _inteiro_alerta(cfg.get("intervalo"), 60)
    intervalo_passos = _inteiro_alerta(cfg.get("intervalo_passos"), 10)
    try:
        delay_inicial = max(int(cfg.get("delay_inicial", 0)), 0)
    except (TypeError, ValueError):
        delay_inicial = 60

    # 1) público — a MESMA regra do preview do marketing (lib/marketing/remarketing)
    corte = _janela(agora, janela)[1]
    status, publico = rest(
        "GET", "atendimentos",
        "?select=telefone_cliente,nome_cliente,instancia"
        "&status=in.(aberto,em_andamento)"
        "&ultima_mensagem_remetente=neq.cliente"
        f"&ultima_mensagem_data=lte.{corte}"
        "&order=ultima_mensagem_data.asc"
        f"&limit={max(teto * 5, 500)}",
    )
    if status != 200 or not isinstance(publico, list):
        return {"resumo": f"falha ao buscar público (HTTP {status})",
                "acoes": [], "contagem": 0, "enviados": 0,
                "cortados": 0, "ignorados_opt_out": 0}
    publico = [a for a in publico if isinstance(a, dict)]

    # 2) opt-out — quem pediu para parar nunca mais recebe
    bloqueados: set = set()
    st_opt, optouts = rest("GET", "remarketing_opt_out", "?select=telefone")
    if st_opt == 200 and isinstance(optouts, list):
        for o in optouts:
            if isinstance(o, dict):
                tel = _telefone_canonico(o.get("telefone"))
                if tel:
                    bloqueados.add(tel)

    # 3) o que já foi remarketing (cadência + não remarcar)
    corte_rematar = (agora - timedelta(days=rematar_dias)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    st_cam, recentes = rest(
        "GET", "bulk_campaigns",
        "?select=id,created_at,numbers&tipo=eq.remarketing"
        f"&created_at=gte.{corte_rematar}&order=created_at.desc&limit=100",
    )
    if st_cam != 200 or not isinstance(recentes, list):
        # sem histórico não dá pra garantir cadência → não envia (seguro)
        return {"resumo": f"falha ao ler histórico de remarketing (HTTP {st_cam})",
                "acoes": [], "contagem": len(publico), "enviados": 0,
                "cortados": 0, "ignorados_opt_out": 0}
    recentes = [c for c in recentes if isinstance(c, dict)]

    rematados: set = set()
    for c in recentes:
        for n in (c.get("numbers") or []):
            tel = _telefone_canonico(n.get("telefone") if isinstance(n, dict) else n)
            if tel:
                rematados.add(tel)

    # 4) monta o lote (dedup por telefone, opt-out e já-rematados saem)
    lote: list = []
    vistos: set = set()
    ignorados_opt = 0
    for a in publico:
        tel = _telefone_canonico(a.get("telefone_cliente"))
        if not tel or tel in vistos:
            continue
        if tel in bloqueados:
            ignorados_opt += 1
            continue
        if tel in rematados:
            continue
        vistos.add(tel)
        lote.append({"nome": a.get("nome_cliente") or "",
                     "telefone": a.get("telefone_cliente")})

    total_elegiveis = len(lote)
    cortados = max(total_elegiveis - teto, 0)
    lote = lote[:teto]
    base = f"{len(publico)} no público | {len(lote)} elegíveis"
    acoes = [f"{c['nome'] or c['telefone']} ({c['telefone']})" for c in lote]

    # 5) guardas
    if any((agd._parse_quando(c.get("created_at")) or datetime.min.replace(tzinfo=timezone.utc))
           >= agora - timedelta(hours=cadencia_h) for c in recentes):
        return {"resumo": f"{base} | cadência: já houve remarketing nas últimas "
                          f"{cadencia_h:.0f}h",
                "acoes": acoes, "contagem": len(publico), "enviados": 0,
                "cortados": cortados, "ignorados_opt_out": ignorados_opt}

    if not template:
        return {"resumo": f"{base} | template vazio — nada a enviar",
                "acoes": [], "contagem": len(publico), "enviados": 0,
                "cortados": cortados, "ignorados_opt_out": ignorados_opt}

    if not lote:
        return {"resumo": f"{base} | público vazio (após opt-out/recência/teto)",
                "acoes": [], "contagem": len(publico), "enviados": 0,
                "cortados": cortados, "ignorados_opt_out": ignorados_opt}

    if dry_run:
        return {"resumo": f"{base} | dry_run: nada enviado",
                "acoes": acoes, "contagem": len(publico), "enviados": 0,
                "cortados": cortados, "ignorados_opt_out": ignorados_opt}

    # 6) cria a campanha — o MESMO worker de sempre entrega (status running)
    campanha = {
        "name": f"Remarketing {agora.strftime('%d/%m/%Y %H:%M')}",
        "message": template,
        "numbers": lote,
        "status": "running",
        "sent": 0,
        "failed": 0,
        "tipo": "remarketing",
        "regra": {
            "origem": "publico_sem_resposta_24h",
            "janela_horas": janela,
            "teto_diario": teto,
            "nao_rematar_dias": rematar_dias,
            "intervalo_horas_min": cadencia_h,
            "dry_run": dry_run,
            "criado_por": "rotina:remarketing_diario",
        },
        "instancia": instancia,
        "intervalo": intervalo,
        "intervalo_passos": intervalo_passos,
        "delay_inicial": delay_inicial,
    }
    st_post, corpo = rest("POST", "bulk_campaigns", "", campanha)
    if st_post >= 300:
        return {"resumo": f"{base} | falha ao criar campanha (HTTP {st_post}) {corpo}",
                "acoes": acoes, "contagem": len(publico), "enviados": 0,
                "cortados": cortados, "ignorados_opt_out": ignorados_opt}

    return {"resumo": f"{base} | campanha criada e rodando",
            "acoes": acoes, "contagem": len(publico), "enviados": len(lote),
            "cortados": cortados, "ignorados_opt_out": ignorados_opt}


def _telefone_canonico(valor) -> str:
    """Só dígitos, sem o 55 inicial — '(62) 91111-1111' e '5562911111111' são o mesmo."""
    d = normalizar_digits(valor)
    if len(d) > 12 and d.startswith("55"):
        d = d[2:]
    return d


def registrar_rotinas() -> None:
    agd.registrar("preparacao_remarketing",
                  "Conta conversas >24h com o cliente aguardando resposta (C1)",
                  handler_conversas_sem_resposta)
    agd.registrar("preparacao_alerta_kanban",
                  "Conta oportunidades paradas >72h (C2)",
                  handler_oportunidades_paradas)
    agd.registrar("remarketing_diario",
                  "M1 — cria e roda a campanha diária de remarketing (corte próprio)",
                  handler_remarketing_diario)


def _buscar_rotinas():
    status, data = supabase_rest("GET", "worker_rotinas", "?select=*&order=nome.asc")
    if status == 200 and isinstance(data, list):
        return data
    if not _AVISO_TABELA_AUSENTE["visto"]:
        _AVISO_TABELA_AUSENTE["visto"] = True
        print("[Agendador] worker_rotinas indisponível "
              f"(HTTP {status}) — aplicar supabase/migrations/088 no SQL Editor.",
              file=sys.stderr)
    return None


def _salvar_rotina(rotina_id, patch):
    if not rotina_id:
        return
    supabase_rest("PATCH", "worker_rotinas", f"?id=eq.{rotina_id}", patch)


def loop_agendador(dry_run: bool = AGENDADOR_DRY_RUN) -> list:
    """Um ciclo do agendador. Nunca lança exceção. Retorna o relatório."""
    # AGENDAMENTO FASE 1 — promover os disparos agendados vencidos a
    # 'running' a cada ciclo. NÃO é rotina de worker_rotinas nem entra
    # no dry_run das rotinas: é o caminho normal de envio, como o loop
    # principal (que também não tem dry_run).
    promover_agendadas()
    rotinas = _buscar_rotinas()
    if rotinas is None:
        return []
    agora = datetime.now(timezone.utc)
    relatorio = agd.executar_rotinas(
        rotinas, agora, handlers=agd.ROTINAS, dry_run=dry_run, salvar=_salvar_rotina
    )
    agora_ts = time.time()
    linhas = []
    for r in relatorio:
        if dry_run and r.get("status") == "dry_run":
            # dry-run não persiste, então a rotina continua "vencida": loga 1x/hora
            if agora_ts - _ULTIMO_LOG_ROTINA.get(r.get("nome") or "", 0) < 3600:
                continue
            _ULTIMO_LOG_ROTINA[r.get("nome") or ""] = agora_ts
        linha = f"[Agendador] {r.get('nome')} -> {r.get('status')}"
        if r.get("resumo"):
            linha += f" | {r['resumo']}"
        if r.get("erro"):
            linha += f" | ERRO: {r['erro']}"
        linhas.append(linha)
    if linhas:
        print("\n".join(linhas))
    return relatorio


def loop_fila() -> list:
    """Um ciclo da fila AXS (Fase 3 / C3). Nunca lança exceção."""
    relatorio = fila_axs.processar_fila()
    linhas = []
    for r in relatorio:
        if r.get("status") == "ignorado":
            continue
        linha = f"[Fila AXS] {r.get('id')} -> {r.get('status')}"
        if r.get("erro"):
            linha += f" | {r.get('erro')}"
        linhas.append(linha)
    if linhas:
        print("\n".join(linhas))
    return relatorio


def main() -> None:
    faltando = [n for n, v in (("SUPABASE_URL", SUPABASE_URL),
                               ("SUPABASE_SERVICE_ROLE_KEY", SUPABASE_KEY),
                               ("WAHA_API_URL", WAHA_URL),
                               ("WAHA_API_KEY", WAHA_KEY)) if not v]
    if faltando:
        print(f"[Worker] Env vars obrigatórias faltando: {', '.join(faltando)}", file=sys.stderr)
        sys.exit(2)

    registrar_rotinas()
    print(f"[Worker] Iniciado. Supabase={SUPABASE_URL} WAHA={WAHA_URL} poll={POLL_SECONDS}s "
          f"| agendador: poll={AGENDADOR_POLL_SECONDS}s dry_run={AGENDADOR_DRY_RUN} "
          f"| fila AXS: poll={fila_axs.INTERVALO_CICLO_SEG}s max_tentativas={fila_axs.MAX_TENTATIVAS_PADRAO}")

    ultimo_agendador = 0.0
    ultimo_fila_axs = 0.0
    ultimo_monitor = 0.0
    while True:
        try:
            for campaign in buscar_campanhas_running():
                processar_campanha(campaign)
        except Exception as e:  # nunca morrer por 1 erro
            print(f"[Worker] Erro no loop: {e}", file=sys.stderr)
        # Vigia as sessões do WhatsApp: grava o histórico e avisa no
        # Telegram SÓ quando uma cai (transição WORKING -> fora). É o
        # alerta que faltava: antes só dava pra descobrir quando a
        # campanha falhava dias depois.
        try:
            if time.time() - ultimo_monitor >= MONITOR_SESSOES_SEG:
                ultimo_monitor = time.time()
                eventos = monitorar_sessoes(avisar=enviar_telegram,
                                            gravar=gravar_status_sessao)
                for ev in eventos:
                    print(f"[Worker] ALERTA de sessão: {ev}", file=sys.stderr)
        except Exception as e:
            print(f"[Worker] Erro no monitor de sessões: {e}", file=sys.stderr)
        try:
            if time.time() - ultimo_agendador >= AGENDADOR_POLL_SECONDS:
                ultimo_agendador = time.time()
                loop_agendador()
        except Exception as e:
            print(f"[Worker] Erro no agendador: {e}", file=sys.stderr)
        # Fase 3 / C3 — fila "cadastrar no CRM -> criar na AXS"
        # kill switch: FILA_POLL_SECONDS=0 desliga o loop sem deploy
        try:
            if fila_axs.INTERVALO_CICLO_SEG > 0 and \
                    time.time() - ultimo_fila_axs >= fila_axs.INTERVALO_CICLO_SEG:
                ultimo_fila_axs = time.time()
                loop_fila()
        except Exception as e:
            print(f"[Worker] Erro na fila AXS: {e}", file=sys.stderr)
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
