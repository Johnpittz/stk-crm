#!/usr/bin/env python3
"""Testes unitários do worker de disparo WAHA (stdlib unittest, sem rede)."""

import sys
import os
import unittest
from datetime import datetime, timezone
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import disparo_worker_waha as w


class TestNormalizacao(unittest.TestCase):
    def test_digits(self):
        self.assertEqual(w.normalizar_digits("(62) 99999-0000"), "62999990000")

    def test_chat_id_adiciona_55(self):
        self.assertEqual(w.formatar_chat_id("(62) 99999-0000"), "5562999990000@c.us")

    def test_chat_id_ja_tem_55(self):
        self.assertEqual(w.formatar_chat_id("5562999990000"), "5562999990000@c.us")


class TestVariaveis(unittest.TestCase):
    def test_substitui_nome_e_telefone(self):
        txt = w.substituir_variaveis("Olá {{nome}}, seu número é {{telefone}}", "Maria", "62999990000")
        self.assertEqual(txt, "Olá Maria, seu número é 62999990000")

    def test_nome_vazio_nao_quebra(self):
        txt = w.substituir_variaveis("Olá {{nome}}!", "", "")
        self.assertEqual(txt, "Olá !")


class TestPassos(unittest.TestCase):
    def test_fluxo_mensagens_vence_message(self):
        campaign = {
            "message": "antiga",
            "fluxo_mensagens": [
                {"type": "text", "content": "Passo 1"},
                {"type": "image", "url": "https://x/img.jpg", "mimetype": "image/jpeg"},
            ],
        }
        passos = w.montar_passos(campaign)
        self.assertEqual([p["type"] for p in passos], ["text", "image"])

    def test_legado_imagem_url_primeiro_depois_texto(self):
        campaign = {"message": "Promoção!", "imagem_url": "https://x/img.jpg"}
        passos = w.montar_passos(campaign)
        self.assertEqual([p["type"] for p in passos], ["image", "text"])

    def test_sem_nada_retorna_vazio(self):
        self.assertEqual(w.montar_passos({"message": ""}), [])


class TestPayload(unittest.TestCase):
    def test_texto_com_variaveis(self):
        endpoint, payload = w.passo_payload(
            {"type": "text", "content": "Oi {{nome}}"},
            "5562999990000@c.us", "STK-1", "João", "5562999990000",
        )
        self.assertEqual(endpoint, "sendText")
        self.assertEqual(payload["text"], "Oi João")
        self.assertEqual(payload["session"], "STK-1")

    def test_imagem_por_url(self):
        endpoint, payload = w.passo_payload(
            {"type": "image", "url": "https://x/i.jpg", "mimetype": "image/jpeg"},
            "5562999990000@c.us", "STK-3", "", "",
        )
        self.assertEqual(endpoint, "sendImage")
        self.assertEqual(payload["file"]["url"], "https://x/i.jpg")


class TestPassosAudioVideo(unittest.TestCase):
    """12/12 — passos de áudio (mensagem de voz) e vídeo no fluxo."""

    def test_montar_passos_aceita_audio_e_video(self):
        campaign = {
            "fluxo_mensagens": [
                {"type": "text", "content": "Oi"},
                {"type": "audio", "url": "https://x/a.mp3", "mimetype": "audio/mpeg", "filename": "recado.mp3"},
                {"type": "video", "base64": "AAAAIGZ0eXBpc29t", "mimetype": "video/mp4", "filename": "oferta.mp4"},
                {"type": "image", "url": "https://x/i.jpg", "mimetype": "image/jpeg"},
            ],
        }
        passos = w.montar_passos(campaign)
        self.assertEqual([p["type"] for p in passos], ["text", "audio", "video", "image"])
        self.assertEqual([p["index"] for p in passos], [0, 1, 2, 3])
        self.assertEqual(passos[1]["filename"], "recado.mp3")
        self.assertEqual(passos[2]["filename"], "oferta.mp4")

    def test_montar_passos_defaults_por_tipo(self):
        campaign = {
            "fluxo_mensagens": [
                {"type": "audio", "url": "https://x/a"},
                {"type": "video", "base64": "AAAA"},
            ],
        }
        passos = w.montar_passos(campaign)
        self.assertEqual(passos[0]["mimetype"], "audio/mpeg")
        self.assertEqual(passos[0]["filename"], "audio.mp3")
        self.assertEqual(passos[1]["mimetype"], "video/mp4")
        self.assertEqual(passos[1]["filename"], "video.mp4")

    def test_montar_passos_midia_sem_url_nem_base64_e_ignorada(self):
        campaign = {"fluxo_mensagens": [{"type": "audio"}, {"type": "video", "mimetype": "video/mp4"}]}
        self.assertEqual(w.montar_passos(campaign), [])

    def test_audio_por_url_vai_para_sendVoice(self):
        endpoint, payload = w.passo_payload(
            {"type": "audio", "url": "https://x/a.mp3", "mimetype": "audio/mpeg", "filename": "recado.mp3"},
            "5562999990000@c.us", "STK-1", "", "",
        )
        self.assertEqual(endpoint, "sendVoice")
        self.assertEqual(payload["session"], "STK-1")
        self.assertEqual(payload["chatId"], "5562999990000@c.us")
        self.assertEqual(payload["file"], {
            "url": "https://x/a.mp3", "mimetype": "audio/mpeg", "filename": "recado.mp3",
        })

    def test_audio_por_base64_limpa_o_prefixo(self):
        endpoint, payload = w.passo_payload(
            {"type": "audio", "base64": "data:audio/mpeg;base64,SUQzBAAAAAAA",
             "mimetype": "audio/mpeg", "filename": "recado.mp3"},
            "5562999990000@c.us", "STK-1", "", "",
        )
        self.assertEqual(endpoint, "sendVoice")
        self.assertEqual(payload["file"]["data"], "SUQzBAAAAAAA")
        self.assertNotIn("url", payload["file"])

    def test_video_por_url_vai_para_sendVideo(self):
        endpoint, payload = w.passo_payload(
            {"type": "video", "url": "https://x/v.mp4", "mimetype": "video/mp4", "filename": "oferta.mp4"},
            "5562999990000@c.us", "STK-2", "", "",
        )
        self.assertEqual(endpoint, "sendVideo")
        self.assertEqual(payload["file"], {
            "url": "https://x/v.mp4", "mimetype": "video/mp4", "filename": "oferta.mp4",
        })

    def test_video_por_base64_limpa_o_prefixo(self):
        endpoint, payload = w.passo_payload(
            {"type": "video", "base64": "data:video/mp4;base64,AAAAIGZ0eXBpc29t",
             "mimetype": "video/mp4"},
            "5562999990000@c.us", "STK-2", "", "",
        )
        self.assertEqual(endpoint, "sendVideo")
        self.assertEqual(payload["file"]["data"], "AAAAIGZ0eXBpc29t")
        self.assertEqual(payload["file"]["filename"], "video.mp4")

    def test_payload_audio_sem_filename_usa_default_do_tipo(self):
        endpoint, payload = w.passo_payload(
            {"type": "audio", "url": "https://x/a.ogg", "mimetype": "audio/ogg"},
            "5562999990000@c.us", "STK-1", "", "",
        )
        self.assertEqual(endpoint, "sendVoice")
        self.assertEqual(payload["file"]["filename"], "audio.mp3")


class TestBase64Prefisxado(unittest.TestCase):
    """Bug 03/10: a tela grava o passo como 'data:image/jpeg;base64,...' e a
    WAHA exige base64 PURO — com o prefixo a decodificação sai corrompida
    (prova: fileLength 432548 com prefixo vs 432533 limpo) e o WhatsApp
    renderiza a imagem como arquivo de 422 KB."""

    IMAGEM = {"type": "image",
              "base64": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ",
              "mimetype": "image/jpeg"}

    def test_remove_prefixo_data_uri(self):
        endpoint, payload = w.passo_payload(
            self.IMAGEM, "5562999990000@c.us", "STK-3", "", "")
        self.assertEqual(endpoint, "sendImage")
        self.assertEqual(payload["file"]["data"], "/9j/4AAQSkZJRgABAQ")
        self.assertEqual(payload["file"]["mimetype"], "image/jpeg")

    def test_prefixo_de_qualquer_mime_tambem_cai(self):
        passo = {"type": "image",
                 "base64": "data:application/octet-stream;base64,AAAABBBB",
                 "mimetype": "image/png"}
        _, payload = w.passo_payload(
            passo, "5562999990000@c.us", "STK-3", "", "")
        self.assertEqual(payload["file"]["data"], "AAAABBBB")

    def test_base64_puro_passa_intacto(self):
        passo = {"type": "image", "base64": "/9j/4AAQSkZJRgABAQ",
                 "mimetype": "image/jpeg"}
        _, payload = w.passo_payload(
            passo, "5562999990000@c.us", "STK-3", "", "")
        self.assertEqual(payload["file"]["data"], "/9j/4AAQSkZJRgABAQ")


class TestContatoValido(unittest.TestCase):
    """Bug 03/10: a lista de números vinha com a instância no topo
    ('STK-3' → chatId '553@c.us' → ERRO sendText)."""

    def test_instancia_nao_e_contato(self):
        self.assertFalse(w.eh_contato("STK-3"))

    def test_telefone_internacional(self):
        self.assertTrue(w.eh_contato("556282735286"))

    def test_telefone_formatado(self):
        self.assertTrue(w.eh_contato("(62) 99999-0000"))

    def test_curto_e_vazio(self):
        self.assertFalse(w.eh_contato("553"))
        self.assertFalse(w.eh_contato(""))
        self.assertFalse(w.eh_contato(None))

    def test_contato_dict_sem_telefone(self):
        self.assertFalse(w.eh_contato(""))


class TestProcessarPulaContatoInvalido(unittest.TestCase):
    """processar_campanha não pode nem chamar a WAHA para lixo na lista."""

    def test_nao_envia_e_conta_como_falha(self):
        campanha = {
            "id": "c1", "name": "teste", "status": "running",
            "numbers": ["STK-3"], "message": "oi", "instancia": "STK-3",
            "sent": 0, "failed": 0, "intervalo": 1, "intervalo_passos": 1,
        }
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "supabase_rest", return_value=(200, [])), \
             mock.patch.object(w, "resolver_nome", return_value=""), \
             mock.patch.object(w, "atualizar_contadores") as contadores, \
             mock.patch.object(w, "waha_send") as envio:
            w.processar_campanha(campanha)

        envio.assert_not_called()
        # a retomada usa sent+failed: o item inválido precisa contar como falha
        self.assertEqual(contadores.call_args[0][1:], (0, 1))


class TestFechamentoFailedComMotivo(unittest.TestCase):
    """12/12 (correção do Painel de Envios): a transição final para
    'failed' (sent=0) era a ÚNICA sem error_log — o painel mostrava
    "falhou" sem motivo, e no caso 0/0 (nenhum contato processado)
    não havia explicação em lugar nenhum. Agora nasce explicada."""

    def _rodar(self, campanha, resolver):
        chamadas = []

        def fake_contadores(cid, sent, failed, status=None, error_log=None):
            chamadas.append({"sent": sent, "failed": failed,
                             "status": status, "error_log": error_log})

        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "resolver_nome", return_value=""), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "resolver_contato", side_effect=resolver), \
             mock.patch.object(w, "atualizar_contadores", side_effect=fake_contadores):
            w.processar_campanha(campanha)
        return chamadas

    def test_todos_sem_whatsapp_fecha_failed_com_motivo(self):
        campanha = {
            "id": "c-sem", "name": "teste", "status": "running",
            "numbers": ["62999990000"], "message": "oi", "instancia": "STK-1",
            "sent": 0, "failed": 0, "intervalo": 1, "intervalo_passos": 1,
        }
        chamadas = self._rodar(campanha, lambda chat, sess: (chat, False))
        final = chamadas[-1]
        self.assertEqual(final["status"], "failed")
        self.assertEqual(final["sent"], 0)
        self.assertEqual(final["failed"], 1)
        self.assertIn("Nenhuma mensagem enviada", final["error_log"] or "")

    def test_nenhum_contato_processado_fecha_failed_com_motivo(self):
        campanha = {
            "id": "c-vazia", "name": "teste", "status": "running",
            "numbers": [], "message": "oi", "instancia": "STK-1",
            "sent": 0, "failed": 0, "intervalo": 1, "intervalo_passos": 1,
        }
        chamadas = self._rodar(campanha, lambda chat, sess: (chat, True))
        final = chamadas[-1]
        self.assertEqual(final["status"], "failed")
        self.assertEqual(final["sent"], 0)
        self.assertEqual(final["failed"], 0)
        self.assertIn("sem processar nenhum contato", final["error_log"] or "")


class TestRetomada(unittest.TestCase):
    def test_offset_soma_sent_failed(self):
        self.assertEqual(w.offset_retomada({"sent": 3, "failed": 2}), 5)

    def test_offset_zerado(self):
        self.assertEqual(w.offset_retomada({}), 0)


class TestJanela(unittest.TestCase):
    """F0.2 — corte do agendador entra na query string do PostgREST."""

    def test_corte_nao_tem_sinal_mais(self):
        # '+' em query string vira espaço no urllib → PostgREST 400 (bug 26/09)
        from datetime import datetime, timezone
        agora = datetime(2026, 9, 26, 12, 0, 0, tzinfo=timezone.utc)
        h, corte = w._janela(agora, 24)
        self.assertEqual(h, 24.0)
        self.assertNotIn("+", corte)
        self.assertTrue(corte.endswith("Z"))
        self.assertTrue(corte.startswith("2026-09-25"))

    def test_horas_invalido_vira_padrao_24(self):
        from datetime import datetime, timezone
        agora = datetime(2026, 9, 26, 12, 0, 0, tzinfo=timezone.utc)
        for valor in (None, 0, -3, "abc"):
            h, _ = w._janela(agora, valor)
            self.assertEqual(h, 24.0)


class TestSessaoCaiuDuranteOEnvio(unittest.TestCase):
    """João (03/12): 3 sessões caíram no MEIO da campanha e o worker
    continuou tentando todos os restantes (12/42/56 falhas seguidas).
    Agora ele para na hora e avisa."""

    def _campanha(self):
        return {
            "id": "c-cai", "name": "Teste", "instancia": "STK-3",
            "numbers": ["62999990000", "62999990001", "62999990002"],
            "fluxo_mensagens": [{"type": "text", "content": "Oi"}],
        }

    _MORTO = {
        "error": "Session status is not as expected. Try again later",
        "session": "STK-3", "status": "FAILED", "expected": ["WORKING"],
    }

    def test_para_na_hora_quando_a_sessao_ca(self):
        """1a ok, 2a devolve sessao morta -> a 3a NUNCA e tentada."""
        enviadas = []

        def fake_passo(endpoint, payload, chat_id):
            n = payload["chatId"]
            enviadas.append(n)
            if len(enviadas) == 1:
                return 200, {"id": "m1"}, chat_id
            return 400, dict(self._MORTO), chat_id

        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato", side_effect=[("5562999990000@c.us", None), ("5562999990001@c.us", None), ("5562999990002@c.us", None)]), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores"), \
             mock.patch.object(w, "enviar_passo", side_effect=fake_passo):
            w.processar_campanha(self._campanha())

        self.assertEqual(len(enviadas), 2, "parou no 2o (sessao morta), nao foi na 3a")

    def test_marcaca_campanha_com_o_motivo(self):
        """A campanha fica paused e com error_log explicando o motivo."""
        def fake_passo(endpoint, payload, chat_id):
            if payload["chatId"].endswith("0000@c.us"):
                return 200, {"id": "m1"}, chat_id
            return 400, dict(self._MORTO), chat_id

        visto = {}
        def fake_contadores(cid, sent, failed, **kw):
            visto.update({"sent": sent, "failed": failed, **kw})

        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato", side_effect=[("5562999990000@c.us", None), ("5562999990001@c.us", None), ("5562999990002@c.us", None)]), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores", side_effect=fake_contadores), \
             mock.patch.object(w, "enviar_passo", side_effect=fake_passo):
            w.processar_campanha(self._campanha())

        self.assertEqual(visto.get("status"), "paused")
        self.assertIn("sess", str(visto.get("error_log", "")).lower())

    def test_avisa_no_telegram_na_queda(self):
        """A queda vira alerta AGORA, sem esperar o monitor de 6h."""
        def fake_passo(endpoint, payload, chat_id):
            if payload["chatId"].endswith("0000@c.us"):
                return 200, {"id": "m1"}, chat_id
            return 400, dict(self._MORTO), chat_id

        avisos = []
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato", side_effect=[("5562999990000@c.us", None), ("5562999990001@c.us", None), ("5562999990002@c.us", None)]), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores"), \
             mock.patch.object(w, "enviar_passo", side_effect=fake_passo), \
             mock.patch.object(w, "enviar_telegram", side_effect=lambda m: avisos.append(m) or True):
            w.processar_campanha(self._campanha())

        self.assertEqual(len(avisos), 1, "exatamente 1 alerta, nao varios")
        self.assertIn("STK-3", avisos[0])

    def test_sessao_saudavel_nao_avisar(self):
        """Envio normal nao gera alerta nenhum."""
        avisos = []
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato", side_effect=[("5562999990000@c.us", None), ("5562999990001@c.us", None), ("5562999990002@c.us", None)]), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores"), \
             mock.patch.object(w, "enviar_passo", return_value=(200, {"id": "m"}, "5562999990000@c.us")), \
             mock.patch.object(w, "enviar_telegram", side_effect=lambda m: avisos.append(m) or True):
            w.processar_campanha(self._campanha())

        self.assertEqual(avisos, [])


class TestLimitePorSessao(unittest.TestCase):
    """João (03/12): o WhatsApp bane a conta por volta de 50 mensagens
    para numeros frios (TemporaryBan codigo 101). Cortar ANTES."""

    def _campanha(self, numeros):
        return {
            "id": "c-lim", "name": "Teste", "instancia": "STK-1",
            "numbers": numeros,
            "fluxo_mensagens": [{"type": "text", "content": "Oi"}],
        }

    def test_para_no_limite_e_nao_tenta_o_proximo(self):
        """Com limite 2, envia 2 e para — a 3a numero nem e tocado."""
        tentativas = []
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato", side_effect=[("5562999990000@c.us", None), ("5562999990001@c.us", None), ("5562999990002@c.us", None)]), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores"), \
             mock.patch.object(w, "enviar_passo",
                               side_effect=lambda e, p, c: (tentativas.append(p["chatId"]), (200, {"id": "m"}, c))[1]), \
             mock.patch.object(w, "LIMITE_SESSAO", 2):
            w.processar_campanha(self._campanha(["62999990000", "62999990001", "62999990002", "62999990003"]))

        self.assertEqual(len(tentativas), 2, "cortou no limite, nao foi ate o fim")

    def test_limite_zerado_ou_negativo_desliga_o_corte(self):
        """0 = sem limite (para quem quiser mandar tudo mesmo assim)."""
        tentativas = []
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato", side_effect=[("5562999990000@c.us", None), ("5562999990001@c.us", None), ("5562999990002@c.us", None)]), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores"), \
             mock.patch.object(w, "enviar_passo",
                               side_effect=lambda e, p, c: (tentativas.append(p["chatId"]), (200, {"id": "m"}, c))[1]), \
             mock.patch.object(w, "LIMITE_SESSAO", 0):
            w.processar_campanha(self._campanha(["62999990000", "62999990001", "62999990002"]))

        self.assertEqual(len(tentativas), 3)

    def test_deixa_um_espaco_antes_do_limite_do_whatsapp(self):
        """O corte e configuravel — default abaixo do gatilho do ban."""
        import disparo_worker_waha as mod
        self.assertLessEqual(w.LIMITE_SESSAO, 50, "default tem que ficar ABAIXO do gatilho (50)")


if __name__ == "__main__":
    unittest.main()


class TestErroLidGows(unittest.TestCase):
    """05/10 — GOWS 2026.9.1 derrubava 49 de 50 envios com
    'no LID found for <n>@s.whatsapp.net from server'.

    Causa conhecida (github wuzapi#243, WAHA#1714/#2094/#2214): número
    brasileiro é o único com a regra do 9 extra na 5ª posição; o WhatsApp
    não resolve o LID de uma das grafias — a alternativa funciona."""

    ERRO_LID = {
        "statusCode": 500,
        "exception": {
            "message": ("2 UNKNOWN: no LID found for "
                        "5562981598253@s.whatsapp.net from server"),
            "code": 2,
        },
    }

    def test_variante_remove_o_9_extra(self):
        self.assertEqual(
            w.variantes_chat_id("5562981598253@c.us"),
            ["5562981598253@c.us", "556281598253@c.us"],
        )

    def test_variante_adiciona_o_9_extra(self):
        self.assertEqual(
            w.variantes_chat_id("556281598253@c.us"),
            ["556281598253@c.us", "5562981598253@c.us"],
        )

    def test_fora_do_brasil_nao_tem_variante(self):
        self.assertEqual(w.variantes_chat_id("14155552671@c.us"),
                         ["14155552671@c.us"])
        # 11 dígitos sem o 55 (e len != 13) não é candidato
        self.assertEqual(w.variantes_chat_id("62981598253@c.us"),
                         ["62981598253@c.us"])

    def test_repete_na_variante_quando_gows_fala_no_lid(self):
        chamadas = []

        def fake(endpoint, payload):
            chamadas.append(payload["chatId"])
            if payload["chatId"] == "5562981598253@c.us":
                return 500, self.ERRO_LID
            return 200, {"id": "true"}

        status, body, usado = w.enviar_passo(
            "sendText",
            {"chatId": "5562981598253@c.us", "text": "oi"},
            "5562981598253@c.us",
            enviar=fake,
        )
        self.assertEqual(status, 200)
        self.assertEqual(usado, "556281598253@c.us")
        self.assertEqual(chamadas,
                         ["5562981598253@c.us", "556281598253@c.us"])

    def test_sucesso_de_primeira_nao_faz_segunda_chamada(self):
        chamadas = []

        def fake(endpoint, payload):
            chamadas.append(payload["chatId"])
            return 201, {"id": "true"}

        status, body, usado = w.enviar_passo(
            "sendText", {"chatId": "556281598253@c.us", "text": "oi"},
            "556281598253@c.us", enviar=fake)
        self.assertEqual(status, 201)
        self.assertEqual(usado, "556281598253@c.us")
        self.assertEqual(len(chamadas), 1)

    def test_erro_qualquer_lid_nao_tenta_variante(self):
        chamadas = []

        def fake(endpoint, payload):
            chamadas.append(payload["chatId"])
            return 500, {"exception": {"message": "HTTP 502 da WAHA"}}

        status, body, usado = w.enviar_passo(
            "sendText", {"chatId": "5562981598253@c.us", "text": "oi"},
            "5562981598253@c.us", enviar=fake)
        self.assertEqual(status, 500)
        self.assertEqual(len(chamadas), 1)  # outro erro: não insiste

    def test_lid_nas_duas_grafias_devolve_o_erro_original(self):
        def fake(endpoint, payload):
            return 500, self.ERRO_LID

        status, body, usado = w.enviar_passo(
            "sendText", {"chatId": "5562981598253@c.us", "text": "oi"},
            "5562981598253@c.us", enviar=fake)
        self.assertEqual(status, 500)
        self.assertEqual(usado, "5562981598253@c.us")


class TestResolverContato(unittest.TestCase):
    """22/10 — checagem oficial ANTES de enviar (doc WAHA 🇧🇷: o endpoint
    check-exists resolve o nono dígito e diz quem não tem WhatsApp).
    Diagnóstico do dia: os 12 'no LID found' de um disparo eram todos
    numberExists: false — a lista tinha números sem WhatsApp."""

    def test_sem_whatsapp_devolve_existe_false(self):
        def fake(path, params):
            return 200, {"numberExists": False, "chatId": "556282307220@c.us",
                         "pn": "556282307220@c.us"}
        chat, existe = w.resolver_contato("5562982307220@c.us", "STK-1", consultar=fake)
        self.assertIs(existe, False)

    def test_com_whatsapp_usa_o_chat_id_oficial(self):
        # número de teste do sistema devolve @lid — é nele que tem que enviar
        def fake(path, params):
            return 200, {"numberExists": True,
                         "chatId": "102907500331263@lid",
                         "pn": "5562999900000@c.us"}
        chat, existe = w.resolver_contato("5562999990000@c.us", "STK-1", consultar=fake)
        self.assertIs(existe, True)
        self.assertEqual(chat, "102907500331263@lid")

    def test_checagem_quebrada_nao_bloqueia_o_envio(self):
        def fake(path, params):
            return 0, "timeout"
        chat, existe = w.resolver_contato("5562999990000@c.us", "STK-1", consultar=fake)
        self.assertIsNone(existe)          # None = tentar do jeito antigo
        self.assertEqual(chat, "5562999990000@c.us")

    def test_envia_para_a_sessao_certa(self):
        vistas = {}
        def fake(path, params):
            vistas.update(params)
            return 200, {"numberExists": True, "chatId": "5562999990000@c.us"}
        w.resolver_contato("5562999990000@c.us", "STK-7", consultar=fake)
        self.assertEqual(vistas.get("session"), "STK-7")
        self.assertEqual(vistas.get("phone"), "5562999990000")


class TestChecagemSessaoAntesDeDisparar(unittest.TestCase):
    """Pedido do João (01/12): o worker gastava HORAS tentando enviar em
    sessão morta (102 números × ~2 min = quase4 h) porque só descobria
    a sessão FAILED no primeiro envio. Agora ele pergunta ao WAHA ANTES.

    Regra: consulta falhou (rede) => NÃO bloqueia (melhor tentar do que
    parar uma campanha saudável); sessão respondida fora de WORKING =>
    aborta sem chamar enviar_passo.
    """

    def _campanha(self):
        return {
            "id": "c-sessao",
            "name": "Teste de sessão",
            "instancia": "STK-ADM",
            "numbers": ["62999990000", "62999990001"],
            "fluxo_mensagens": [{"type": "text", "content": "Oi"}],
        }

    def test_status_sessao_lê_o_status_da_sessao_certa(self):
        vistas = {}

        def fake(path, params):
            vistas["path"] = path
            return 200, [
                {"name": "STK-1", "status": "WORKING"},
                {"name": "STK-ADM", "status": "FAILED"},
            ]

        st = w.status_sessao("STK-ADM", consultar=fake)
        self.assertEqual(st, "FAILED")
        self.assertEqual(vistas["path"], "/api/sessions")

    def test_status_sessao_inexistente_e_none(self):
        def fake(path, params):
            return 200, [{"name": "STK-1", "status": "WORKING"}]
        self.assertIsNone(w.status_sessao("STK-99", consultar=fake))

    def test_consulta_quebrada_devolve_none_e_nao_bloqueia(self):
        def fake(path, params):
            return 0, "timeout"
        self.assertIsNone(w.status_sessao("STK-ADM", consultar=fake))

    @mock.patch.object(w, "reclamar_campanha", return_value=True)
    @mock.patch.object(w, "status_atual", return_value="running")
    @mock.patch.object(w, "atualizar_contadores")
    @mock.patch.object(w, "enviar_passo")
    @mock.patch.object(w, "resolver_contato")
    @mock.patch.object(w, "status_sessao", return_value="FAILED")
    def test_sessao_morta_aborta_sem_enviar_nada(
        self, _st, resolver, enviar, contadores, _status_campanha, _reclamar,
    ):
        w.processar_campanha(self._campanha())

        # não chegou a perguntar nem a enviar para ninguém
        resolver.assert_not_called()
        enviar.assert_not_called()
        # e a campanha foi marcada com motivo legível (a UI mostra)
        kwargs = contadores.call_args.kwargs
        self.assertEqual(kwargs.get("status"), "failed")
        self.assertIn("STK-ADM", kwargs.get("error_log", ""))
        self.assertIn("FAILED", kwargs.get("error_log", ""))

    @mock.patch.object(w, "reclamar_campanha", return_value=True)
    @mock.patch.object(w, "status_atual", return_value="running")
    @mock.patch.object(w, "atualizar_contadores")
    @mock.patch.object(w, "enviar_passo", return_value=(200, {}, "chat@c.us"))
    @mock.patch.object(w, "resolver_contato")
    @mock.patch.object(w, "status_sessao", return_value="WORKING")
    def test_sessao_working_prossegue_normalmente(
        self, _st, resolver, enviar, _contadores, _status_campanha, _reclamar,
    ):
        resolver.return_value = ("5562999990000@c.us", True)
        w.processar_campanha(self._campanha())
        resolver.assert_called()
        enviar.assert_called()

    @mock.patch.object(w, "reclamar_campanha", return_value=True)
    @mock.patch.object(w, "status_atual", return_value="running")
    @mock.patch.object(w, "atualizar_contadores")
    @mock.patch.object(w, "enviar_passo", return_value=(200, {}, "chat@c.us"))
    @mock.patch.object(w, "resolver_contato")
    @mock.patch.object(w, "status_sessao", return_value=None)
    def test_consulta_indisponivel_nao_bloqueia_a_campanha(
        self, _st, resolver, enviar, _contadores, _status_campanha, _reclamar,
    ):
        resolver.return_value = ("5562999990000@c.us", True)
        w.processar_campanha(self._campanha())
        enviar.assert_called()


class TestMonitorDeSessoes(unittest.TestCase):
    """Pedido do João (01/12): "está acontecendo com muita frequência e eu
    só descubro quando a campanha falha". O worker passa a vigiar as
    sessões e avisar no Telegram SÓ na transição WORKING -> fora do ar —
    sem isso, o alerta viraria spam a cada ciclo.
    """

    def setUp(self):
        w._ultimas_sessoes.clear()
        self.enviados = []
        self.gravados = []

    def _rodar(self, status_dict):
        return w.monitorar_sessoes(
            listar=lambda: status_dict,
            avisar=lambda msg: self.enviados.append(msg),
            gravar=lambda sessao, st: self.gravados.append((sessao, st)),
        )

    def test_primeiro_ciclo_nao_alerta(self):
        # primeira leitura só ancora o estado — ainda não sabíamos nada
        eventos = self._rodar({"STK-1": "WORKING", "STK-ADM": "FAILED"})
        self.assertEqual(eventos, [])
        self.assertEqual(self.enviados, [])

    def test_queda_dispara_um_unico_alerta(self):
        self._rodar({"STK-ADM": "WORKING"})           # ancorou WORKING
        eventos = self._rodar({"STK-ADM": "FAILED"})  # caiu
        self.assertEqual(len(eventos), 1)
        self.assertEqual(len(self.enviados), 1)
        self.assertIn("STK-ADM", self.enviados[0])
        self.assertIn("FAILED", self.enviados[0])

    def test_repetir_o_estado_nao_vira_spam(self):
        self._rodar({"STK-ADM": "WORKING"})
        self._rodar({"STK-ADM": "FAILED"})
        self._rodar({"STK-ADM": "FAILED"})
        self._rodar({"STK-ADM": "FAILED"})
        self.assertEqual(len(self.enviados), 1)   # só a transição

    def test_queda_e_volta_geram_dois_alertas(self):
        self._rodar({"STK-2": "WORKING"})
        self._rodar({"STK-2": "FAILED"})   # caiu
        self._rodar({"STK-2": "WORKING"})  # voltou (sem alerta de volta)
        self._rodar({"STK-2": "FAILED"})   # caiu de novo
        self.assertEqual(len(self.enviados), 2)

    def test_volta_para_working_nao_alerta(self):
        self._rodar({"STK-3": "FAILED"})
        self._rodar({"STK-3": "WORKING"})
        self.assertEqual(self.enviados, [])

    def test_grava_historico_para_diagnostico(self):
        self._rodar({"STK-1": "WORKING"})
        self._rodar({"STK-1": "FAILED"})
        # histórico registra TUDO (não só transições) — é o que permite
        # responder "por que caiu com frequência" na próxima vez
        self.assertIn(("STK-1", "FAILED"), self.gravados)

    def test_aviso_menciona_o_que_fazer(self):
        self._rodar({"STK-ADM": "WORKING"})
        self._rodar({"STK-ADM": "SCAN_QR_CODE"})
        msg = self.enviados[0].lower()
        self.assertIn("qr", msg)


class TestAgendamentoFase1(unittest.TestCase):
    """AGENDAMENTO FASE 1 (09/12) — promoção de disparos 'agendada' vencidos."""

    AGORA = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)

    def _disparo(self, **kw):
        base = {"id": "d-1", "name": "Teste", "status": "agendada",
                "agendado_para": "2026-12-10T11:00:00+00:00"}
        base.update(kw)
        return base

    def test_vencido_e_agendada(self):
        self.assertTrue(w.disparo_agendado_vencido(self._disparo(), self.AGORA))

    def test_formato_z_tambem_vence(self):
        d = self._disparo(agendado_para="2026-12-10T11:00:00Z")
        self.assertTrue(w.disparo_agendado_vencido(d, self.AGORA))

    def test_no_horario_exato_promove(self):
        d = self._disparo(agendado_para="2026-12-10T12:00:00+00:00")
        self.assertTrue(w.disparo_agendado_vencido(d, self.AGORA))

    def test_futuro_nao_vence(self):
        d = self._disparo(agendado_para="2026-12-10T13:00:00+00:00")
        self.assertFalse(w.disparo_agendado_vencido(d, self.AGORA))

    def test_sem_data_nao_vence(self):
        self.assertFalse(w.disparo_agendado_vencido(self._disparo(agendado_para=None), self.AGORA))
        self.assertFalse(w.disparo_agendado_vencido({"id": "x", "status": "agendada"}, self.AGORA))

    def test_outro_status_nao_vence(self):
        self.assertFalse(w.disparo_agendado_vencido(self._disparo(status="rascunho"), self.AGORA))

    def test_promove_so_os_vencidos(self):
        disparos = [
            self._disparo(id="vencido"),
            self._disparo(id="futuro", agendado_para="2026-12-11T12:00:00+00:00"),
            self._disparo(id="rascunho", status="rascunho"),
        ]
        chamados = []
        out = w.promover_agendadas(
            agora=self.AGORA,
            buscar=lambda: disparos,
            promover=lambda cid: chamados.append(cid) or True,
        )
        self.assertEqual(out, ["vencido"])
        self.assertEqual(chamados, ["vencido"])

    def test_claim_recusado_nao_conta_como_promovido(self):
        out = w.promover_agendadas(
            agora=self.AGORA,
            buscar=lambda: [self._disparo()],
            promover=lambda cid: False,
        )
        self.assertEqual(out, [])

    def test_erro_na_busca_nao_lanca(self):
        def busca_ruim():
            raise RuntimeError("rede caiu")
        self.assertEqual(w.promover_agendadas(agora=self.AGORA, buscar=busca_ruim), [])


class TestWahaMessageIdFase4(unittest.TestCase):
    """Fase 4 (09/12): o worker grava disparo_logs.waha_message_id com o id
    da resposta do WAHA — é o que liga o log aos eventos message.ack do
    webhook (Entregues/Lidos). Pré-migration (coluna inexistente) o log
    grava SEM o id, nunca perde o registro do envio."""

    def test_extrai_id_do_topo_da_resposta(self):
        body = {"id": "true_5562999990000@c.us_4CC5EDD64BC22EBA6D639F2AF571346C",
                "timestamp": 1790419552}
        self.assertEqual(w.extrair_message_id(body),
                         "true_5562999990000@c.us_4CC5EDD64BC22EBA6D639F2AF571346C")

    def test_extrai_id_aninhado(self):
        self.assertEqual(w.extrair_message_id({"message": {"id": "m2"}}), "m2")
        self.assertEqual(w.extrair_message_id({"data": {"id": "m3"}}), "m3")

    def test_sem_id_reconhecivel_devolve_none(self):
        self.assertIsNone(w.extrair_message_id({}))
        self.assertIsNone(w.extrair_message_id(None))
        self.assertIsNone(w.extrair_message_id("texto"))
        self.assertIsNone(w.extrair_message_id({"id": ""}))
        self.assertIsNone(w.extrair_message_id({"id": 123}))

    def test_registrar_log_com_id_inclui_o_campo(self):
        chamadas = []
        def fake_rest(method, table, query="", payload=None):
            chamadas.append(payload)
            return 201, [payload]
        with mock.patch.object(w, "supabase_rest", side_effect=fake_rest):
            w.registrar_log("c1", "62999990000", 0, "text", True,
                            waha_message_id="msg-1")
        self.assertEqual(len(chamadas), 1)
        self.assertEqual(chamadas[0]["waha_message_id"], "msg-1")
        self.assertEqual(chamadas[0]["status"], "ok")

    def test_registrar_log_pre_migration_regrava_sem_o_id(self):
        chamadas = []
        def fake_rest(method, table, query="", payload=None):
            chamadas.append(payload)
            if "waha_message_id" in (payload or {}):
                return 400, {"code": "PGRST204",
                             "message": "column waha_message_id does not exist"}
            return 201, [payload]
        with mock.patch.object(w, "supabase_rest", side_effect=fake_rest):
            w.registrar_log("c1", "62999990000", 0, "text", True,
                            waha_message_id="msg-1")
        self.assertEqual(len(chamadas), 2, "tentou com o id e regravou sem ele")
        self.assertNotIn("waha_message_id", chamadas[1])
        self.assertEqual(chamadas[1]["campaign_id"], "c1")

    def test_registrar_log_sem_id_comportamento_inalterado(self):
        chamadas = []
        def fake_rest(method, table, query="", payload=None):
            chamadas.append(payload)
            return 201, [payload]
        with mock.patch.object(w, "supabase_rest", side_effect=fake_rest):
            w.registrar_log("c1", "62999990000", 0, "check", False, "detalhe")
        self.assertEqual(len(chamadas), 1)
        self.assertNotIn("waha_message_id", chamadas[0])
        self.assertEqual(chamadas[0]["status"], "err")

    def test_processar_campanha_passa_o_id_ao_log_de_envio(self):
        logs = []
        def fake_log(cid, phone, idx, tipo, ok, detail=None, waha_message_id=None):
            logs.append({"tipo": tipo, "ok": ok, "mid": waha_message_id})
        def fake_passo(endpoint, payload, chat_id):
            return 200, {"id": "id-da-resposta"}, chat_id
        campanha = {
            "id": "c-f4", "name": "Teste F4", "instancia": "STK-1",
            "numbers": ["62999990000"],
            "fluxo_mensagens": [{"type": "text", "content": "Oi"}],
        }
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_contato",
                               return_value=("5562999990000@c.us", None)), \
             mock.patch.object(w, "registrar_log", side_effect=fake_log), \
             mock.patch.object(w, "atualizar_contadores"), \
             mock.patch.object(w, "enviar_passo", side_effect=fake_passo):
            w.processar_campanha(campanha)
        envios = [l for l in logs if l["tipo"] == "text"]
        self.assertEqual(len(envios), 1)
        self.assertEqual(envios[0]["mid"], "id-da-resposta")


class TestRitmoDiario(unittest.TestCase):
    """AGENDAMENTO FASE 2 (09/12) — ritmo diário: a campanha com
    `por_dia` envia N por dia, para SEM mudar o status ao bater a
    cota e retoma no dia seguinte; o teto da sessão no dia soma
    todas as campanhas da mesma sessão."""

    def tearDown(self):
        w._RITMO_ESPERA_ATE.clear()

    # ── janela do dia (America/Sao_Paulo = UTC-3) ────────────────────
    def test_janela_dia_sp(self):
        # 02:30Z = 23:30 do dia anterior em SP
        ini, fim = w.janela_dia_sp(datetime(2026, 12, 10, 2, 30,
                                            tzinfo=timezone.utc))
        self.assertEqual(ini, "2026-12-09T03:00:00.000000Z")
        self.assertEqual(fim, "2026-12-10T03:00:00.000000Z")
        # 15:00Z = 12:00 em SP (mesmo dia civil)
        ini, fim = w.janela_dia_sp(datetime(2026, 12, 10, 15, 0,
                                            tzinfo=timezone.utc))
        self.assertEqual(ini, "2026-12-10T03:00:00.000000Z")
        self.assertEqual(fim, "2026-12-11T03:00:00.000000Z")
        self.assertNotIn("+", ini)

    # ── contagem a partir dos logs ───────────────────────────────────
    def _log(self, cid, fone, tipo, status):
        return {"campaign_id": cid, "contact_phone": fone,
                "step_type": tipo, "status": status}

    def test_contar_contatos_enviados(self):
        logs = [
            # contato 1: texto+imagem ok -> enviado
            self._log("c1", "111", "text", "ok"),
            self._log("c1", "111", "image", "ok"),
            # contato 2: texto ok, imagem err -> NAO enviado (failed)
            self._log("c1", "222", "text", "ok"),
            self._log("c1", "222", "image", "err"),
            # contato 3: so o check (sem WhatsApp) -> nao conta
            self._log("c1", "333", "check", "err"),
            # outra campanha nao entra no filtro
            self._log("c2", "444", "text", "ok"),
        ]
        self.assertEqual(w.contar_contatos_enviados(logs, "c1"), 1)
        self.assertEqual(w.contar_contatos_enviados(logs), 2)
        self.assertEqual(w.contar_contatos_enviados([], "c1"), 0)
        self.assertEqual(w.contar_contatos_enviados(None, "c1"), 0)

    # ── orçamento: os dois tetos ─────────────────────────────────────
    def _rest_ids(self, method, table, query="", payload=None):
        if table == "bulk_campaigns":
            return 200, [{"id": "c-a"}, {"id": "c-b"}]
        return 200, []

    def test_orcamento_teto_da_sessao_soma_as_campanhas(self):
        logs = [
            self._log("c-a", "111", "text", "ok"),
            self._log("c-b", "222", "text", "ok"),
            self._log("c-b", "333", "text", "ok"),
        ]
        orc = w.orcamento_ritmo(
            {"id": "c-a", "por_dia": 10}, "STK-1",
            rest=self._rest_ids,
            buscar_logs=lambda agora=None, rest=None: logs,
            teto_sessao_dia=40)
        self.assertEqual(orc["enviados_campanha"], 1)
        self.assertEqual(orc["enviados_sessao"], 3)
        self.assertEqual(orc["restante_campanha"], 9)
        self.assertEqual(orc["restante_sessao"], 37)
        self.assertEqual(orc["restante"], 9)

    def test_orcamento_teto_da_sessao_pode_ser_o_limitante(self):
        orc = w.orcamento_ritmo(
            {"id": "c-a", "por_dia": 100}, "STK-1",
            rest=self._rest_ids,
            buscar_logs=lambda agora=None, rest=None: [],
            teto_sessao_dia=40)
        self.assertEqual(orc["restante"], 40)

    def test_orcamento_contagem_falhou_devolve_none(self):
        orc = w.orcamento_ritmo(
            {"id": "c-a", "por_dia": 10}, "STK-1",
            rest=self._rest_ids,
            buscar_logs=lambda agora=None, rest=None: None)
        self.assertIsNone(orc)

    # ── processo: para na cota e retoma no dia seguinte ──────────────
    def _campanha(self, cid, numeros, por_dia=None, sent=0):
        c = {
            "id": cid, "name": "Teste Ritmo", "instancia": "STK-1",
            "numbers": numeros, "sent": sent, "failed": 0,
            "fluxo_mensagens": [{"type": "text", "content": "Oi"}],
        }
        if por_dia is not None:
            c["por_dia"] = por_dia
        return c

    def _rodar(self, campanha, tentativas, contadores, logs_retorno):
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_nome", return_value=""), \
             mock.patch.object(w, "resolver_contato",
                               side_effect=lambda chat_id, session: (chat_id, None)), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores",
                               side_effect=lambda *a, **k: contadores.append((a, k))), \
             mock.patch.object(w, "enviar_passo",
                               side_effect=lambda e, p, c: (tentativas.append(p["chatId"]), (200, {"id": "m"}, c))[1]), \
             mock.patch.object(w, "buscar_logs_envio_do_dia",
                               side_effect=lambda agora=None, rest=None: logs_retorno), \
             mock.patch.object(w, "ids_campanhas_da_sessao",
                               return_value=[campanha["id"]]), \
             mock.patch.object(w.time, "sleep", lambda s: None):
            w.processar_campanha(campanha)

    def test_para_na_cota_do_dia_e_retoma_no_dia_seguinte(self):
        numeros = ["62999990000", "62999990001", "62999990002", "62999990003"]
        tentativas, contadores = [], []
        # Dia 1: cota 2, nada enviado ainda -> envia 2 e PARA, sem
        # mudar o status (nada de paused/completed/failed).
        self._rodar(self._campanha("c-ritmo", numeros, por_dia=2),
                    tentativas, contadores, logs_retorno=[])
        self.assertEqual(len(tentativas), 2)
        status_marcados = [k.get("status") for _a, k in contadores]
        self.assertNotIn("paused", status_marcados)
        self.assertNotIn("completed", status_marcados)
        self.assertNotIn("failed", status_marcados)

        # Dia 2: a campanha volta com sent=2 (offset retoma daí), a
        # janela do dia zerou -> envia os 2 restantes e COMPLETA.
        w._RITMO_ESPERA_ATE.clear()
        tentativas2, contadores2 = [], []
        self._rodar(self._campanha("c-ritmo", numeros, por_dia=2, sent=2),
                    tentativas2, contadores2, logs_retorno=[])
        self.assertEqual(len(tentativas2), 2)
        self.assertEqual(len(tentativas) + len(tentativas2), 4)
        status_finais = [k.get("status") for _a, k in contadores2]
        self.assertIn("completed", status_finais)

    def test_cota_ja_batida_no_inicio_nao_envia_nada(self):
        # Os logs de hoje já mostram a cota cheia (ex.: worker
        # reiniciou no meio do dia): nem o primeiro contato sai.
        logs = [self._log("c-ritmo", "62999990000", "text", "ok"),
                self._log("c-ritmo", "62999990001", "text", "ok")]
        tentativas, contadores = [], []
        self._rodar(self._campanha("c-ritmo",
                                   ["62999990002", "62999990003"], por_dia=2),
                    tentativas, contadores, logs_retorno=logs)
        self.assertEqual(tentativas, [])

    def test_contagem_indisponivel_nao_envia(self):
        tentativas, contadores = [], []
        self._rodar(self._campanha("c-ritmo", ["62999990000"], por_dia=5),
                    tentativas, contadores, logs_retorno=None)
        self.assertEqual(tentativas, [])

    # ── processo: teto da sessão compartilhado ───────────────────────
    def test_teto_da_sessao_compartilhado_entre_duas_campanhas(self):
        logs_do_dia = []

        def fake_log(cid, phone, idx, tipo, ok, detail=None,
                     waha_message_id=None):
            if tipo != "check":
                logs_do_dia.append({
                    "campaign_id": cid, "contact_phone": phone,
                    "step_type": tipo, "status": "ok" if ok else "err"})

        tentativas = []

        def rodar(campanha):
            with mock.patch.object(w, "reclamar_campanha", return_value=True), \
                 mock.patch.object(w, "status_atual", return_value="running"), \
                 mock.patch.object(w, "status_sessao", return_value="WORKING"), \
                 mock.patch.object(w, "resolver_nome", return_value=""), \
                 mock.patch.object(w, "resolver_contato",
                                   side_effect=lambda chat_id, session: (chat_id, None)), \
                 mock.patch.object(w, "registrar_log", side_effect=fake_log), \
                 mock.patch.object(w, "atualizar_contadores"), \
                 mock.patch.object(w, "enviar_passo",
                                   side_effect=lambda e, p, c: (tentativas.append(p["chatId"]), (200, {"id": "m"}, c))[1]), \
                 mock.patch.object(w, "buscar_logs_envio_do_dia",
                                   side_effect=lambda agora=None, rest=None: list(logs_do_dia)), \
                 mock.patch.object(w, "ids_campanhas_da_sessao",
                                   return_value=["c-a", "c-b"]), \
                 mock.patch.object(w, "LIMITE_SESSAO_DIA", 3), \
                 mock.patch.object(w.time, "sleep", lambda s: None):
                w.processar_campanha(campanha)

        nums = ["62999990000", "62999990001", "62999990002",
                "62999990003", "62999990004"]
        rodar(self._campanha("c-a", nums, por_dia=10))
        self.assertEqual(len(tentativas), 3,
                         "a campanha A para no teto da sessao (3/dia)")
        rodar(self._campanha("c-b", nums, por_dia=10))
        self.assertEqual(len(tentativas), 3,
                         "a campanha B nao envia: a sessao ja bateu o teto")

    # ── sem por_dia: comportamento de hoje, intacto ──────────────────
    def test_sem_por_dia_segue_o_limite_vitalicio_e_pausa(self):
        tentativas, contadores = [], []
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_nome", return_value=""), \
             mock.patch.object(w, "resolver_contato",
                               side_effect=lambda chat_id, session: (chat_id, None)), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores",
                               side_effect=lambda *a, **k: contadores.append((a, k))), \
             mock.patch.object(w, "enviar_passo",
                               side_effect=lambda e, p, c: (tentativas.append(p["chatId"]), (200, {"id": "m"}, c))[1]), \
             mock.patch.object(w, "orcamento_ritmo",
                               side_effect=AssertionError("sem ritmo nao consulta orcamento")), \
             mock.patch.object(w, "LIMITE_SESSAO", 2), \
             mock.patch.object(w.time, "sleep", lambda s: None):
            w.processar_campanha(self._campanha(
                "c-sem-ritmo",
                ["62999990000", "62999990001", "62999990002", "62999990003"]))
        self.assertEqual(len(tentativas), 2)
        status_marcados = [k.get("status") for _a, k in contadores]
        self.assertIn("paused", status_marcados,
                      "sem ritmo, bater o LIMITE_SESSAO continua pausando")
class _AgoraFixo(datetime):
    """datetime com `now()` congelado — os testes de janela controlam
    o relógio sem depender da hora real da máquina."""
    instante = None

    @classmethod
    def now(cls, tz=None):
        if cls.instante is None:
            return super().now(tz)
        if tz is None:
            return cls.instante.replace(tzinfo=None)
        return cls.instante.astimezone(tz)


class TestJanelaEnvio(unittest.TestCase):
    """AGENDAMENTO FASE 3 (10/12) — janela de horário de envio: a
    campanha com `janela_inicio`/`janela_fim` (migration 112) só envia
    dentro da janela (hora de America/Sao_Paulo); fora dela o worker
    aguarda SEM enviar e SEM mudar o status. Sem janela, o
    comportamento é o de hoje. Janela + ritmo: a cota do dia só anda
    dentro da janela."""

    # 15:00Z = 12:00 em SP — dentro da janela 08:00–18:00 e fora da
    # janela 19:00–21:00 usadas nos testes de processo.
    MEIO_DIA_SP = datetime(2026, 12, 10, 15, 0, tzinfo=timezone.utc)

    def tearDown(self):
        w._RITMO_ESPERA_ATE.clear()
        _AgoraFixo.instante = None

    # ── parse e validação da janela ──────────────────────────────────
    def test_janela_envio_parse(self):
        self.assertEqual(
            w.janela_envio({"janela_inicio": "08:00", "janela_fim": "18:00"}),
            (480, 1080))
        # o Postgres devolve a coluna time com segundos
        self.assertEqual(
            w.janela_envio({"janela_inicio": "08:00:00",
                            "janela_fim": "18:00:00"}),
            (480, 1080))
        # sem colunas / valores ruins / fim <= início -> sem janela
        self.assertIsNone(w.janela_envio({}))
        self.assertIsNone(w.janela_envio({"janela_inicio": "08:00"}))
        self.assertIsNone(w.janela_envio({"janela_inicio": "25:00",
                                          "janela_fim": "26:00"}))
        self.assertIsNone(w.janela_envio({"janela_inicio": "x",
                                          "janela_fim": "18:00"}))
        # virada de meia-noite não é suportada nesta versão
        self.assertIsNone(w.janela_envio({"janela_inicio": "22:00",
                                          "janela_fim": "06:00"}))
        self.assertIsNone(w.janela_envio({"janela_inicio": "08:00",
                                          "janela_fim": "08:00"}))

    def test_dentro_da_janela_envio(self):
        camp = {"janela_inicio": "08:00", "janela_fim": "18:00"}
        # 12:00 SP -> dentro
        self.assertTrue(w.dentro_da_janela_envio(camp, self.MEIO_DIA_SP))
        # 11:00Z = 08:00 SP -> início é inclusivo
        self.assertTrue(w.dentro_da_janela_envio(
            camp, datetime(2026, 12, 10, 11, 0, tzinfo=timezone.utc)))
        # 21:00Z = 18:00 SP -> fim é exclusivo
        self.assertFalse(w.dentro_da_janela_envio(
            camp, datetime(2026, 12, 10, 21, 0, tzinfo=timezone.utc)))
        # 02:00Z = 23:00 SP do dia anterior -> fora
        self.assertFalse(w.dentro_da_janela_envio(
            camp, datetime(2026, 12, 10, 2, 0, tzinfo=timezone.utc)))
        # sem janela (ou inválida): sempre dentro, a qualquer hora
        self.assertTrue(w.dentro_da_janela_envio({}, self.MEIO_DIA_SP))
        self.assertTrue(w.dentro_da_janela_envio(
            {"janela_inicio": "22:00", "janela_fim": "06:00"},
            self.MEIO_DIA_SP))

    # ── processo ─────────────────────────────────────────────────────
    def _campanha(self, cid, numeros, por_dia=None, janela=None, sent=0):
        c = {
            "id": cid, "name": "Teste Janela", "instancia": "STK-1",
            "numbers": numeros, "sent": sent, "failed": 0,
            "fluxo_mensagens": [{"type": "text", "content": "Oi"}],
        }
        if por_dia is not None:
            c["por_dia"] = por_dia
        if janela is not None:
            c["janela_inicio"], c["janela_fim"] = janela
        return c

    def _rodar(self, campanha, tentativas, contadores, logs_retorno=None):
        _AgoraFixo.instante = self.MEIO_DIA_SP
        with mock.patch.object(w, "datetime", _AgoraFixo), \
             mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "resolver_nome", return_value=""), \
             mock.patch.object(w, "resolver_contato",
                               side_effect=lambda chat_id, session: (chat_id, None)), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores",
                               side_effect=lambda *a, **k: contadores.append((a, k))), \
             mock.patch.object(w, "enviar_passo",
                               side_effect=lambda e, p, c: (tentativas.append(p["chatId"]), (200, {"id": "m"}, c))[1]), \
             mock.patch.object(w, "buscar_logs_envio_do_dia",
                               side_effect=lambda agora=None, rest=None: logs_retorno), \
             mock.patch.object(w, "ids_campanhas_da_sessao",
                               return_value=[campanha["id"]]), \
             mock.patch.object(w.time, "sleep", lambda s: None):
            w.processar_campanha(campanha)

    def test_dentro_da_janela_envia_normal(self):
        tentativas, contadores = [], []
        self._rodar(
            self._campanha("c-jan-dentro",
                           ["62999990000", "62999990001", "62999990002"],
                           janela=("08:00", "18:00")),
            tentativas, contadores)
        self.assertEqual(len(tentativas), 3)
        status_marcados = [k.get("status") for _a, k in contadores]
        self.assertIn("completed", status_marcados)

    def test_fora_da_janela_nao_envia_nem_muda_status(self):
        tentativas, contadores = [], []
        self._rodar(
            self._campanha("c-jan-fora",
                           ["62999990000", "62999990001"],
                           janela=("19:00", "21:00")),
            tentativas, contadores)
        self.assertEqual(tentativas, [])
        # nenhum contador/status foi tocado: a campanha segue 'running'
        # no banco, exatamente como estava.
        self.assertEqual(contadores, [])

    def test_janela_e_ritmo_dentro_da_janela_respeita_a_cota(self):
        # 12:00 SP está dentro da janela; a cota do dia (2) manda parar
        # depois de 2 envios, sem concluir nem pausar a campanha.
        tentativas, contadores = [], []
        self._rodar(
            self._campanha("c-jan-ritmo",
                           ["62999990000", "62999990001",
                            "62999990002", "62999990003"],
                           por_dia=2, janela=("08:00", "18:00")),
            tentativas, contadores, logs_retorno=[])
        self.assertEqual(len(tentativas), 2)
        status_marcados = [k.get("status") for _a, k in contadores]
        self.assertNotIn("completed", status_marcados)
        self.assertNotIn("paused", status_marcados)
        self.assertNotIn("failed", status_marcados)

    def test_janela_e_ritmo_fora_da_janela_nao_envia_mesmo_com_cota(self):
        # orçamento do dia sobrando (logs vazios, por_dia=5), mas a
        # janela está fechada ao meio-dia: nada sai.
        tentativas, contadores = [], []
        self._rodar(
            self._campanha("c-jan-ritmo-fora",
                           ["62999990000", "62999990001"],
                           por_dia=5, janela=("19:00", "21:00")),
            tentativas, contadores, logs_retorno=[])
        self.assertEqual(tentativas, [])
        self.assertEqual(contadores, [])

    def test_sem_janela_comportamento_inalterado(self):
        # Campanha sem as colunas da janela (pré-migration ou janela
        # desligada): envia tudo e conclui, como sempre foi.
        tentativas, contadores = [], []
        self._rodar(
            self._campanha("c-sem-janela",
                           ["62999990000", "62999990001"]),
            tentativas, contadores)
        self.assertEqual(len(tentativas), 2)
        status_marcados = [k.get("status") for _a, k in contadores]
        self.assertIn("completed", status_marcados)


# ─── ATENDIMENTO AUTOMÁTICO — FASE 1 (12/12) ─────────────────────────

class _RestFalsoAtendimento:
    """REST falso com estado, só para as tabelas do atendimento.

    Interpreta as queries que registrar_atendimento_disparo emite:
    find exato por telefone_cliente=eq., fallback por status/instancia,
    clientes por ilike (o casamento fino é em Python, no worker),
    mensagens por atendimento_id e os POSTs de criação.
    """

    def __init__(self):
        self.atendimentos = []
        self.mensagens = []
        self.clientes = []
        self.posts = []  # (tabela, payload) — para asserções
        self.patches = []  # (query, payload) — carimbo do selo (Fase 2)
        self.sem_migration_113 = False
        self.explodir = False
        self.falhar_patch = False
        self.explodir_patch = False
        self._seq = 0

    def _novo_id(self, prefixo):
        self._seq += 1
        return f"{prefixo}-{self._seq}"

    @staticmethod
    def _eq(query, campo):
        for parte in query.lstrip("?").split("&"):
            if parte.startswith(f"{campo}=eq."):
                import urllib.parse as up
                return up.unquote(parte[len(campo) + 4:])
        return None

    def __call__(self, method, table, query="", payload=None):
        if self.explodir:
            raise RuntimeError("rede caiu de mentira")
        if method == "GET" and table == "atendimentos":
            tel = self._eq(query, "telefone_cliente")
            inst = self._eq(query, "instancia")
            rows = [a for a in self.atendimentos if a.get("status") == "aberto"]
            if tel is not None:
                rows = [a for a in rows if a.get("telefone_cliente") == tel]
            if inst is not None:
                rows = [a for a in rows if a.get("instancia") == inst]
            return 200, rows
        if method == "GET" and table == "clientes":
            return 200, list(self.clientes)
        if method == "GET" and table == "atendimento_mensagens":
            # Pré-113: selecionar a coluna origem é erro do PostgREST —
            # é o sinal para o worker cair na consulta simples (Fase 2).
            if self.sem_migration_113 and "origem" in query:
                return 400, {"message": "column atendimento_mensagens.origem does not exist"}
            aid = self._eq(query, "atendimento_id")
            return 200, [m for m in self.mensagens
                         if m.get("atendimento_id") == aid]
        if method == "PATCH" and table == "atendimento_mensagens":
            self.patches.append((query, payload))
            if self.explodir_patch:
                raise RuntimeError("PATCH explodiu de mentira")
            if self.falhar_patch:
                return 500, {"message": "erro de mentira no PATCH"}
            alvo = self._eq(query, "id")
            for m in self.mensagens:
                if m.get("id") == alvo:
                    m.update(payload or {})
                    return 200, [m]
            return 200, []
        if method == "POST" and table == "atendimentos":
            row = dict(payload)
            row["id"] = self._novo_id("atd")
            self.atendimentos.append(row)
            self.posts.append((table, payload))
            return 201, [row]
        if method == "POST" and table == "atendimento_mensagens":
            rows = payload if isinstance(payload, list) else [payload]
            if self.sem_migration_113 and any("origem" in r for r in rows):
                return 400, {"message": "column origem does not exist"}
            gravadas = []
            for r in rows:
                row = dict(r)
                row["id"] = self._novo_id("msg")
                self.mensagens.append(row)
                gravadas.append(row)
            self.posts.append((table, payload))
            return 201, gravadas
        return 200, []


def _enviados_exemplo():
    return [
        {"tipo": "text", "texto": "Olá Maria, tudo bem?",
         "waha_message_id": "mid-texto"},
        {"tipo": "image", "url": "https://storage.exemplo/foto.jpg",
         "filename": "foto.jpg", "waha_message_id": "mid-img"},
        {"tipo": "audio", "url": "https://storage.exemplo/audio.mp3",
         "filename": "audio.mp3", "waha_message_id": "mid-aud"},
        {"tipo": "video", "url": "https://storage.exemplo/video.mp4",
         "filename": "video.mp4", "waha_message_id": "mid-vid"},
    ]


class TestAtendimentoAutomaticoFase1(unittest.TestCase):
    """Desenho do Atendimento automático, decisões do João de 12/12:
    nasce SÓ no sucesso; fio por telefone+sessão; selo da campanha;
    mídia por referência; sessões STK-1/2/3/ADM; erro não derruba."""

    CAMPANHA = {"id": "camp-1", "name": "GD teste"}

    def test_normalizacao_telefone_regra_do_comprimento(self):
        # lib/telefone.ts (telefoneInternacional): <=11 prefixa 55; 12+ mantém
        self.assertEqual(w.telefone_atendimento("62999990000"), "5562999990000")
        self.assertEqual(w.telefone_atendimento("5562999990000"), "5562999990000")
        self.assertEqual(w.telefone_atendimento("(62) 99999-0000"), "5562999990000")
        # DDD 55 (Santa Maria): 10 dígitos = nacional → ganha o DDI
        self.assertEqual(w.telefone_atendimento("5599998888"), "555599998888")
        self.assertEqual(w.telefone_atendimento(""), "")

    def test_sucesso_cria_atendimento_e_mensagens_com_selo(self):
        rest = _RestFalsoAtendimento()
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo(), rest=rest)
        self.assertTrue(ok)
        # atendimento nasceu pelo telefone NORMALIZADO, na sessão do disparo
        self.assertEqual(len(rest.atendimentos), 1)
        atd = rest.atendimentos[0]
        self.assertEqual(atd["telefone_cliente"], "5562999990000")
        self.assertEqual(atd["instancia"], "STK-1")
        self.assertEqual(atd["status"], "aberto")
        self.assertEqual(atd["canal"], "whatsapp")
        # 4 passos viraram 4 mensagens, na ordem, com o selo da campanha
        self.assertEqual(len(rest.mensagens), 4)
        texto, imagem, audio, video = rest.mensagens
        for m in rest.mensagens:
            self.assertEqual(m["remetente"], "vendedor")
            self.assertEqual(m["origem"], "disparo")
            self.assertEqual(m["campaign_id"], "camp-1")
            self.assertEqual(m["atendimento_id"], atd["id"])
        self.assertEqual(texto["conteudo"], "Olá Maria, tudo bem?")
        self.assertEqual(texto["whatsapp_message_id"], "mid-texto")
        self.assertIsNone(texto["media_url"])
        # mídia: placeholder de conteúdo + REFERÊNCIA (url), nunca cópia
        self.assertEqual(imagem["conteudo"], "[image]")
        self.assertEqual(imagem["media_type"], "image")
        self.assertEqual(imagem["media_url"], "https://storage.exemplo/foto.jpg")
        self.assertEqual(audio["media_type"], "audio")
        self.assertEqual(audio["media_url"], "https://storage.exemplo/audio.mp3")
        self.assertEqual(video["media_type"], "video")
        self.assertEqual(video["media_url"], "https://storage.exemplo/video.mp4")
        # nenhum passo carrega base64/arquivo embutido nas mensagens
        for _tabela, payload in rest.posts:
            self.assertNotIn("base64", str(payload))
            self.assertNotIn("data:", str(payload))

    def test_reusa_atendimento_aberto_existente(self):
        rest = _RestFalsoAtendimento()
        rest.atendimentos.append({
            "id": "atd-existente", "telefone_cliente": "5562999990000",
            "instancia": "STK-1", "status": "aberto",
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "(62) 99999-0000", "Maria",
            _enviados_exemplo()[:1], rest=rest)
        self.assertTrue(ok)
        # find-or-create: NÃO criou outro atendimento
        self.assertEqual(len(rest.atendimentos), 1)
        self.assertEqual(rest.mensagens[0]["atendimento_id"], "atd-existente")

    def test_fallback_ultimos_8_digitos(self):
        # fio gravado sem o 55 (formato antigo) é achado pelo sufixo
        rest = _RestFalsoAtendimento()
        rest.atendimentos.append({
            "id": "atd-antigo", "telefone_cliente": "62999990000",
            "instancia": "STK-2", "status": "aberto",
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-2", "5562999990000", "",
            _enviados_exemplo()[:1], rest=rest)
        self.assertTrue(ok)
        self.assertEqual(len(rest.atendimentos), 1)
        self.assertEqual(rest.mensagens[0]["atendimento_id"], "atd-antigo")

    def test_vincula_cliente_e_vendedor_ao_nascer(self):
        rest = _RestFalsoAtendimento()
        rest.clientes.append({
            "id": "cli-1", "vendedor_responsavel_id": "vend-9",
            "nome_razao_social": "Maria Silva",
            "telefone": "(62) 99999-0000", "celular": None,
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "5562999990000", "",
            _enviados_exemplo()[:1], rest=rest)
        self.assertTrue(ok)
        atd = rest.atendimentos[0]
        self.assertEqual(atd["cliente_id"], "cli-1")
        self.assertEqual(atd["vendedor_id"], "vend-9")
        self.assertEqual(atd["nome_cliente"], "Maria Silva")
        self.assertEqual(atd["prioridade"], "normal")

    def test_sessao_fora_da_lista_nao_gera(self):
        rest = _RestFalsoAtendimento()
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "SALAO_1", "62999990000", "Maria",
            _enviados_exemplo(), rest=rest)
        self.assertFalse(ok)
        self.assertEqual(rest.atendimentos, [])
        self.assertEqual(rest.mensagens, [])

    def test_dedup_nao_duplica_mensagem_ja_gravada(self):
        rest = _RestFalsoAtendimento()
        rest.atendimentos.append({
            "id": "atd-1", "telefone_cliente": "5562999990000",
            "instancia": "STK-1", "status": "aberto",
        })
        # o eco do webhook já gravou o passo de texto com o mesmo id
        rest.mensagens.append({
            "id": "msg-eco", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-texto", "conteudo": "Olá Maria, tudo bem?",
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:2], rest=rest)
        self.assertTrue(ok)
        ids = [m["whatsapp_message_id"] for m in rest.mensagens]
        self.assertEqual(ids.count("mid-texto"), 1)
        self.assertIn("mid-img", ids)

    def test_sem_migration_113_regrava_sem_as_colunas_novas(self):
        rest = _RestFalsoAtendimento()
        rest.sem_migration_113 = True
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:1], rest=rest)
        self.assertTrue(ok)
        self.assertEqual(len(rest.mensagens), 1)
        self.assertNotIn("origem", rest.mensagens[0])
        self.assertNotIn("campaign_id", rest.mensagens[0])

    def test_erro_de_rede_nao_levanta(self):
        rest = _RestFalsoAtendimento()
        rest.explodir = True
        # não pode levantar: devolve False e o disparo segue
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo(), rest=rest)
        self.assertFalse(ok)

    def test_passo_de_midia_sem_url_grava_sem_referencia(self):
        # passo legado em base64: não há URL no Storage para referenciar
        rest = _RestFalsoAtendimento()
        enviados = [{"tipo": "image", "url": None, "filename": "imagem.jpg",
                     "waha_message_id": "mid-legado"}]
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "", enviados, rest=rest)
        self.assertTrue(ok)
        self.assertIsNone(rest.mensagens[0]["media_url"])
        self.assertEqual(rest.mensagens[0]["media_type"], "image")


class TestCarimboSeloFase2(unittest.TestCase):
    """FASE 2 (13/12) — carimbo do selo: quando o WEBHOOK grava o envio
    primeiro (origem='webhook'), o worker não duplica a mensagem, mas
    ATUALIZA a linha dele com origem='disparo' + campaign_id. O
    whatsapp_message_id idêntico é a prova de que é o mesmo envio."""

    CAMPANHA = {"id": "camp-1", "name": "GD teste"}

    def _rest_com_fio(self):
        rest = _RestFalsoAtendimento()
        rest.atendimentos.append({
            "id": "atd-1", "telefone_cliente": "5562999990000",
            "instancia": "STK-1", "status": "aberto",
        })
        return rest

    def test_carimbo_quando_webhook_gravou_primeiro(self):
        rest = self._rest_com_fio()
        # o webhook foi mais rápido: o texto já está no fio, sem o selo
        rest.mensagens.append({
            "id": "msg-webhook", "atendimento_id": "atd-1",
            "remetente": "vendedor", "conteudo": "Olá Maria, tudo bem?",
            "whatsapp_message_id": "mid-texto",
            "origem": "webhook", "campaign_id": None,
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:2], rest=rest)
        self.assertTrue(ok)
        # NENHUMA duplicata: texto (carimbado) + imagem (nova) = 2 linhas
        self.assertEqual(len(rest.mensagens), 2)
        texto = next(m for m in rest.mensagens
                     if m["whatsapp_message_id"] == "mid-texto")
        self.assertEqual(texto["id"], "msg-webhook")
        self.assertEqual(texto["origem"], "disparo")
        self.assertEqual(texto["campaign_id"], "camp-1")
        # o carimbo foi UM PATCH, mirando a linha do webhook
        self.assertEqual(len(rest.patches), 1)
        query, payload = rest.patches[0]
        self.assertIn("id=eq.msg-webhook", query)
        self.assertEqual(payload, {"origem": "disparo",
                                   "campaign_id": "camp-1"})
        # a imagem, que o webhook não tinha, nasceu já com o selo
        imagem = next(m for m in rest.mensagens
                      if m["whatsapp_message_id"] == "mid-img")
        self.assertEqual(imagem["origem"], "disparo")
        self.assertEqual(imagem["campaign_id"], "camp-1")

    def test_linha_ja_carimbada_fica_intocada(self):
        rest = self._rest_com_fio()
        rest.mensagens.append({
            "id": "msg-ja", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-texto",
            "origem": "disparo", "campaign_id": "camp-original",
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:1], rest=rest)
        self.assertTrue(ok)
        self.assertEqual(rest.patches, [])
        self.assertEqual(len(rest.mensagens), 1)
        self.assertEqual(rest.mensagens[0]["campaign_id"], "camp-original")

    def test_linhas_de_outra_origem_ficam_intocadas(self):
        rest = self._rest_com_fio()
        rest.mensagens.append({
            "id": "msg-manual", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-texto",
            "origem": "manual", "campaign_id": None,
        })
        rest.mensagens.append({
            "id": "msg-sistema", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-img",
            "origem": "sistema", "campaign_id": None,
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:2], rest=rest)
        self.assertTrue(ok)
        # nenhum PATCH, nenhuma duplicata, origens preservadas
        self.assertEqual(rest.patches, [])
        self.assertEqual(len(rest.mensagens), 2)
        origens = {m["id"]: m["origem"] for m in rest.mensagens}
        self.assertEqual(origens, {"msg-manual": "manual",
                                   "msg-sistema": "sistema"})

    def test_erro_no_patch_nao_levanta_nem_duplica(self):
        rest = self._rest_com_fio()
        rest.falhar_patch = True
        rest.mensagens.append({
            "id": "msg-webhook", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-texto",
            "origem": "webhook", "campaign_id": None,
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:1], rest=rest)
        # PATCH falhou (500): a função segue, devolve True (a conversa
        # está completa — só o selo não entrou) e nada duplicou
        self.assertTrue(ok)
        self.assertEqual(len(rest.patches), 1)
        self.assertEqual(len(rest.mensagens), 1)
        self.assertEqual(rest.mensagens[0]["origem"], "webhook")

    def test_explosao_no_patch_nao_levanta(self):
        rest = self._rest_com_fio()
        rest.explodir_patch = True
        rest.mensagens.append({
            "id": "msg-webhook", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-texto",
            "origem": "webhook", "campaign_id": None,
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:1], rest=rest)
        self.assertTrue(ok)
        self.assertEqual(len(rest.mensagens), 1)

    def test_pre_113_nao_tenta_carimbar(self):
        rest = self._rest_com_fio()
        rest.sem_migration_113 = True
        rest.mensagens.append({
            "id": "msg-webhook", "atendimento_id": "atd-1",
            "whatsapp_message_id": "mid-texto",
            "origem": "webhook", "campaign_id": None,
        })
        ok = w.registrar_atendimento_disparo(
            self.CAMPANHA, "STK-1", "62999990000", "Maria",
            _enviados_exemplo()[:2], rest=rest)
        self.assertTrue(ok)
        # sem a coluna origem, a consulta rica falha e o worker cai na
        # simples: dedup funciona, carimbo nem é tentado, sem erro
        self.assertEqual(rest.patches, [])
        ids = [m["whatsapp_message_id"] for m in rest.mensagens]
        self.assertEqual(ids.count("mid-texto"), 1)
        self.assertIn("mid-img", ids)


class TestProcessarCampanhaCarimboFase2(unittest.TestCase):
    """Integração: erro no PATCH do carimbo NÃO derruba o envio — a
    campanha fecha com o contato ok e a conversa sem duplicata."""

    def test_patch_falho_nao_derruba_o_envio(self):
        rest = _RestFalsoAtendimento()
        rest.falhar_patch = True
        rest.atendimentos.append({
            "id": "atd-1", "telefone_cliente": "5562999990000",
            "instancia": "STK-1", "status": "aberto",
        })
        # o webhook gravou o passo ANTES de o worker fechar o contato
        rest.mensagens.append({
            "id": "msg-webhook", "atendimento_id": "atd-1",
            "remetente": "vendedor", "conteudo": "Oi Maria",
            "whatsapp_message_id": "m-ok",
            "origem": "webhook", "campaign_id": None,
        })
        campanha = {
            "id": "c-carimbo", "name": "Teste", "instancia": "STK-1",
            "numbers": ["62999990000"],
            "fluxo_mensagens": [{"type": "text", "content": "Oi {{nome}}"}],
            "sent": 0, "failed": 0, "intervalo": 1, "intervalo_passos": 1,
        }

        def fake_passo(endpoint, payload, chat_id):
            return 200, {"id": "m-ok"}, chat_id

        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "resolver_contato",
                               side_effect=lambda chat, sess: (chat, True)), \
             mock.patch.object(w, "resolver_nome", return_value="Maria"), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores") as contadores, \
             mock.patch.object(w, "enviar_passo", side_effect=fake_passo), \
             mock.patch.object(w, "supabase_rest", rest):
            w.processar_campanha(campanha)

        # o envio contou ok normalmente…
        self.assertEqual(contadores.call_args[0][1:], (1, 0))
        # …o carimbo foi tentado (e falhou em silêncio)…
        self.assertEqual(len(rest.patches), 1)
        # …e a conversa ficou com UMA mensagem só, sem duplicata
        self.assertEqual(len(rest.mensagens), 1)


class TestProcessarCampanhaAtendimentoFase1(unittest.TestCase):
    """O nascimento é SÓ no sucesso — e erro na gravação não derruba o envio."""

    def _campanha(self):
        return {
            "id": "c-atd", "name": "Teste", "instancia": "STK-1",
            "numbers": ["62999990000", "62999990001"],
            "fluxo_mensagens": [{"type": "text", "content": "Oi {{nome}}"}],
            "sent": 0, "failed": 0, "intervalo": 1, "intervalo_passos": 1,
        }

    def _rodar(self, passo_side_effect, registrar):
        with mock.patch.object(w, "reclamar_campanha", return_value=True), \
             mock.patch.object(w, "status_sessao", return_value="WORKING"), \
             mock.patch.object(w, "status_atual", return_value="running"), \
             mock.patch.object(w, "resolver_contato",
                               side_effect=lambda chat, sess: (chat, True)), \
             mock.patch.object(w, "resolver_nome", return_value="Maria"), \
             mock.patch.object(w, "registrar_log"), \
             mock.patch.object(w, "atualizar_contadores") as contadores, \
             mock.patch.object(w, "enviar_passo", side_effect=passo_side_effect), \
             mock.patch.object(w, "registrar_atendimento_disparo",
                               side_effect=registrar) as reg:
            w.processar_campanha(self._campanha())
        return reg, contadores

    def test_so_o_contato_ok_vira_atendimento(self):
        def fake_passo(endpoint, payload, chat_id):
            if chat_id.startswith("5562999990000"):
                return 200, {"id": "m-ok"}, chat_id
            return 500, {"error": "boom"}, chat_id

        gravados = []
        reg, contadores = self._rodar(
            fake_passo, lambda *a, **k: gravados.append(a) or True)

        self.assertEqual(len(gravados), 1, "só o contato com sucesso grava")
        _camp, _sess, telefone, _nome, enviados = gravados[0]
        self.assertEqual(telefone, "62999990000")
        self.assertEqual(enviados[0]["texto"], "Oi Maria")
        self.assertEqual(enviados[0]["waha_message_id"], "m-ok")
        # o fechamento da campanha contou 1 ok e 1 falha normalmente
        self.assertEqual(contadores.call_args[0][1:], (1, 1))

    def test_erro_na_gravacao_nao_derruba_o_envio(self):
        def fake_passo(endpoint, payload, chat_id):
            return 200, {"id": "m-ok"}, chat_id

        def registrar_quebrado(*a, **k):
            raise RuntimeError("banco fora do ar")

        _reg, contadores = self._rodar(fake_passo, registrar_quebrado)
        # mesmo com a gravação explodindo, os dois contatos contam como ok
        self.assertEqual(contadores.call_args[0][1:], (2, 0))
