import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { guardarArquivoFatura } from "@/lib/clientes/arquivo-fatura";
import {
  analisarFaturaGfatImagem,
  analisarFaturaGfatTexto,
  faturaGfatVazia,
} from "@/lib/gfat/fatura";

export const dynamic = "force-dynamic";

/**
 * Upload da fatura do cliente para a proposta AXS via portal.
 *
 *  POST /api/axs/fatura  (multipart: arquivo + cliente_id)
 *    → guarda no bucket privado `faturas-contas` e devolve o caminho;
 *      o form inclui `fatura_caminho`/`fatura_nome` no payload da fila
 *      e o worker baixa o arquivo para enviar ao portal da AXS.
 *
 * O portal aceita PDF/JPG/JPEG/PNG de até 5 MB por arquivo — validamos
 * aqui para o erro aparecer no lançamento, não no meio da fila.
 */

const TAMANHO_MAX = 5 * 1024 * 1024;
const TIPOS_ACEITOS = ["application/pdf", "image/jpeg", "image/png"];
const EXTENSOES_ACEITAS = [".pdf", ".jpg", ".jpeg", ".png"];

async function usuarioAtual(): Promise<{ id: string } | null> {
  const supabase = createClient();
  const { data, error } = await supabase.auth.getUser();
  const user = data?.user;
  if (error || !user) return null;
  return { id: user.id };
}

function tipoAceito(arquivo: File): boolean {
  if (TIPOS_ACEITOS.includes((arquivo.type || "").toLowerCase())) return true;
  const nome = (arquivo.name || "").toLowerCase();
  return EXTENSOES_ACEITAS.some((ext) => nome.endsWith(ext));
}

/**
 * Leitura best-effort da fatura (mesma IA do GFAT) para a CONFERÊNCIA
 * PRÉVIA no lançamento: titular + UC comparados com o formulário antes
 * de qualquer coisa ir ao portal. Falha aqui nunca bloqueia o upload —
 * devolve null e o lançamento pede a conferência manual do vendedor.
 */
async function lerFaturaParaConferencia(
  arquivo: File
): Promise<{ titular: string | null; uc: string | null } | null> {
  try {
    const mime = (arquivo.type || "").toLowerCase();
    const buffer = Buffer.from(await arquivo.arrayBuffer());
    let fatura = null;
    if (mime.startsWith("image/")) {
      fatura = await analisarFaturaGfatImagem({
        mimeTipo: mime,
        base64: buffer.toString("base64"),
      });
    } else {
      const { extrairTextoPdf } = await import("@/lib/ia/pdf-texto");
      const texto = (await extrairTextoPdf(buffer)) || "";
      if (!texto.trim()) return null; // PDF escaneado: sem leitura prévia
      fatura = await analisarFaturaGfatTexto(texto);
    }
    if (!fatura || faturaGfatVazia(fatura)) return null;
    return { titular: fatura.titular, uc: fatura.uc };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const usuario = await usuarioAtual();
  if (!usuario) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Envio inválido" }, { status: 400 });
  }

  const clienteId = form.get("cliente_id");
  const arquivo = form.get("arquivo");

  if (!clienteId || typeof clienteId !== "string") {
    return NextResponse.json({ error: "cliente_id é obrigatório" }, { status: 400 });
  }
  if (!(arquivo instanceof File) || arquivo.size === 0) {
    return NextResponse.json({ error: "Anexe a fatura do cliente" }, { status: 400 });
  }
  if (!tipoAceito(arquivo)) {
    return NextResponse.json(
      { error: "A fatura precisa ser PDF ou foto (JPG/PNG)" },
      { status: 400 }
    );
  }
  if (arquivo.size > TAMANHO_MAX) {
    return NextResponse.json(
      { error: "A fatura passa de 5 MB — reduza o arquivo e tente de novo" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();

  const { data: cliente } = await admin
    .from("clientes")
    .select("id")
    .eq("id", clienteId)
    .maybeSingle();
  if (!cliente) {
    return NextResponse.json({ error: "Cliente não encontrado" }, { status: 404 });
  }

  const caminho = await guardarArquivoFatura(admin, clienteId, arquivo);
  if (!caminho) {
    return NextResponse.json(
      { error: "Não foi possível guardar a fatura — tente de novo" },
      { status: 500 }
    );
  }

  const leitura = await lerFaturaParaConferencia(arquivo);
  return NextResponse.json({ caminho, nome: arquivo.name, leitura }, { status: 201 });
}
