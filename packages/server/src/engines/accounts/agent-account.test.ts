import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { ENGINE_ACCOUNTS_PATH, type Agent, type ApiErrorBody, type EngineAccount, type EngineAccountResponse, type EngineAccountsResponse } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { call } from "../../dev/test-api";
import { API, useTestApp } from "../../dev/test-app";
import { useTempDirs } from "../../dev/test-utils";
import { ClaudeCliAdapter, DEFAULT_AGENT_TOOLS } from "../terminals/claude-adapter";
import { FAKE_CLI } from "../terminals/fake-cli-path";
import { runConfigOf } from "../terminals/manager";
import { agentAccountError, agentAccountFor, singleLoginEngines, SINGLE_LOGIN_ERROR, type AgentAccounts } from "./agent-account";

const setupApp = useTestApp();
const tempDir = useTempDirs();

const trabalho: EngineAccount = { id: "trabalho", engine: "claude", label: "Trabalho", createdAt: "2026-12-01T00:00:00.000Z" };
const google: EngineAccount = { id: "google-2", engine: "gemini", label: "Google 2", createdAt: "2026-12-01T00:00:00.000Z" };

/** Cadastro falso: o ambiente de cada conta diz de quem é. */
function accounts(platform: NodeJS.Platform, list: EngineAccount[] = [trabalho, google]): AgentAccounts {
  return {
    platform,
    store: {
      get: (id) => list.find((account) => account.id === id),
      profileEnv: (account): Record<string, string> => (account.engine === "claude" ? { CLAUDE_CONFIG_DIR: `/perfis/${account.id}` } : { HOME: `/perfis/${account.id}/home` }),
    },
  };
}

describe("conta do agente: regras", () => {
  it("só o Antigravity no Windows tem um login só", () => {
    expect(singleLoginEngines("win32")).toEqual(["gemini"]);
    expect(singleLoginEngines("linux")).toEqual([]);
    expect(singleLoginEngines("darwin")).toEqual([]);
  });

  it("a API aceita conta existente do mesmo motor e recusa o resto, com o motivo", () => {
    expect(agentAccountError("claude", "trabalho", accounts("linux"))).toBeUndefined();
    expect(agentAccountError("gemini", "google-2", accounts("linux"))).toBeUndefined();
    expect(agentAccountError("claude", "google-2", accounts("linux"))).toContain("não encontrada");
    expect(agentAccountError("claude", "sumiu", accounts("linux"))).toContain("não encontrada");
    expect(agentAccountError("freebuff", "trabalho", accounts("linux"))).toContain("não tem contas extras");
    expect(agentAccountError(undefined, "trabalho", accounts("linux"))).toContain("não tem contas extras");
    // Sem cadastro (serviços sem contas): nenhuma conta extra vale.
    expect(agentAccountError("claude", "trabalho", undefined)).toContain("não encontrada");
  });

  it("no Windows a API recusa conta extra num agente do Antigravity (o Claude Code continua aceitando)", () => {
    expect(agentAccountError("gemini", "google-2", accounts("win32"))).toBe(SINGLE_LOGIN_ERROR);
    expect(agentAccountError("claude", "trabalho", accounts("win32"))).toBeUndefined();
  });

  it("a subida usa o ambiente da conta; padrão, motor sem contas e sem conta não mudam nada", () => {
    expect(agentAccountFor({ engine: "claude", account: "trabalho" }, accounts("linux"))).toEqual({ account: trabalho, profileEnv: { CLAUDE_CONFIG_DIR: "/perfis/trabalho" } });
    expect(agentAccountFor({ engine: "gemini", account: "google-2" }, accounts("linux"))).toEqual({ account: google, profileEnv: { HOME: "/perfis/google-2/home" } });
    expect(agentAccountFor({ engine: "claude" }, accounts("linux"))).toEqual({});
    expect(agentAccountFor({ engine: "claude", account: "padrao" }, accounts("linux"))).toEqual({});
    expect(agentAccountFor({ engine: "freebuff", account: "trabalho" }, accounts("linux"))).toEqual({});
  });

  it("conta apagada (ou de outro motor) cai na padrão com aviso", () => {
    const gone = agentAccountFor({ engine: "claude", account: "trabalho" }, accounts("linux", []));
    expect(gone.profileEnv).toBeUndefined();
    expect(gone.warning).toContain("não existe mais");
    expect(agentAccountFor({ engine: "claude", account: "google-2" }, accounts("linux")).warning).toContain("não existe mais");
    expect(agentAccountFor({ engine: "claude", account: "trabalho" }, undefined).warning).toContain("não existe mais");
  });

  it("no Windows a conta extra já gravada num agente do Antigravity fica de lado (padrão, com aviso)", () => {
    const win = agentAccountFor({ engine: "gemini", account: "google-2" }, accounts("win32"));
    expect(win.profileEnv).toBeUndefined();
    expect(win.warning).toContain(SINGLE_LOGIN_ERROR);
    expect(agentAccountFor({ engine: "claude", account: "trabalho" }, accounts("win32")).profileEnv).toEqual({ CLAUDE_CONFIG_DIR: "/perfis/trabalho" });
  });

  it("trocar a conta reinicia o processo (entra na configuração da subida)", () => {
    const ws = { internet: true, browser: true, terminal: false, maestroTerminal: false, approveSensitiveActions: true, allowLocalNetwork: false, allowedDomains: [], blockedDomains: [] };
    const clara = { id: "clara", teamId: "t", name: "Clara", role: "Redatora", instructions: "", engine: "claude" } as unknown as Agent;
    expect(runConfigOf({ ...clara, account: "trabalho" }, ws)).not.toBe(runConfigOf(clara, ws));
    expect(runConfigOf({ ...clara, account: "trabalho" }, ws)).toBe(runConfigOf({ ...clara, account: "trabalho" }, ws));
  });

  it("o adaptador do Claude Code passa o ambiente da conta ao processo (headless e terminal interativo usam o mesmo env)", () => {
    const spec = { agentId: "clara", cwd: "/dados/agents/clara", systemPrompt: "", mcpConfigFile: "/dados/agents/clara/mcp.json", tools: DEFAULT_AGENT_TOOLS };
    expect(new ClaudeCliAdapter().env({ PATH: "/bin" }, { ...spec, profileEnv: { CLAUDE_CONFIG_DIR: "/perfis/trabalho" } }).CLAUDE_CONFIG_DIR).toBe("/perfis/trabalho");
    expect(new ClaudeCliAdapter().env({ PATH: "/bin" }, spec).CLAUDE_CONFIG_DIR).toBeUndefined();
  });
});

describe("conta do agente: API", () => {
  const agentBody = { teamId: "projetox-frontend", name: "Zé", role: "Dev", instructions: "", avatar: { skin: "tone3", hair: "bun", hairColor: "wood-dark", shirt: "mint", pants: "denim" } };

  it("cria e troca a conta; padrão e vazio tiram o campo; conta inexistente ou de outro motor dá 400; trocar o motor volta à padrão", async () => {
    const { app, dataDir } = await setupApp({ engineAccounts: { realHomeDir: await tempDir(), platform: "linux" } });
    const { account } = await call<EngineAccountResponse>(app, "POST", ENGINE_ACCOUNTS_PATH, { engine: "claude", label: "Trabalho" });
    const { account: gemini } = await call<EngineAccountResponse>(app, "POST", ENGINE_ACCOUNTS_PATH, { engine: "gemini", label: "Google 2" });
    expect((await call<EngineAccountsResponse>(app, "GET", ENGINE_ACCOUNTS_PATH)).singleLogin).toBeUndefined();

    const agent = await call<Agent>(app, "POST", `${API}/agents`, { ...agentBody, engine: "claude", account: account.id });
    expect(agent.account).toBe(account.id);
    expect((await call<Agent>(app, "POST", `${API}/agents`, { ...agentBody, name: "Zé 2", engine: "claude", account: "padrao" })).account).toBeUndefined();

    const bad = await call<ApiErrorBody>(app, "PATCH", `${API}/agents/${agent.id}`, { account: "nao-existe" }, 400);
    expect(bad.error).toContain("não encontrada");
    await call(app, "PATCH", `${API}/agents/${agent.id}`, { account: gemini.id }, 400);
    expect((await call<Agent>(app, "PATCH", `${API}/agents/${agent.id}`, { account: "" })).account).toBeUndefined();
    expect((await call<Agent>(app, "PATCH", `${API}/agents/${agent.id}`, { account: account.id })).account).toBe(account.id);
    expect((await call<Agent>(app, "PATCH", `${API}/agents/${agent.id}`, { account: null })).account).toBeUndefined();
    await call(app, "PATCH", `${API}/agents/${agent.id}`, { account: account.id });
    expect((await call<Agent>(app, "PATCH", `${API}/agents/${agent.id}`, { engine: "gemini" })).account).toBeUndefined();
    expect((await call<Agent>(app, "PATCH", `${API}/agents/${agent.id}`, { account: gemini.id })).account).toBe(gemini.id);
    expect(JSON.stringify(agent)).not.toContain(dataDir);
  });

  it("no Windows recusa conta extra do Antigravity num agente, aceita a do Claude Code e a lista avisa o login único", async () => {
    const { app } = await setupApp({ engineAccounts: { realHomeDir: await tempDir(), platform: "win32" } });
    const { account: gemini } = await call<EngineAccountResponse>(app, "POST", ENGINE_ACCOUNTS_PATH, { engine: "gemini", label: "Google 2" });
    const { account: claude } = await call<EngineAccountResponse>(app, "POST", ENGINE_ACCOUNTS_PATH, { engine: "claude", label: "Trabalho" });
    expect((await call<EngineAccountsResponse>(app, "GET", ENGINE_ACCOUNTS_PATH)).singleLogin).toEqual(["gemini"]);
    const refused = await call<ApiErrorBody>(app, "POST", `${API}/agents`, { ...agentBody, engine: "gemini", account: gemini.id }, 400);
    expect(refused.error).toBe(SINGLE_LOGIN_ERROR);
    expect((await call<Agent>(app, "POST", `${API}/agents`, { ...agentBody, engine: "gemini", account: "padrao" })).account).toBeUndefined();
    expect((await call<Agent>(app, "POST", `${API}/agents`, { ...agentBody, name: "Zé 2", engine: "claude", account: claude.id })).account).toBe(claude.id);
  });
});

/** Porta livre para o server (a URL do MCP vai na configuração antes do listen). */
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

describe("conta do agente: subida do terminal", () => {
  it("o processo do Claude Code sobe com o CLAUDE_CONFIG_DIR da conta; apagada a conta, volta à padrão", async () => {
    const dir = await tempDir();
    const port = await freePort();
    const spawnLog = path.join(dir, "spawns.jsonl");
    // Sem o CLAUDE_CONFIG_DIR de quem roda os testes: a conta padrão é a ausência dele.
    const { CLAUDE_CONFIG_DIR: _own, ...baseEnv } = process.env;
    const testApp = await setupApp({
      engineAccounts: { realHomeDir: await tempDir(), platform: "linux" },
      terminals: {
        mcpUrl: `http://127.0.0.1:${port}/mcp`,
        idleMs: 0,
        maxRetries: 1,
        backoffMs: () => 10,
        stopGraceMs: 2000,
        claude: { command: process.execPath, prefixArgs: [FAKE_CLI] },
        env: { ...baseEnv, FAKE_CLI_STATE: path.join(dir, "fake-state"), FAKE_CLI_LOG: spawnLog },
      },
    });
    await testApp.app.listen({ port, host: "127.0.0.1" });
    const { app } = testApp;
    const { account } = await call<EngineAccountResponse>(app, "POST", ENGINE_ACCOUNTS_PATH, { engine: "claude", label: "Trabalho" });
    await call(app, "PATCH", `${API}/agents/beto`, { engine: "claude", account: account.id });
    await call(app, "POST", `${API}/agents/beto/terminal/start`, undefined, 200);
    await call(app, "POST", `${API}/agents/beto/terminal/stop`, undefined, 200);
    await call(app, "DELETE", `${ENGINE_ACCOUNTS_PATH}/${account.id}`);
    await call(app, "POST", `${API}/agents/beto/terminal/start`, undefined, 200);
    await call(app, "POST", `${API}/agents/beto/terminal/stop`, undefined, 200);

    const spawns = (await readFile(spawnLog, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as { env: Record<string, string | undefined> });
    expect(spawns).toHaveLength(2);
    const configDir = spawns[0]!.env.CLAUDE_CONFIG_DIR ?? "";
    expect(path.basename(configDir)).toBe(account.id);
    expect(configDir.startsWith(testApp.dataDir)).toBe(true);
    expect(spawns[1]!.env.CLAUDE_CONFIG_DIR).toBeUndefined();
  });
});
