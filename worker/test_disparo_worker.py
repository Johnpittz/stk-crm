#!/usr/bin/env python3
"""Testes unitários do worker de disparo WAHA (stdlib unittest, sem rede)."""

import sys
import os
import unittest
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
