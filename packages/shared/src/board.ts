import { z } from "zod";

/**
 * Quadro do workspace: um mural de dados para o DONO olhar. Os agentes guardam os dados num JSON
 * (qualquer formato) e escrevem a página HTML que mostra esses dados; a interface mostra a página
 * dentro de um iframe isolado (veja board-kit/document.ts). Diferente do Cérebro (texto curto que o
 * agente lê), o Quadro aguenta dado volumoso e ninguém precisa lê-lo ao iniciar.
 *
 * Em disco (data/workspaces/<ws>/boards/): `boards.json` (índice: Board[]), `<id>/page.html` e
 * `<id>/data.json`. Os nomes e descrições das ferramentas MCP ficam em inglês (mcp/board-tools.ts).
 */

/** Limites (bytes e caracteres). A página e os dados têm teto para não travar a tela. */
export const BOARD_LIMITS = {
  /** Quadros por workspace. */
  max: 1000,
  title: 120,
  description: 300,
  source: 600,
  /** Página HTML (bytes). */
  pageBytes: 10 * 1024 * 1024,
  /** Dados JSON (bytes). */
  /** Mais que isso não cabe: o servidor lê e valida o JSON inteiro na memória (o Node não monta um texto muito maior de uma vez). */
  dataBytes: 100 * 1024 * 1024,
} as const;

export const BOARD_ID_PATTERN = /^Q-\d{4,}$/;
export const boardIdSchema = z.string().regex(BOARD_ID_PATTERN, "id inválido: use o formato Q-0001");

/** "Q-0001", sequencial por workspace. */
export function nextBoardId(items: readonly { id: string }[]): string {
  let max = 0;
  for (const item of items) {
    const n = Number(item.id.slice(2));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `Q-${String(max + 1).padStart(4, "0")}`;
}

/** Quem criou quando não foi um agente (hoje só agentes criam). */
export const BOARD_USER_CREATOR = "usuario";

export const boardSchema = z.object({
  id: boardIdSchema,
  title: z.string().min(1).max(BOARD_LIMITS.title),
  /** Uma linha: o que o quadro mostra. */
  description: z.string().max(BOARD_LIMITS.description),
  /** Como os dados são atualizados (ex.: "script atualizar.py na pasta obras"), para qualquer agente saber atualizar depois. */
  source: z.string().max(BOARD_LIMITS.source).optional(),
  /** Id do agente ou "usuario". */
  createdBy: z.string().min(1).max(80),
  createdAt: z.iso.datetime(),
  pageUpdatedAt: z.iso.datetime(),
  dataUpdatedAt: z.iso.datetime(),
  pageBytes: z.number().int().min(0),
  dataBytes: z.number().int().min(0),
  /** Internet do quadro (ausente = desligada): os endereços que a página pode buscar com `Quadro.fetch`. Só o dono liga. */
  network: z.object({ domains: z.array(z.string()) }).optional(),
  /** Os NOMES dos segredos guardados para este quadro (os valores nunca saem do servidor). */
  secretNames: z.array(z.string()).optional(),
});
export type Board = z.output<typeof boardSchema>;

/** boards/boards.json */
export const boardsFileSchema = z.array(boardSchema);

export const boardParamsSchema = z.object({ id: boardIdSchema });

/** PATCH /boards/:id: o dono renomeia (título e descrição). */
export const updateBoardBodySchema = z
  .strictObject({
    title: z.string().trim().min(1, "Dê um título ao quadro.").max(BOARD_LIMITS.title, `O título pode ter até ${BOARD_LIMITS.title} caracteres.`).optional(),
    description: z.string().trim().max(BOARD_LIMITS.description, `A descrição pode ter até ${BOARD_LIMITS.description} caracteres.`).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), { message: "Nada para mudar" });
export type UpdateBoardBody = z.input<typeof updateBoardBodySchema>;

// ---------- Internet e segredos do quadro ----------

/**
 * Internet do quadro: a página continua SEM rede (CSP sem conexões); ela pede com `Quadro.fetch(url, opções)`, a tela
 * repassa ao servidor e o servidor busca, só nos endereços que o dono liberou. Os segredos (token do ClickUp, chave de
 * uma API) ficam no servidor: a página escreve `{{secret:NOME}}` (ou `{{segredo:NOME}}`) na URL, nos cabeçalhos ou no
 * corpo e o servidor troca pelo valor na hora de buscar, então o valor nunca chega à página, ao link público nem ao
 * arquivo baixado (lá o `Quadro.fetch` não existe). Ligar a internet, escolher os endereços e guardar segredos é só do
 * dono, pela tela; os agentes só veem se está ligada, quais endereços e os nomes dos segredos.
 */
export const BOARD_NETWORK_LIMITS = {
  /** Endereços liberados por quadro. */
  domains: 50,
  /** Segredos por quadro. */
  secrets: 30,
  secretValueChars: 8 * 1024,
  /** Corpo do pedido (bytes). */
  requestBytes: 5 * 1024 * 1024,
  /** Corpo da resposta (bytes): acima disso volta cortado, com `truncated`. */
  responseBytes: 20 * 1024 * 1024,
  timeoutMs: 30_000,
} as const;

/** "Qualquer site da internet" (os endereços da rede local continuam bloqueados, a menos que listados por nome). */
export const BOARD_ANY_DOMAIN = "*";
export const BOARD_SECRET_NAME_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
/** O marcador que o servidor troca pelo segredo: `{{secret:NOME}}` ou `{{segredo:NOME}}`. */
export const BOARD_SECRET_PLACEHOLDER = /\{\{\s*(?:secret|segredo)\s*:\s*([A-Za-z0-9_-]{1,40})\s*\}\}/g;

/** Um endereço liberado: "*", um domínio ("api.clickup.com", que vale também para os subdomínios), "*.exemplo.com" ou um IP. */
export const boardDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .transform((value) => (value === BOARD_ANY_DOMAIN ? value : value.replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/^\*\./, "").replace(/\.$/, "")))
  .refine((value) => value === BOARD_ANY_DOMAIN || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/.test(value) || /^\[[0-9a-f:]+\](:\d{1,5})?$/.test(value), {
    message: "Endereço inválido: use um domínio como api.clickup.com, um IP ou * para qualquer site.",
  });

/** PUT /boards/:id/network: o dono liga ou desliga a internet do quadro e escolhe os endereços. */
export const setBoardNetworkBodySchema = z.strictObject({
  enabled: z.boolean(),
  domains: z.array(boardDomainSchema).max(BOARD_NETWORK_LIMITS.domains, `Até ${BOARD_NETWORK_LIMITS.domains} endereços.`).default([]),
});
export type SetBoardNetworkBody = z.input<typeof setBoardNetworkBodySchema>;

export const boardSecretParamsSchema = z.object({ id: boardIdSchema, name: z.string().regex(BOARD_SECRET_NAME_PATTERN, "Nome do segredo: letras, números, - e _ (até 40).") });
/** PUT /boards/:id/secrets/:name: guarda (ou troca) o valor de um segredo. */
export const setBoardSecretBodySchema = z.strictObject({
  value: z.string().min(1, "O valor do segredo está vazio.").max(BOARD_NETWORK_LIMITS.secretValueChars, `O valor pode ter até ${BOARD_NETWORK_LIMITS.secretValueChars} caracteres.`),
});

export const BOARD_FETCH_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
/** POST /boards/:id/fetch: o pedido que a página fez com `Quadro.fetch` (a tela repassa como veio). */
export const boardFetchBodySchema = z.strictObject({
  url: z.string().min(1).max(8192),
  method: z.enum(BOARD_FETCH_METHODS).optional(),
  headers: z.record(z.string().max(200), z.string().max(16 * 1024)).optional(),
  body: z.string().max(BOARD_NETWORK_LIMITS.requestBytes).optional(),
});
export type BoardFetchBody = z.input<typeof boardFetchBodySchema>;
/** A resposta que volta para a página (texto; `truncated` quando passou de `responseBytes`). Os valores dos segredos vêm mascarados. */
export type BoardFetchResponse = { status: number; statusText: string; headers: Record<string, string>; body: string; truncated?: true };

export const boardNetworkPath = (id: string) => `${boardPath(id)}/network`;
export const boardSecretPath = (id: string, name: string) => `${boardPath(id)}/secrets/${encodeURIComponent(name)}`;
export const boardFetchPath = (id: string) => `${boardPath(id)}/fetch`;

/**
 * `Quadro.fetch` dentro do iframe:
 *   iframe para a mãe:  { type: "quadro:fetch", requestId, request: BoardFetchBody }
 *   mãe para o iframe:  { type: "quadro:fetch-result", requestId, ok: true, response: BoardFetchResponse } ou { ..., ok: false, error }
 */
export type BoardFetchRequestMessage = { type: "quadro:fetch"; requestId: string; request: BoardFetchBody };
export type BoardFetchResultMessage = { type: "quadro:fetch-result"; requestId: string } & ({ ok: true; response: BoardFetchResponse } | { ok: false; error: string });

/** O que mudou num `board:upserted`: a interface só recarrega o que mudou (dados = reenviar por postMessage, sem recarregar o iframe). */
export type BoardChange = "meta" | "page" | "data";

/** Rotas (dentro de /api/w/:ws). */
export const boardsPath = "/boards";
export const boardPath = (id: string) => `/boards/${encodeURIComponent(id)}`;
export const boardPagePath = (id: string) => `${boardPath(id)}/page`;
export const boardDataPath = (id: string) => `${boardPath(id)}/data`;

// ---------- Compartilhar por link e baixar ----------

/**
 * Link público de um Quadro: quem tem o link vê SÓ aquele quadro (uma foto do momento a cada abertura), sem senha e sem
 * mais nada do app. Só o dono liga, troca e desliga (os agentes não têm ferramenta para isso). O token NUNCA entra em
 * `Board` nem em evento: fica num arquivo da plataforma e só sai pelas rotas do dono.
 */
export const BOARD_SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Validade do link em dias, escolhida ao compartilhar; 0 = sem validade. */
export const BOARD_SHARE_EXPIRY_DAY_OPTIONS = [0, 1, 7, 30] as const;

/** Estado do compartilhamento de um Quadro (rotas do dono). `path` é o caminho público, a juntar com o endereço do app. */
export type BoardShare = { shared: false } | { shared: true; token: string; path: string; createdAt: string; expiresAt?: string };

/** PUT /boards/:id/share: liga (cria o link se não houver) ou troca a validade. Sem `expiresInDays`, ou 0, o link não vence. */
export const setBoardShareBodySchema = z.strictObject({ expiresInDays: z.number().int().min(0).max(365).optional() });
export type SetBoardShareBody = z.input<typeof setBoardShareBodySchema>;

/** Rotas do dono (dentro de /api/w/:ws): GET e PUT e DELETE em `boardSharePath`; POST em `boardShareRotatePath` troca o token. */
export const boardSharePath = (id: string) => `${boardPath(id)}/share`;
export const boardShareRotatePath = (id: string) => `${boardSharePath(id)}/rotate`;

/** Rota pública (fora de /api/w/:ws e fora da senha): devolve o documento HTML pronto do quadro. */
export const PUBLIC_BOARD_PATH_PREFIX = "/api/share/";
export const publicBoardPath = (token: string) => `${PUBLIC_BOARD_PATH_PREFIX}${token}`;

/** O que um documento público (link ou arquivo baixado) leva do quadro: nada de ids, agentes, origem dos dados ou tamanhos. */
export type PublicBoardMeta = { title: string; description: string; dataUpdatedAt: string };
export function publicBoardMeta(board: Pick<Board, "title" | "description" | "dataUpdatedAt">): PublicBoardMeta {
  return { title: board.title, description: board.description, dataUpdatedAt: board.dataUpdatedAt };
}

/** Formatos que o SERVIDOR gera (GET `boardExportPath`, download). HTML, JSON, Markdown e CSV saem na própria tela. */
export const BOARD_SERVER_EXPORT_FORMATS = ["pdf"] as const;
export type BoardServerExportFormat = (typeof BOARD_SERVER_EXPORT_FORMATS)[number];
export const boardExportQuerySchema = z.object({ format: z.enum(BOARD_SERVER_EXPORT_FORMATS) });
export const boardExportPath = (id: string, format: BoardServerExportFormat) => `${boardPath(id)}/export?format=${format}`;

/**
 * Exportação feita pelo kit dentro do iframe (ele é isolado: a tela só conversa por postMessage).
 *   mãe para o iframe:  { type: "quadro:export", requestId, format: "md" | "csv" }
 *   iframe para a mãe:  { type: "quadro:export-result", requestId, format, ok: true, text } ou { ..., ok: false, error }
 * No kit: `Quadro.toMarkdown()`, `Quadro.toCsv()`, `Quadro.expandAll()` (mostra todas as linhas das tabelas, para imprimir),
 * `Quadro.exportMarkdown(fn)` (a página do agente escreve o próprio Markdown) e `window.__quadroSettled === true` quando o
 * primeiro desenho terminou (o servidor espera por isso antes de gerar o PDF).
 */
export const BOARD_KIT_EXPORT_FORMATS = ["md", "csv"] as const;
export type BoardKitExportFormat = (typeof BOARD_KIT_EXPORT_FORMATS)[number];
export type BoardExportRequestMessage = { type: "quadro:export"; requestId: string; format: BoardKitExportFormat };
export type BoardExportResultMessage = { type: "quadro:export-result"; requestId: string; format: BoardKitExportFormat } & ({ ok: true; text: string } | { ok: false; error: string });

/** Nome do arquivo baixado: o título em minúsculas sem acento, com hífens, e a extensão ("obras-do-site.pdf"). */
export function boardFileName(title: string, extension: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "quadro"}.${extension}`;
}

/** Mais mexido por último: o Quadro que o dono viu mudar mais recentemente vem primeiro. */
export function boardActivityAt(board: Pick<Board, "pageUpdatedAt" | "dataUpdatedAt" | "createdAt">): string {
  return [board.pageUpdatedAt, board.dataUpdatedAt, board.createdAt].reduce((a, b) => (a > b ? a : b));
}

/**
 * JSON Merge Patch (RFC 7396): `patch` objeto mescla chave a chave (`null` apaga a chave); qualquer outro
 * valor (lista, texto, número) substitui o alvo inteiro. Listas NÃO são mescladas (a lista nova troca a antiga).
 * Não altera os argumentos; ignora a chave `__proto__`.
 */
export function applyMergePatch(target: unknown, patch: unknown): unknown {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return patch;
  const base: Record<string, unknown> = typeof target === "object" && target !== null && !Array.isArray(target) ? { ...(target as Record<string, unknown>) } : {};
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (key === "__proto__") continue;
    if (value === null) delete base[key];
    else base[key] = applyMergePatch(base[key], value);
  }
  return base;
}
