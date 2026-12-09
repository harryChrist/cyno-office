import { z } from "zod";

/** Arquivos anexados no chat do Cyno. */
export const CYNO_ATTACHMENTS_PATH = "/api/cyno/attachments";
export const CYNO_ATTACHMENT_ID = /^[a-f0-9]{12}$/;
/** Quantos arquivos cabem numa mensagem. */
export const CYNO_ATTACHMENTS_MAX = 20;

export const cynoAttachmentSchema = z.object({
  id: z.string().regex(CYNO_ATTACHMENT_ID),
  name: z.string().min(1).max(200),
  mime: z.string().max(120),
  size: z.number().int().min(0),
});
export type CynoAttachment = z.infer<typeof cynoAttachmentSchema>;

/** O endereço dos bytes de um anexo (para a miniatura e o download). */
export const cynoAttachmentUrl = (id: string): string => `${CYNO_ATTACHMENTS_PATH}/${id}`;

/** Onde um link copiado abre sem senha (assinado, com prazo e só nesta máquina). */
export const CYNO_SHARED_PATH = "/api/cyno/shared";
/** O endereço para copiar: pedido nesta máquina, um link temporário sem senha; de outro aparelho, o de sempre. */
export const cynoAttachmentLinkPath = (id: string): string => `${CYNO_ATTACHMENTS_PATH}/${id}/link`;
export type CynoAttachmentLink = { url: string; expiresAt?: string };

/** Como a tela mostra um arquivo: dentro do chat (imagem, vídeo, áudio, PDF, texto) ou só para baixar. */
export type CynoFileKind = "image" | "video" | "audio" | "pdf" | "text" | "other";

const TEXT_EXTENSIONS = /\.(txt|md|markdown|csv|tsv|log|json|xml|yml|yaml|toml|ini|js|jsx|ts|tsx|py|rb|go|rs|java|c|h|cpp|cs|php|sh|ps1|sql|html|css|svg)$/i;

export function cynoFileKind(file: Pick<CynoAttachment, "mime" | "name">): CynoFileKind {
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.mime)) return "image";
  if (/^video\/(mp4|webm|ogg|quicktime)$/.test(file.mime)) return "video";
  if (file.mime.startsWith("audio/")) return "audio";
  if (file.mime === "application/pdf") return "pdf";
  if (file.mime.startsWith("text/") || file.mime === "application/json" || TEXT_EXTENSIONS.test(file.name)) return "text";
  return "other";
}

/** Um arquivo de uma conversa, na lista "Arquivos". */
export type CynoConversationFile = CynoAttachment & { at: string; deleted?: boolean };
/** `local`: o pedido veio do computador onde o Cyno roda, então dá para salvar uma cópia nos Downloads dele. */
export type CynoConversationFilesResponse = { files: CynoConversationFile[]; local?: boolean };
