"use client";

/**
 * Aceite de convite (Equipes, Fase 1): o link do e-mail do Supabase
 * cai aqui (redirectTo do convite). A sessão do convite chega no hash
 * da URL e o cliente Supabase a reconhece sozinho; a pessoa define a
 * própria senha e entra no CRM já logada.
 */

import { Suspense, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, KeyRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

function AceitarConviteForm() {
  const router = useRouter();
  const [estado, setEstado] = useState<"verificando" | "pronto" | "invalido" | "ja_logado">(
    "verificando"
  );
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    let ativo = true;
    (async () => {
      // O token do convite vem no hash da URL. Sem ele, qualquer sessão
      // encontrada é a de quem JÁ estava logado neste navegador (ex.: o
      // admin testando o próprio convite) — oferecer "definir senha"
      // aí trocaria a senha da conta errada. Por isso a distinção.
      const hash = window.location.hash ?? "";
      const temTokenConvite = hash.includes("access_token") && hash.includes("type=invite");
      const temTokenRecuperacao =
        hash.includes("access_token") && hash.includes("type=recovery");
      // O cliente lê o #access_token automaticamente; dá um instante
      // para a sessão assentar antes de concluir que não há.
      for (let i = 0; i < 10; i++) {
        const { data } = await supabase.auth.getSession();
        if (!ativo) return;
        if (data.session) {
          setEmail(data.session.user.email ?? "");
          setEstado(temTokenConvite || temTokenRecuperacao ? "pronto" : "ja_logado");
          return;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      if (ativo) setEstado("invalido");
    })();
    return () => {
      ativo = false;
    };
  }, []);

  const definirSenha = async () => {
    setErro("");
    if (senha.length < 6) {
      setErro("A senha precisa de pelo menos 6 caracteres.");
      return;
    }
    if (senha !== confirmacao) {
      setErro("A confirmação não bate com a senha.");
      return;
    }
    setSalvando(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ "password": senha } as { password: string });
    if (error) {
      setErro(`Não consegui salvar a senha: ${error.message}`);
      setSalvando(false);
      return;
    }
    router.push("/");
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0a1628] p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[#3B64CF]" /> Bem-vindo(a) ao STK CRM
          </CardTitle>
          <CardDescription>
            {estado === "pronto"
              ? `Convite aceito para ${email}. Defina sua senha para entrar.`
              : estado === "ja_logado"
                ? `Você já está logado como ${email} neste navegador.`
                : "Verificando seu convite..."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {estado === "verificando" && (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="h-6 w-6 animate-spin text-[#3B64CF]" />
            </div>
          )}
          {estado === "invalido" && (
            <p className="text-sm text-red-500">
              Este link de convite é inválido ou já expirou. Peça para a gestão enviar um novo
              convite.
            </p>
          )}
          {estado === "ja_logado" && (
            <div className="space-y-3">
              <p className="text-sm text-slate-500">
                Esta página é para quem chega pelo link do convite, sem estar logado. Para testar
                um convite que você enviou, abra o link do e-mail numa{" "}
                <strong>janela anônima</strong> do navegador — é assim que a pessoa convidada vai
                recebê-lo.
              </p>
              <Button onClick={() => router.push("/")} className="w-full bg-[#3B64CF] hover:bg-[#3B64CF]/80">
                Ir para o CRM
              </Button>
            </div>
          )}
          {estado === "pronto" && (
            <>
              <div>
                <Label htmlFor="nova-senha">Nova senha</Label>
                <Input
                  id="nova-senha"
                  type="password"
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                />
              </div>
              <div>
                <Label htmlFor="confirma-senha">Confirmar senha</Label>
                <Input
                  id="confirma-senha"
                  type="password"
                  value={confirmacao}
                  onChange={(e) => setConfirmacao(e.target.value)}
                  placeholder="Repita a senha"
                />
              </div>
              {erro && <p className="text-sm text-red-500">{erro}</p>}
              <Button onClick={definirSenha} disabled={salvando} className="w-full bg-[#3B64CF] hover:bg-[#3B64CF]/80">
                {salvando ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Definir senha e entrar
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AceitarConvitePage() {
  return (
    <Suspense fallback={null}>
      <AceitarConviteForm />
    </Suspense>
  );
}
