import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { BOARD_ANY_DOMAIN, BOARD_NETWORK_LIMITS, BOARD_SECRET_PLACEHOLDER, type BoardFetchBody, type BoardFetchResponse } from "@cyno/shared";
import { HttpError } from "../../platform/http/errors";
import { isPrivateAddress } from "../browser/url-policy";

/**
 * O `Quadro.fetch` do lado do servidor: a página do quadro não tem rede; ela pede pela tela e o servidor busca aqui.
 *
 * - Endereço: só http(s), sem usuário/senha na URL. Vale se o host for um dos domínios liberados (ou subdomínio) ou um
 *   IP listado; com "*", qualquer endereço da internet PÚBLICA (nomes que resolvem para a rede local, `localhost` &
 *   cia ficam de fora, para a página não alcançar o próprio app nem outras máquinas da casa; quem quer a rede local
 *   lista o endereço pelo nome).
 * - Segredos: `{{secret:NOME}}` (ou `{{segredo:NOME}}`) na URL, nos cabeçalhos e no corpo viram o valor guardado; um
 *   nome que não existe é erro. Se a resposta trouxer um valor de segredo de volta (um erro que ecoa o token), ele sai
 *   mascarado.
 * - Sem seguir redirecionamento (o destino poderia não estar liberado): a página recebe o 3xx e o `location`.
 * - Prazo e teto: `BOARD_NETWORK_LIMITS.timeoutMs` e `responseBytes` (acima disso o corpo volta cortado, `truncated`).
 */

export type BoardFetchDeps = {
  fetch?: typeof fetch;
  /** Resolve um nome para os IPs (padrão: o DNS do sistema). */
  resolve?: (hostname: string) => Promise<string[]>;
};

const LOCAL_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home\.arpa)$/i;
/** Cabeçalhos que a página não escolhe (o fetch do servidor cuida deles). */
const DROPPED_REQUEST_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade", "proxy-authorization", "proxy-connection", "te", "trailer"]);
/** Cabeçalhos da resposta que não voltam para a página. */
const DROPPED_RESPONSE_HEADERS = new Set(["set-cookie", "set-cookie2"]);
const MASK = "••••••";

async function systemResolve(hostname: string): Promise<string[]> {
  const found = await lookup(hostname, { all: true, verbatim: true });
  return found.map((entry) => entry.address);
}

/** Troca os marcadores pelos segredos (nome desconhecido = erro 400). */
export function fillBoardSecrets(text: string, secrets: Readonly<Record<string, string>>): string {
  return text.replace(BOARD_SECRET_PLACEHOLDER, (_match, name: string) => {
    const value = secrets[name];
    if (value === undefined) throw new HttpError(400, `O segredo "${name}" não existe neste quadro. Guarde-o em Internet e segredos.`);
    return value;
  });
}

/** Mascara os valores dos segredos num texto que vai voltar para a página. */
export function maskBoardSecrets(text: string, secrets: Readonly<Record<string, string>>): string {
  let out = text;
  for (const value of Object.values(secrets)) if (value.length >= 4) out = out.split(value).join(MASK);
  return out;
}

/** O host (sem colchetes, em minúsculas) com a porta, se houver: "api.clickup.com" ou "127.0.0.1:8080". */
function hostWithPort(url: URL): string {
  return url.port ? `${url.hostname}:${url.port}` : url.hostname;
}

/** Está numa entrada da lista (o domínio ou um subdomínio; com porta, a porta também precisa bater)? */
export function boardDomainMatches(url: URL, domains: readonly string[]): boolean {
  const hostname = url.hostname.toLowerCase();
  const withPort = hostWithPort(url).toLowerCase();
  return domains.some((entry) => {
    if (entry === BOARD_ANY_DOMAIN || !entry) return false;
    if (/:\d+$/.test(entry) && !entry.startsWith("[")) return withPort === entry || withPort.endsWith(`.${entry}`);
    if (entry.startsWith("[")) return withPort === entry || `[${hostname.replace(/^\[|\]$/g, "")}]` === entry;
    return hostname === entry || hostname.endsWith(`.${entry}`);
  });
}

/** Confere se a URL pode ser buscada por este quadro; devolve a URL (já com os segredos) ou lança 403/400. */
export async function checkBoardUrl(raw: string, domains: readonly string[], deps: BoardFetchDeps = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, `Endereço inválido: ${raw.slice(0, 200)}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new HttpError(400, "A internet do quadro só busca endereços http e https.");
  if (url.username || url.password) throw new HttpError(400, "Endereços com usuário e senha na URL não são aceitos: use um cabeçalho com {{secret:NOME}}.");
  if (boardDomainMatches(url, domains)) return url;
  const blocked = new HttpError(403, `"${hostWithPort(url)}" não está liberado na internet deste quadro.`);
  if (!domains.includes(BOARD_ANY_DOMAIN)) throw blocked;
  // "*": só a internet pública.
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw blocked;
    return url;
  }
  if (LOCAL_NAMES.test(hostname) || !hostname.includes(".")) throw blocked;
  let addresses: string[];
  try {
    addresses = await (deps.resolve ?? systemResolve)(hostname);
  } catch {
    throw new HttpError(502, `Não achei o endereço "${hostname}".`);
  }
  if (addresses.length === 0 || addresses.some((address) => isPrivateAddress(address))) throw blocked;
  return url;
}

/** Lê o corpo até o teto (o resto é descartado). */
async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size));
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/** Faz a busca que a página pediu. */
export async function boardFetch(request: BoardFetchBody, network: { domains: readonly string[] }, secrets: Readonly<Record<string, string>>, deps: BoardFetchDeps = {}): Promise<BoardFetchResponse> {
  const url = await checkBoardUrl(fillBoardSecrets(request.url, secrets), network.domains, deps);
  const method = request.method ?? "GET";
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (DROPPED_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    headers[name] = fillBoardSecrets(value, secrets);
  }
  const body = request.body !== undefined && method !== "GET" && method !== "HEAD" ? fillBoardSecrets(request.body, secrets) : undefined;
  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(url, { method, headers, ...(body !== undefined ? { body } : {}), redirect: "manual", signal: AbortSignal.timeout(BOARD_NETWORK_LIMITS.timeoutMs) });
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? `sem resposta em ${BOARD_NETWORK_LIMITS.timeoutMs / 1000} s` : error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    throw new HttpError(502, maskBoardSecrets(`Não consegui buscar ${url.host}: ${reason}`, secrets));
  }
  const { text, truncated } = method === "HEAD" ? { text: "", truncated: false } : await readCapped(response, BOARD_NETWORK_LIMITS.responseBytes);
  const outHeaders: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (!DROPPED_RESPONSE_HEADERS.has(name.toLowerCase())) outHeaders[name] = maskBoardSecrets(value, secrets);
  });
  return { status: response.status, statusText: response.statusText, headers: outHeaders, body: maskBoardSecrets(text, secrets), ...(truncated ? { truncated: true as const } : {}) };
}
