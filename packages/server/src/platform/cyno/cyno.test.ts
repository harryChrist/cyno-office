import { createdFiles, writtenPath } from "./created-files";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AUTH_COOKIE, parseCynoEvent, type AgentLogEntry,
  type Card, type CynoConversationPreview, type CynoHistoryResponse, type CynoConversationsResponse, type CynoServerEvent, type CynoSnapshot, type CynoState } from "@cyno/shared";
import { describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { useTestApp, type TestApp } from "../../dev/test-app";
import { useTempDirs } from "../../dev/test-utils";
import type { TerminalsConfig } from "../../engines/terminals/manager";
import { writeAuthFile } from "../auth/store";

const FAKE_CLI = fileURLToPath(new URL("../../engines/terminals/fake-cli.mjs", import.meta.url));
const FAKE_AGY = fileURLToPath(new URL("../../engines/terminals/fake-agy.mjs", import.meta.url));

// Cada teste sobe e fala com uma CLI falsa de verdade (processo + MCP por HTTP).
vi.setConfig({ testTimeout: 30_000 });

const setupApp = useTestApp();
const tempDir = useTempDirs();

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

type Setup = TestApp & { spawnLog: string; messageLog: string; fakeState: string; port: number };

/** App com a CLI falsa e o server ouvindo de verdade (a CLI falsa chama o MCP por HTTP). */
async function setup(options: { cynoIdleMs?: number; dataDir?: string; fakeState?: string; password?: string; reveal?: (target: { path: string; kind: string }) => Promise<void> } = {}): Promise<Setup> {
  const dir = await tempDir();
  const port = await freePort();
  const spawnLog = path.join(dir, "spawns.jsonl");
  const messageLog = path.join(dir, "messages.jsonl");
  // As sessões que a CLI falsa conhece: num "reinício" a mesma pasta, senão o `--resume` não acharia a conversa.
  const fakeState = options.fakeState ?? path.join(dir, "fake-state");
  const terminals: Partial<TerminalsConfig> = {
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    idleMs: 0,
    maxRetries: 1,
    backoffMs: () => 10,
    stopGraceMs: 2000,
    claude: { command: process.execPath, prefixArgs: [FAKE_CLI] },
    gemini: { command: process.execPath, prefixArgs: [FAKE_AGY] },
    env: { ...process.env, FAKE_CLI_STATE: fakeState, FAKE_CLI_LOG: spawnLog, FAKE_CLI_MESSAGES: messageLog, ANTHROPIC_API_KEY: "sk-ant-NAO-PODE", GEMINI_API_KEY: "gemini-NAO-PODE" },
  };
  const testApp = await setupApp({ terminals, ...(options.reveal ? { reveal: options.reveal } : {}), ...(options.dataDir ? { dataDir: options.dataDir } : {}), ...(options.cynoIdleMs ? { cynoIdleMs: options.cynoIdleMs } : {}) });
  if (options.password) await writeAuthFile(testApp.dataDir, options.password);
  await testApp.app.listen({ port, host: "127.0.0.1" });
  return { ...testApp, spawnLog, messageLog, fakeState, port };
}

async function jsonLines<T>(file: string): Promise<T[]> {
  return (await readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean).map((raw) => JSON.parse(raw) as T);
}

type Spawn = { argv: string[]; cwd: string; env: Record<string, string> };

const snapshot = async (test: TestApp): Promise<CynoSnapshot> => (await test.app.inject({ method: "GET", url: "/api/cyno" })).json() as CynoSnapshot;
const say = (test: TestApp, text: string) => test.app.inject({ method: "POST", url: "/api/cyno/messages", payload: { text } });

/** Espera a entrada do log que satisfaz o teste (as falas e respostas chegam pelo websocket/snapshot). */
async function waitEntry(test: TestApp, predicate: (entry: AgentLogEntry) => boolean, timeoutMs = 8000): Promise<AgentLogEntry> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = (await snapshot(test)).entries.find(predicate);
    if (found) return found;
    if (Date.now() > deadline) throw new Error("a entrada esperada não chegou a tempo");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const replyTo = (test: TestApp, text: string) => waitEntry(test, (entry) => entry.kind === "chat" && entry.from === "agent" && entry.text.includes(text));

async function waitStatus(test: TestApp, status: CynoState["status"], timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await snapshot(test)).state.status !== status) {
    if (Date.now() > deadline) throw new Error(`o Cyno não chegou a ${status}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("CynoService: sob demanda", () => {
  it("nunca sobe no boot: dorme, sem processo nem arquivos, e a conversa está vazia", async () => {
    const test = await setup();
    const { state, entries } = await snapshot(test);
    expect(state).toMatchObject({ status: "sleeping", everStarted: false, newConversation: false, choice: { engine: "claude", model: "sonnet", effort: "medium" } });
    expect(entries).toEqual([]);
    expect(await jsonLines(test.spawnLog)).toEqual([]);
    await expect(access(path.join(test.dataDir, "platform", "cyno", "session.json"))).rejects.toThrow();
  });

  it("a primeira mensagem acorda o Cyno: a fala e a resposta entram no chat, na pasta e com a config isolada dele", async () => {
    const test = await setup();
    const response = await say(test, "Oi, Cyno");
    expect(response.statusCode).toBe(202);
    const reply = await replyTo(test, "Oi, Cyno");
    expect(reply.agentId).toBe("cyno");
    expect(reply.taskId).toMatch(/^conversa-cyno-\d{8}$/);

    const [spawn] = await jsonLines<Spawn>(test.spawnLog);
    expect(spawn!.cwd).toBe(path.join(test.dataDir, "platform", "cyno"));
    // Sem Bash e sem subagentes embutidos; só os arquivos e a internet; as chaves de API nunca vão.
    expect(spawn!.argv.join(" ")).not.toMatch(/\bAgent\b/);
    const tools = spawn!.argv[spawn!.argv.indexOf("--tools") + 1] ?? "";
    expect(tools).not.toContain("Bash");
    expect(tools).not.toContain("Agent");
    expect(spawn!.argv).toContain("--mcp-config");
    expect(spawn!.env.ANTHROPIC_API_KEY).toBeUndefined();
    // As instruções do Cyno estão na pasta dele (CLAUDE.md) e o token MCP só na pasta dele, com modo 0600.
    const claudeMd = await readFile(path.join(spawn!.cwd, "CLAUDE.md"), "utf8");
    expect(claudeMd).toContain("Você é o Cyno");
    expect(claudeMd).toContain("NUNCA invente");
    const state = (await snapshot(test)).state;
    expect(state.everStarted).toBe(true);
  });

  it("as ferramentas do Cyno (list_workspaces, get_usage) respondem com o que o servidor sabe", async () => {
    const test = await setup();
    await say(test, "[workspaces] como estão os workspaces?");
    const reply = await replyTo(test, "workspace");
    expect(reply.kind === "chat" && reply.text).toMatch(/principal — "/);
    await say(test, "[uso] e a cota?");
    const usage = await replyTo(test, "Claude Code");
    expect(usage.kind === "chat" && usage.text).toContain("Agents since");
    // O que ele fez aparece no log como ferramentas (o trabalho ao vivo do chat).
    const tools = (await snapshot(test)).entries.filter((entry) => entry.kind === "tool");
    expect(tools.map((entry) => (entry.kind === "tool" ? entry.name : ""))).toEqual(["mcp__office__list_workspaces", "mcp__office__get_usage"]);
  });

  it("dorme depois de ocioso e a próxima mensagem retoma a MESMA conversa", async () => {
    const test = await setup({ cynoIdleMs: 200 });
    await say(test, "primeira");
    await replyTo(test, "primeira");
    await waitStatus(test, "sleeping");
    expect((await snapshot(test)).state.everStarted).toBe(true);
    await say(test, "segunda");
    await replyTo(test, "segunda");
    const spawns = await jsonLines<Spawn>(test.spawnLog);
    expect(spawns.length).toBeGreaterThanOrEqual(2);
    const resumed = spawns.at(-1)!;
    const firstSession = spawns[0]!.argv[spawns[0]!.argv.indexOf("--session-id") + 1];
    expect(resumed.argv[resumed.argv.indexOf("--resume") + 1]).toBe(firstSession);
    const messages = await jsonLines<{ sessionId: string; text: string }>(test.messageLog);
    expect(new Set(messages.map((message) => message.sessionId)).size).toBe(1);
  });

  it("a conversa continua depois de reiniciar o servidor (mesma sessão, o chat volta do disco)", async () => {
    const first = await setup();
    await say(first, "antes do reinício");
    await replyTo(first, "antes do reinício");
    const sessionBefore = JSON.parse(await readFile(path.join(first.dataDir, "platform", "cyno", "session.json"), "utf8")) as { sessionId: string };
    await first.app.close();

    const second = await setup({ dataDir: first.dataDir, fakeState: first.fakeState });
    const { state, entries } = await snapshot(second);
    expect(state.status).toBe("sleeping");
    expect(entries.some((entry) => entry.kind === "chat" && entry.from === "user" && entry.text === "antes do reinício")).toBe(true);
    await say(second, "depois do reinício");
    await replyTo(second, "depois do reinício");
    const spawns = await jsonLines<Spawn>(second.spawnLog);
    expect(spawns.at(-1)!.argv[spawns.at(-1)!.argv.indexOf("--resume") + 1]).toBe(sessionBefore.sessionId);
  });

  it("\"Nova conversa\" é manual: abre sessão nova só na próxima mensagem, sem resumo, e sobrevive a um reinício até lá", async () => {
    const test = await setup();
    await say(test, "conversa velha");
    await replyTo(test, "conversa velha");
    const oldSession = (JSON.parse(await readFile(path.join(test.dataDir, "platform", "cyno", "session.json"), "utf8")) as { sessionId: string }).sessionId;

    const fresh = await test.app.inject({ method: "POST", url: "/api/cyno/new-conversation" });
    expect(fresh.json<CynoState>().newConversation).toBe(true);

    await say(test, "conversa do zero");
    await replyTo(test, "conversa do zero");
    const messages = await jsonLines<{ sessionId: string; text: string }>(test.messageLog);
    const last = messages.at(-1)!;
    // A conversa nova abre só com o digest das fichas (nada da conversa antiga), por código.
    expect(last.text).toContain("[Platform context, built by code");
    expect(last.text.endsWith("conversa do zero")).toBe(true);
    expect(last.text).not.toContain("conversa velha");
    expect(last.sessionId).not.toBe(oldSession);
    expect((await snapshot(test)).state.newConversation).toBe(false);
    // A conversa nova tem o próprio chat; a velha continua na lista, com o chat dela.
    const { entries } = await snapshot(test);
    expect(entries.some((entry) => entry.kind === "chat" && entry.text === "conversa do zero")).toBe(true);
    expect(entries.some((entry) => entry.kind === "chat" && entry.text === "conversa velha")).toBe(false);
    const { conversations } = (await test.app.inject({ method: "GET", url: "/api/cyno/conversations" })).json<CynoConversationsResponse>();
    expect(conversations.map((item) => item.title)).toEqual(["conversa do zero", "conversa velha"]);
  });

  it("várias conversas: cada uma guarda a própria sessão da CLI; abrir uma antiga volta o chat e retoma a sessão dela", async () => {
    const test = await setup();
    const list = async () => (await test.app.inject({ method: "GET", url: "/api/cyno/conversations" })).json<CynoConversationsResponse>().conversations;
    const sessionOf = async (text: string) => (await jsonLines<{ sessionId: string; text: string }>(test.messageLog)).filter((message) => message.text.includes(text)).at(-1)!.sessionId;

    await say(test, "assunto A");
    await replyTo(test, "assunto A");
    const sessionA = await sessionOf("assunto A");
    // Antes de ter outra, a lista só tem a conversa que já existia (com a primeira fala como título).
    expect((await list()).map((item) => [item.title, item.active])).toEqual([["assunto A", true]]);

    await test.app.inject({ method: "POST", url: "/api/cyno/new-conversation" });
    // Nova conversa vazia: aparece no topo da lista, o chat vem limpo.
    expect((await list()).map((item) => [item.title, item.active, item.empty])).toEqual([["", true, true], ["assunto A", false, false]]);
    expect((await snapshot(test)).entries).toEqual([]);

    await say(test, "assunto B");
    await replyTo(test, "assunto B");
    const sessionB = await sessionOf("assunto B");
    expect(sessionB).not.toBe(sessionA);
    await waitStatus(test, "awake");

    const conversations = await list();
    expect(conversations.map((item) => item.title)).toEqual(["assunto B", "assunto A"]);
    const idA = conversations.find((item) => item.title === "assunto A")!.id;
    const idB = conversations.find((item) => item.title === "assunto B")!.id;

    // Abre a A: o chat é o dela (sem nada da B) e a próxima fala retoma a sessão dela, sem contexto de abertura.
    const opened = await test.app.inject({ method: "POST", url: `/api/cyno/conversations/${idA}/open` });
    expect(opened.statusCode).toBe(200);
    const openedSnapshot = opened.json<CynoSnapshot>();
    expect(openedSnapshot.state.newConversation).toBe(false);
    expect(openedSnapshot.entries.some((entry) => entry.kind === "chat" && entry.text === "assunto A")).toBe(true);
    expect(openedSnapshot.entries.some((entry) => entry.kind === "chat" && entry.text === "assunto B")).toBe(false);
    expect((await list()).find((item) => item.active)!.id).toBe(idA);

    await say(test, "voltei na A");
    await replyTo(test, "voltei na A");
    const back = (await jsonLines<{ sessionId: string; text: string }>(test.messageLog)).at(-1)!;
    expect(back.sessionId).toBe(sessionA);
    expect(back.text).not.toContain("[Platform context");
    await waitStatus(test, "awake");

    // E de volta na B: a sessão dela, não a da A.
    await test.app.inject({ method: "POST", url: `/api/cyno/conversations/${idB}/open` });
    await say(test, "voltei na B");
    await replyTo(test, "voltei na B");
    expect((await jsonLines<{ sessionId: string }>(test.messageLog)).at(-1)!.sessionId).toBe(sessionB);
  });

  it("pré-visualizar, renomear e tirar da lista uma conversa sem abri-la", async () => {
    const test = await setup();
    await say(test, "assunto A");
    await replyTo(test, "assunto A");
    await test.app.inject({ method: "POST", url: "/api/cyno/new-conversation" });
    await say(test, "assunto B");
    await replyTo(test, "assunto B");
    await waitStatus(test, "awake");
    const list = async () => (await test.app.inject({ method: "GET", url: "/api/cyno/conversations" })).json<CynoConversationsResponse>().conversations;
    const idA = (await list()).find((item) => item.title === "assunto A")!.id;
    const idB = (await list()).find((item) => item.title === "assunto B")!.id;

    // A pré-visualização traz só as falas daquela conversa, e abrir não acontece.
    const preview = (await test.app.inject({ method: "GET", url: `/api/cyno/conversations/${idA}/preview` })).json<CynoConversationPreview>();
    expect(preview.messages.map((message) => [message.from, message.text.includes("assunto A")])).toEqual([["user", true], ["agent", true]]);
    expect((await list()).find((item) => item.active)!.id).toBe(idB);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/conversations/nao-existe/preview" })).statusCode).toBe(404);
    // Por páginas: a mais recente primeiro (com `hasMore`), e `before` traz a fala que veio antes dela.
    expect(preview.hasMore).toBe(false);
    const [firstSpeech, lastSpeech] = [preview.messages[0]!, preview.messages.at(-1)!];
    const latest = (await test.app.inject({ method: "GET", url: `/api/cyno/conversations/${idA}/preview?limit=1` })).json<CynoConversationPreview>();
    expect(latest.messages.map((message) => message.id)).toEqual([lastSpeech.id]);
    expect(latest.hasMore).toBe(true);
    const earlier = (await test.app.inject({ method: "GET", url: `/api/cyno/conversations/${idA}/preview?before=${encodeURIComponent(lastSpeech.id)}&limit=5` })).json<CynoConversationPreview>();
    expect(earlier.messages.map((message) => message.id)).toEqual([firstSpeech.id]);
    expect(earlier.hasMore).toBe(false);
    expect((await test.app.inject({ method: "GET", url: `/api/cyno/conversations/${idA}/preview?limit=0` })).statusCode).toBe(400);

    // Renomear: a view e o disco mudam; título vazio é recusado.
    const renamed = await test.app.inject({ method: "PATCH", url: `/api/cyno/conversations/${idA}`, payload: { title: "Plano do mês" } });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json<CynoConversationsResponse>().conversations.map((item) => item.title)).toContain("Plano do mês");
    expect((await test.app.inject({ method: "PATCH", url: `/api/cyno/conversations/${idA}`, payload: { title: "   " } })).statusCode).toBe(400);

    // Tirar da lista: a aberta não sai (409); a outra sai e a sessão da CLI dela continua no disco.
    expect((await test.app.inject({ method: "DELETE", url: `/api/cyno/conversations/${idB}` })).statusCode).toBe(409);
    const removed = await test.app.inject({ method: "DELETE", url: `/api/cyno/conversations/${idA}` });
    expect(removed.statusCode).toBe(200);
    expect(removed.json<CynoConversationsResponse>().conversations.map((item) => item.id)).toEqual([idB]);
    expect((await test.app.inject({ method: "DELETE", url: `/api/cyno/conversations/${idA}` })).statusCode).toBe(404);
  });

  it("histórico por páginas: o que veio antes de uma entrada, só da conversa aberta, e a query é validada", async () => {
    const test = await setup();
    await say(test, "primeira fala");
    await replyTo(test, "primeira fala");
    await waitStatus(test, "awake");
    await say(test, "segunda fala");
    await replyTo(test, "segunda fala");
    await waitStatus(test, "awake");
    const all = (await snapshot(test)).entries;
    const second = all.find((entry) => entry.kind === "chat" && entry.from === "user" && entry.text === "segunda fala")!;

    // Antes da segunda fala: tudo da primeira rodada e nada da segunda; sem mais atrás.
    const page = (await test.app.inject({ method: "GET", url: `/api/cyno/history?before=${encodeURIComponent(second.id)}&limit=50` })).json<CynoHistoryResponse>();
    expect(page.entries.some((entry) => entry.kind === "chat" && entry.text === "primeira fala")).toBe(true);
    expect(page.entries.every((entry) => entry.id < second.id)).toBe(true);
    expect(page.hasMore).toBe(false);
    // O limite corta nas mais novas, e avisa que há mais atrás.
    const small = (await test.app.inject({ method: "GET", url: `/api/cyno/history?before=${encodeURIComponent(second.id)}&limit=1` })).json<CynoHistoryResponse>();
    expect(small.entries).toHaveLength(1);
    expect(small.entries[0]!.id).toBe(page.entries.at(-1)!.id);
    expect(small.hasMore).toBe(page.entries.length > 1);
    // Sem `before` ou com limite fora da faixa: 400.
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/history" })).statusCode).toBe(400);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/history?before=x&limit=0" })).statusCode).toBe(400);
  });

  it("as conversas sobrevivem a um reinício do servidor (lista, chat e sessão de cada uma)", async () => {
    const first = await setup();
    await say(first, "conversa um");
    await replyTo(first, "conversa um");
    await first.app.inject({ method: "POST", url: "/api/cyno/new-conversation" });
    await say(first, "conversa dois");
    await replyTo(first, "conversa dois");
    await waitStatus(first, "awake");
    const sessionOne = (await jsonLines<{ sessionId: string; text: string }>(first.messageLog)).find((message) => message.text.includes("conversa um"))!.sessionId;
    await first.app.close();

    const second = await setup({ dataDir: first.dataDir, fakeState: first.fakeState });
    const { conversations } = (await second.app.inject({ method: "GET", url: "/api/cyno/conversations" })).json<CynoConversationsResponse>();
    expect(conversations.map((item) => item.title)).toEqual(["conversa dois", "conversa um"]);
    expect((await snapshot(second)).entries.some((entry) => entry.kind === "chat" && entry.text === "conversa dois")).toBe(true);
    const idOne = conversations.find((item) => item.title === "conversa um")!.id;
    await second.app.inject({ method: "POST", url: `/api/cyno/conversations/${idOne}/open` });
    await say(second, "de novo na um");
    await replyTo(second, "de novo na um");
    expect((await jsonLines<{ sessionId: string }>(second.messageLog)).at(-1)!.sessionId).toBe(sessionOne);
  });

  it("conversas trabalham ao mesmo tempo: abre outra com uma ocupada, fala nela, e cada uma tem processo, pasta, sessão e chat", async () => {
    const test = await setup();
    const list = async () => (await test.app.inject({ method: "GET", url: "/api/cyno/conversations" })).json<CynoConversationsResponse>().conversations;
    await say(test, "[lento] assunto demorado");
    await waitStatus(test, "working");

    expect((await test.app.inject({ method: "POST", url: "/api/cyno/new-conversation" })).statusCode).toBe(200);
    expect((await snapshot(test)).state.status).toBe("sleeping");
    expect((await snapshot(test)).entries).toEqual([]);
    expect((await say(test, "assunto rápido")).statusCode).toBe(202);
    await replyTo(test, "assunto rápido");

    const conversations = await list();
    const slow = conversations.find((item) => item.title.includes("demorado"))!;
    expect(slow.working).toBe(true);
    expect((await snapshot(test)).entries.some((entry) => entry.kind === "chat" && entry.text.includes("demorado"))).toBe(false);
    const spawns = await jsonLines<Spawn>(test.spawnLog);
    expect(spawns).toHaveLength(2);
    // Cada processo anota ao subir: qual escreve primeiro depende de quem subiu mais depressa.
    const folders = spawns.map((spawn) => spawn.cwd);
    expect(folders).toContain(path.join(test.dataDir, "platform", "cyno"));
    expect(folders.some((folder) => folder.includes(path.join("platform", "cyno", "conversas")))).toBe(true);
    expect(new Set((await jsonLines<{ sessionId: string }>(test.messageLog)).map((message) => message.sessionId)).size).toBe(2);

    // A que trabalha não sai da lista; abri-la volta o chat dela, ainda trabalhando.
    expect((await test.app.inject({ method: "DELETE", url: `/api/cyno/conversations/${slow.id}` })).statusCode).toBe(409);
    expect((await test.app.inject({ method: "POST", url: "/api/cyno/conversations/nao-existe/open" })).statusCode).toBe(404);
    const opened = await test.app.inject({ method: "POST", url: `/api/cyno/conversations/${slow.id}/open` });
    expect(opened.statusCode).toBe(200);
    expect(opened.json<CynoSnapshot>().state.status).toBe("working");
  });

  it("as conversas de antes dividem um processo: com uma trabalhando, falar em outra delas dá 409 com a explicação", async () => {
    // Uma pasta de dados já criada, com a lista de conversas no formato de antes (sem processo próprio).
    const seed = await setup();
    await seed.app.close();
    const dir = seed.dataDir;
    await mkdir(path.join(dir, "platform", "cyno"), { recursive: true });
    const old = (id: string, title: string) => ({ id, title, logAgentId: id === "principal" ? "cyno" : `cynoc-${id}`, createdAt: "2026-11-01T10:00:00.000Z", updatedAt: "2026-11-01T10:00:00.000Z" });
    await writeFile(path.join(dir, "platform", "cyno", "conversas.json"), JSON.stringify({ activeId: "principal", items: [old("principal", "antiga um"), old("aaaa1111", "antiga dois")] }));
    const test = await setup({ dataDir: dir });
    await say(test, "[lento] ocupa");
    await waitStatus(test, "working");
    expect((await test.app.inject({ method: "POST", url: "/api/cyno/conversations/aaaa1111/open" })).statusCode).toBe(200);
    const refused = await say(test, "agora aqui");
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ error: string }>().error).toContain("Outra conversa antiga");
  });

  it("arquivos criados no turno: só o que está na pasta de trabalho vira anexo; apagar leva o original que não mudou", async () => {
    const test = await setup();
    const folder = path.join(test.dataDir, "platform", "cyno");
    await mkdir(path.join(folder, "logs"), { recursive: true });
    await writeFile(path.join(folder, "historia.md"), "# Era uma vez");
    await writeFile(path.join(folder, "CLAUDE.md"), "instruções");
    await writeFile(path.join(test.dataDir, "fora.txt"), "fora");
    expect(writtenPath("write_file", { Path: "x.md" })).toBe("x.md");
    expect(writtenPath("Read", { file_path: "x.md" })).toBeUndefined();
    const found = await createdFiles(["historia.md", path.join(folder, "historia.md"), "CLAUDE.md", "../../fora.txt", "sumiu.txt", "logs"], folder);
    expect(found.map((file) => path.basename(file))).toEqual(["historia.md"]);
    const meta = await test.app.cyno.attachments.adopt(found[0]!, "text/markdown", "Histórias");
    // A entrega mora na biblioteca do Cyno (não na pasta de trabalho), e a mesma não entra duas vezes.
    expect(test.app.cyno.library.list()).toMatchObject([{ fileName: "historia.md", folder: "Histórias", createdBy: "cyno" }]);
    expect((await test.app.cyno.attachments.adopt(found[0]!, "text/markdown")).id).toBe(meta.id);
    expect((await test.app.cyno.attachments.find(meta.id))!.file).toContain(path.join("library", "files"));
    await test.app.cyno.attachments.remove(meta.id);
    expect(test.app.cyno.library.list()).toEqual([]);
    expect(await test.app.cyno.attachments.isDeleted(meta.id)).toBe(true);
    await expect(readFile(found[0]!, "utf8")).rejects.toThrow();
  });

  it("imagem criada por ferramenta de workspace: a prévia vai para a pasta do Cyno e a imagem chega ao chat", async () => {
    const test = await setup();
    await say(test, "[capa] faz uma capa");
    const attached = async () => (await snapshot(test)).entries.flatMap((entry) => (entry.kind === "chat" ? (entry.attachments ?? []) : [])).map((item) => item.name);
    await expect.poll(attached, { timeout: 30_000 }).toEqual(["Capa.png"]);
    const reply = (await snapshot(test)).entries.find((entry) => entry.kind === "chat" && (entry.attachments?.length ?? 0) > 0);
    const relative = /"(previa\/[^"]+)"/.exec(reply?.kind === "chat" ? reply.text : "")![1]!;
    expect((await readFile(path.join(test.dataDir, "platform", "cyno", relative))).length).toBeGreaterThan(0);
  });

  it("entregas: o que o Cyno criou aparece na raiz Entregas dos Arquivos, na Mídia do Cyno e pode ser trazido para um workspace", async () => {
    const test = await setup();
    const folder = path.join(test.dataDir, "platform", "cyno");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "plano.md"), "# Plano");
    await test.app.cyno.attachments.adopt(path.join(folder, "plano.md"), "text/markdown", "Semana");
    const get = async <T>(url: string) => (await test.app.inject({ method: "GET", url })).json<T>();
    const { roots } = await get<{ roots: { id: string; writable: boolean }[] }>("/api/w/principal/files/roots");
    expect(roots[0]).toMatchObject({ id: "entregas", writable: false });
    const list = async (at: string) => (await get<{ entries: { name: string; kind: string }[] }>(`/api/w/principal/files/list?root=entregas&path=${encodeURIComponent(at)}`)).entries.map((entry) => `${entry.kind}:${entry.name}`);
    expect(await list("")).toEqual(["dir:Cyno"]);
    expect(await list("Cyno/Semana")).toEqual(["file:plano.md"]);
    expect(await get<{ text: string; view: string }>(`/api/w/principal/files/read?root=entregas&path=${encodeURIComponent("Cyno/Semana/plano.md")}`)).toMatchObject({ view: "markdown", text: "# Plano" });
    expect((await test.app.inject({ method: "POST", url: "/api/w/principal/files/delete", payload: { root: "entregas", path: "Cyno" } })).statusCode).toBeGreaterThanOrEqual(400);
    const [item] = await get<{ id: string; fileName: string }[]>("/api/cyno/library");
    expect(item).toMatchObject({ fileName: "plano.md" });
    expect((await test.app.inject({ method: "GET", url: `/api/cyno/library/${item!.id}/file` })).body).toBe("# Plano");
    const brought = await test.app.inject({ method: "POST", url: "/api/w/principal/media/bring", payload: { workspace: "@cyno", mediaId: item!.id } });
    expect(brought.statusCode).toBe(201);
    expect(brought.json<{ note: string }>().note).toContain("Veio de Cyno");
  });

  it("anexos: o arquivo vai para a pasta da conversa, o Cyno recebe o caminho, o chat mostra e dá para entregar a um workspace", async () => {
    const shown: { path: string; kind: string }[] = [];
    const test = await setup({ reveal: async (target) => void shown.push(target) });
    const upload = await test.app.inject({ method: "POST", url: "/api/cyno/attachments?fileName=..%2F..%2Fnotas%3F.txt", headers: { "content-type": "text/plain" }, payload: "conteúdo do anexo" });
    expect(upload.statusCode).toBe(201);
    const file = upload.json<{ id: string; name: string; mime: string; size: number }>();
    expect(file).toMatchObject({ name: "notas_.txt", mime: "text/plain" });

    expect((await test.app.inject({ method: "POST", url: "/api/cyno/messages", payload: { attachments: ["0123456789ab"] } })).statusCode).toBe(400);
    expect((await test.app.inject({ method: "POST", url: "/api/cyno/messages", payload: { text: "" } })).statusCode).toBe(400);
    expect((await test.app.inject({ method: "POST", url: "/api/cyno/messages", payload: { attachments: [file.id] } })).statusCode).toBe(202);
    const delivered = path.join(test.dataDir, "platform", "cyno", "anexos", `${file.id}-notas_.txt`);
    const sent = await waitEntry(test, (entry) => entry.kind === "chat" && entry.from === "agent");
    expect(sent).toBeTruthy();
    expect(await readFile(delivered, "utf8")).toBe("conteúdo do anexo");
    const received = (await jsonLines<{ text: string }>(test.messageLog)).at(-1)!.text;
    expect(received).toContain(delivered);
    expect(received).toContain(`id ${file.id}`);
    const spoken = (await snapshot(test)).entries.find((entry) => entry.kind === "chat" && entry.from === "user")!;
    expect(spoken.kind === "chat" && spoken.attachments).toEqual([file]);

    const served = await test.app.inject({ method: "GET", url: `/api/cyno/attachments/${file.id}` });
    expect(served.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(served.headers["content-disposition"]).toBe("inline");
    expect((await test.app.inject({ method: "GET", url: `/api/cyno/attachments/${file.id}?download=1` })).headers["content-disposition"]).toContain("attachment");
    const piece = await test.app.inject({ method: "GET", url: `/api/cyno/attachments/${file.id}`, headers: { range: "bytes=0-4" } });
    expect([piece.statusCode, piece.body]).toEqual([206, "conte"]);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/attachments/..%2F..%2Fx" })).statusCode).toBe(404);

    const give = test.app.cyno.tools().find((tool) => tool.name === "attachment_to_workspace")!;
    const given = await give.call({ attachment_id: file.id, workspace: "principal" } as never);
    expect(given.isError).toBeUndefined();
    expect(test.app.workspaces.get("principal").media.list({}).map((item) => item.fileName)).toContain("notas_.txt");

    // A lista da conversa e a limpeza: apagar tira o original e a cópia, e a fala continua com o arquivo marcado.
    const conversation = (await test.app.inject({ method: "GET", url: "/api/cyno/conversations" })).json<CynoConversationsResponse>().conversations.find((item) => item.active)!;
    const files = async () => (await test.app.inject({ method: "GET", url: `/api/cyno/conversations/${conversation.id}/files` })).json<{ files: { id: string; deleted?: boolean }[] }>().files;
    expect((await files()).map((item) => [item.id, item.deleted])).toEqual([[file.id, undefined]]);
    // Salvar uma cópia: vai para os Downloads com o nome de verdade, sem sobrescrever; de outro aparelho, não.
    const copy = () => test.app.inject({ method: "POST", url: `/api/cyno/attachments/${file.id}/copy`, headers: { host: "127.0.0.1" } });
    expect((await copy()).json()).toEqual({ name: "notas_.txt" });
    expect((await copy()).json()).toEqual({ name: "notas_ (2).txt" });
    expect(await readFile(path.join(test.dataDir, "downloads", "notas_.txt"), "utf8")).toBe("conteúdo do anexo");
    expect(shown.map((target) => [target.kind, path.basename(target.path)])).toEqual([["file", "notas_.txt"], ["file", "notas_ (2).txt"]]);
    expect((await test.app.inject({ method: "POST", url: `/api/cyno/attachments/${file.id}/copy`, headers: { host: "192.168.0.10" } })).statusCode).toBe(403);
    expect(shown).toHaveLength(2);
    expect((await test.app.inject({ method: "DELETE", url: `/api/cyno/attachments/${file.id}` })).statusCode).toBe(204);
    expect((await files())[0]!.deleted).toBe(true);
    await expect(access(delivered)).rejects.toThrow();
    expect((await test.app.inject({ method: "GET", url: `/api/cyno/attachments/${file.id}` })).statusCode).toBe(404);
    expect((await test.app.inject({ method: "DELETE", url: `/api/cyno/attachments/${file.id}` })).statusCode).toBe(404);

    // O que entrou na caixa e nunca foi enviado sai depois de um dia; o enviado nunca é varrido.
    const unsent = (await test.app.inject({ method: "POST", url: "/api/cyno/attachments?fileName=rascunho.txt", headers: { "content-type": "text/plain" }, payload: "x" })).json<{ id: string }>();
    expect(await test.app.cyno.attachments.sweepUnsent(Date.now())).toBe(0);
    expect(await test.app.cyno.attachments.sweepUnsent(Date.now() + 25 * 3_600_000)).toBe(1);
    expect(await test.app.cyno.attachments.find(unsent.id)).toBeUndefined();
  });

  it("nunca renova a conversa sozinho: muitas mensagens seguidas ficam na mesma sessão", async () => {
    const test = await setup();
    for (const n of [1, 2, 3, 4]) {
      await say(test, `mensagem ${n}`);
      await replyTo(test, `eco: mensagem ${n}`);
    }
    const messages = await jsonLines<{ sessionId: string }>(test.messageLog);
    expect(messages).toHaveLength(4);
    expect(new Set(messages.map((message) => message.sessionId)).size).toBe(1);
  });

  it("mensagem vazia: 400; motor simulado: 409 com a explicação", async () => {
    const test = await setup();
    expect((await say(test, "   ")).statusCode).toBe(400);
    await test.app.inject({ method: "PUT", url: "/api/cyno/model", payload: { choice: { engine: "mock" } } });
    const blocked = await say(test, "oi");
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json<{ error: string }>().error).toContain("Cyno");
  });
});

describe("Cyno: motor e modelo", () => {
  it("trocar o modelo vale nos modelos padrão globais e no estado; mexer nos modelos gerais não apaga o do Cyno", async () => {
    const test = await setup();
    const changed = await test.app.inject({ method: "PUT", url: "/api/cyno/model", payload: { choice: { engine: "claude", model: "opus", effort: "high" } } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json<CynoState>().choice).toEqual({ engine: "claude", model: "opus", effort: "high" });
    const models = (await test.app.inject({ method: "GET", url: "/api/settings/models" })).json<{ defaults: { cyno?: unknown; maestro: unknown; agentes: unknown; subagentes: unknown } }>();
    expect(models.defaults.cyno).toEqual({ engine: "claude", model: "opus", effort: "high" });
    // A tela de modelos padrão manda o objeto sem `cyno`: o escolhido continua.
    const withoutCyno = Object.fromEntries(Object.entries(models.defaults).filter(([key]) => key !== "cyno"));
    const saved = await test.app.inject({ method: "PUT", url: "/api/settings/models", payload: { defaults: withoutCyno } });
    expect(saved.json<{ defaults: { cyno?: unknown } }>().defaults.cyno).toEqual({ engine: "claude", model: "opus", effort: "high" });
    // A próxima subida usa o modelo escolhido.
    await say(test, "oi");
    await replyTo(test, "oi");
    const [spawn] = await jsonLines<Spawn>(test.spawnLog);
    expect(spawn!.argv[spawn!.argv.indexOf("--model") + 1]).toBe("opus");
  });

  it("trocar de motor funciona (Gemini) e avisa no chat que a conversa recomeça; o modelo inválido é recusado", async () => {
    const test = await setup();
    const bad = await test.app.inject({ method: "PUT", url: "/api/cyno/model", payload: { choice: { engine: "claude", model: "--perigoso" } } });
    expect(bad.statusCode).toBe(400);
    await test.app.inject({ method: "PUT", url: "/api/cyno/model", payload: { choice: { engine: "gemini", model: "gemini-3.8-flash-medium" } } });
    const { entries, state } = await snapshot(test);
    expect(state.choice.engine).toBe("gemini");
    expect(entries.some((entry) => entry.kind === "status" && entry.message.includes("Motor trocado"))).toBe(true);
    await say(test, "oi gemini");
    await waitEntry(test, (entry) => entry.kind === "chat" && entry.from === "agent");
    const [spawn] = await jsonLines<Spawn>(test.spawnLog);
    expect(spawn!.cwd).toBe(path.join(test.dataDir, "platform", "cyno"));
    // O Antigravity lê o GEMINI.md e o `.agents/mcp_config.json` da pasta do Cyno (nunca o ~/.gemini do dono).
    await expect(readFile(path.join(spawn!.cwd, "GEMINI.md"), "utf8")).resolves.toContain("Você é o Cyno");
    expect((await snapshot(test)).state.error).toBeUndefined();
  });
});

describe("Cyno: gastos", () => {
  it("o turno do Cyno entra no histórico de gastos como \"Cyno · plataforma\"", async () => {
    const test = await setup();
    await say(test, "gasta um turno");
    await replyTo(test, "gasta um turno");
    // O turno é gravado ao terminar; espera a fila de escrita.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const history = (await test.app.inject({ method: "GET", url: "/api/w/principal/usage/history?groupBy=agent" })).json<{ groups: { key: string; label: string }[] }>();
    expect(history.groups.some((group) => group.key === "cyno" && group.label === "Cyno · plataforma")).toBe(true);
  });
});

describe("Cyno: fichas dos workspaces", () => {
  it("GET /api/cyno/cards: a ficha de cada workspace; PUT escreve a frase (400 acima de 280, 404 sem workspace)", async () => {
    const test = await setup();
    const { cards } = (await test.app.inject({ method: "GET", url: "/api/cyno/cards" })).json<{ cards: Card[] }>();
    const principal = cards.find((card) => card.workspace === "principal")!;
    expect(principal).toBeDefined();
    expect(principal.summary.summary).toBe("");
    expect(principal.team.maestro.engine).toBeDefined();

    const put = await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "Faz posts e comentários." } });
    expect(put.statusCode).toBe(200);
    expect(put.json<Card>().summary).toMatchObject({ summary: "Faz posts e comentários.", by: "dono" });
    // Gravou no card.json do workspace.
    expect(JSON.parse(await readFile(path.join(test.dataDir, "workspaces", "principal", "card.json"), "utf8"))).toMatchObject({ summary: "Faz posts e comentários.", by: "dono" });
    expect((await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "x".repeat(281) } })).statusCode).toBe(400);
    expect((await test.app.inject({ method: "PUT", url: "/api/cyno/cards/nada", payload: { summary: "oi" } })).statusCode).toBe(404);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/waiting" })).json()).toEqual({ items: expect.any(Array) });
  });

  it("a sugestão de uma IA sobre a frase do dono vira proposta; o dono ignora", async () => {
    const test = await setup();
    await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "Frase do dono." } });
    await test.app.workspaces.get("principal").cardSummary.write("Sugestão do Maestro.", "maestro");
    const card = (await test.app.inject({ method: "GET", url: "/api/cyno/cards" })).json<{ cards: Card[] }>().cards.find((entry) => entry.workspace === "principal")!;
    expect(card.summary).toMatchObject({ summary: "Frase do dono.", proposal: { summary: "Sugestão do Maestro.", by: "maestro" } });
    const dismissed = await test.app.inject({ method: "DELETE", url: "/api/cyno/cards/principal/proposal" });
    expect(dismissed.json<Card>().summary.proposal).toBeUndefined();
  });

  it("o digest das fichas abre a conversa; as mensagens seguintes só levam o que mudou (por código), e nada mudou = nada vai", async () => {
    const test = await setup();
    await say(test, "primeira");
    await replyTo(test, "primeira");
    const messages = () => jsonLines<{ sessionId: string; text: string }>(test.messageLog);
    const first = (await messages())[0]!;
    expect(first.text).toContain("[Platform context, built by code with no AI.");
    expect(first.text).toContain("## principal ·");
    expect(first.text.endsWith("\n\nprimeira")).toBe(true);

    // Nada mudou: a segunda vai pura.
    await say(test, "segunda");
    await replyTo(test, "segunda");
    expect((await messages())[1]!.text).toBe("segunda");

    // O dono escreve a frase: a próxima mensagem leva a linha do que mudou, uma vez só.
    await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "Posts do perfil." } });
    await say(test, "terceira");
    await replyTo(test, "terceira");
    expect((await messages())[2]!.text).toBe("terceira\n\n(Workspace changes since your last message, by code: principal: the 'what it does' sentence changed)");
    await say(test, "quarta");
    await replyTo(test, "quarta");
    expect((await messages())[3]!.text).toBe("quarta");
  });

  it("\"Nova conversa\" recomeça com o digest das fichas (e só ele)", async () => {
    const test = await setup();
    await say(test, "conversa velha");
    await replyTo(test, "conversa velha");
    await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "Faço posts do perfil." } });
    await test.app.inject({ method: "POST", url: "/api/cyno/new-conversation" });
    await say(test, "conversa nova");
    await replyTo(test, "conversa nova");
    const last = (await jsonLines<{ text: string }>(test.messageLog)).at(-1)!;
    expect(last.text).toContain("Faz: Faço posts do perfil.");
    expect(last.text).not.toContain("Workspace changes since");
    expect(last.text).not.toContain("conversa velha");
  });

  it("list_workspaces, get_workspace_card e set_workspace_summary do Cyno leem as fichas e escrevem a frase", async () => {
    const test = await setup();
    const tools = test.app.cyno.tools();
    const run = (name: string, input: object) => tools.find((tool) => tool.name === name)!.call(input as never);
    expect((await run("list_workspaces", {})).text).toContain("principal");
    expect((await run("set_workspace_summary", { workspace: "principal", text: "Escrita pelo Cyno." })).text).toMatch(/^Saved/);
    expect((await run("get_workspace_card", { workspace: "principal" })).text).toContain("Faz: Escrita pelo Cyno.");
    expect(test.app.workspaces.get("principal").cardSummary.get()).toMatchObject({ summary: "Escrita pelo Cyno.", by: "cyno" });
  });

  it("o websocket avisa (`cyno:cards`) quando a ficha de um workspace muda", async () => {
    const test = await setup();
    const { port } = test.app.server.address() as AddressInfo;
    const events: CynoServerEvent[] = [];
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/cyno/ws`);
    socket.on("message", (data) => {
      const event = parseCynoEvent(JSON.parse(String(data)));
      if (event) events.push(event);
    });
    await new Promise<void>((resolve) => socket.once("open", () => resolve()));
    await test.app.inject({ method: "GET", url: "/api/cyno/cards" });
    await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "Muda a ficha." } });
    const deadline = Date.now() + 8000;
    while (!events.some((event) => event.type === "cyno:cards" && event.workspaces.includes("principal"))) {
      if (Date.now() > deadline) throw new Error("cyno:cards não chegou");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    socket.close();
  });
});

describe("Cyno: depois de um reinício e as configurações", () => {
  it("o que mudou durante a queda chega como novidade na primeira mensagem depois de voltar (cursor do delta em disco)", async () => {
    const first = await setup();
    await say(first, "antes da queda");
    await replyTo(first, "antes da queda");
    await first.app.close();
    const seenFile = path.join(first.dataDir, "platform", "cyno", "cards-seen.json");
    const seen = JSON.parse(await readFile(seenFile, "utf8")) as Record<string, { waiting: number }>;
    const id = Object.keys(seen)[0]!;
    // Durante a queda "aconteceu" algo: a ficha de antes tinha 5 itens esperando, agora tem 0.
    seen[id]!.waiting = 5;
    await (await import("node:fs/promises")).writeFile(seenFile, JSON.stringify(seen));

    const second = await setup({ dataDir: first.dataDir, fakeState: first.fakeState });
    await say(second, "depois da queda");
    await replyTo(second, "depois da queda");
    const messages = await jsonLines<{ text: string }>(second.messageLog);
    expect(messages.some((message) => message.text.includes(`${id}: -5 waiting for you (now 0)`))).toBe(true);
  });

  it("configurações: lê, grava só o que veio e não limita quantas vezes o dono fala no dia", async () => {
    const test = await setup();
    const initial = (await test.app.inject({ method: "GET", url: "/api/cyno/settings" })).json() as { settings: { idleMinutes: number; digest: { enabled: boolean } } };
    expect(initial.settings).toMatchObject({ idleMinutes: 10, digest: { enabled: false } });
    expect(initial.settings).not.toHaveProperty("dailyTurnCap");
    const saved = await test.app.inject({ method: "PATCH", url: "/api/cyno/settings", payload: { digest: { enabled: true } } });
    expect(saved.json()).toMatchObject({ settings: { idleMinutes: 10, digest: { enabled: true, time: "08:00" } } });
    expect((await test.app.inject({ method: "PATCH", url: "/api/cyno/settings", payload: { idleMinutes: 0 } })).statusCode).toBe(400);
    expect((await say(test, "um")).statusCode).toBe(202);
    await replyTo(test, "um");
  });
});

describe("Cyno: atrás da senha do app", () => {
  it("sem sessão, as rotas e o websocket recusam; com sessão, funcionam", async () => {
    const test = await setup({ password: "senha-de-teste-1" });
    expect((await test.app.inject({ method: "GET", url: "/api/cyno" })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "POST", url: "/api/cyno/messages", payload: { text: "oi" } })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "POST", url: "/api/cyno/new-conversation" })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "PUT", url: "/api/cyno/model", payload: { choice: { engine: "claude" } } })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/cards" })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno/waiting" })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "PUT", url: "/api/cyno/cards/principal", payload: { summary: "x" } })).statusCode).toBe(401);
    expect((await test.app.inject({ method: "DELETE", url: "/api/cyno/cards/principal/proposal" })).statusCode).toBe(401);

    // O websocket sem cookie nem abre.
    const host = `127.0.0.1:${test.port}`;
    const status = await new Promise<number>((resolve, reject) => {
      const socket = new WebSocket(`ws://${host}/api/cyno/ws`);
      socket.once("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
      socket.once("open", () => reject(new Error("abriu sem senha")));
      socket.once("error", () => undefined);
    });
    expect(status).toBe(401);

    const login = await test.app.inject({ method: "POST", url: "/api/auth/login", payload: { password: "senha-de-teste-1" } });
    const cookie = String(([] as unknown[]).concat(login.headers["set-cookie"])[0]).split(";")[0]!;
    expect(cookie.startsWith(`${AUTH_COOKIE}=`)).toBe(true);
    expect((await test.app.inject({ method: "GET", url: "/api/cyno", headers: { cookie } })).statusCode).toBe(200);
  });
});

describe("Cyno: websocket", () => {
  it("manda o snapshot ao conectar e depois a fala, o trabalho e a resposta ao vivo", async () => {
    const test = await setup();
    const { port } = test.app.server.address() as AddressInfo;
    const events: CynoServerEvent[] = [];
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/cyno/ws`);
    socket.on("message", (data) => {
      const event = parseCynoEvent(JSON.parse(String(data)));
      if (event) events.push(event);
    });
    await new Promise<void>((resolve) => socket.once("open", () => resolve()));
    const waitFor = async (predicate: (event: CynoServerEvent) => boolean) => {
      const deadline = Date.now() + 8000;
      while (!events.some(predicate)) {
        if (Date.now() > deadline) throw new Error("evento do websocket não chegou");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    await waitFor((event) => event.type === "cyno:snapshot");
    expect(events[0]).toMatchObject({ type: "cyno:snapshot", state: { status: "sleeping" }, entries: [] });
    await say(test, "[workspaces] ao vivo");
    await waitFor((event) => event.type === "cyno:log" && event.entry.kind === "chat" && event.entry.from === "user");
    await waitFor((event) => event.type === "cyno:log" && event.entry.kind === "tool" && event.entry.name.endsWith("list_workspaces"));
    await waitFor((event) => event.type === "cyno:log" && event.entry.kind === "chat" && event.entry.from === "agent");
    const statuses = events.flatMap((event) => (event.type === "cyno:status" ? [event.state.status] : []));
    expect(statuses).toContain("waking");
    expect(statuses).toContain("working");
    socket.close();
  });
});
