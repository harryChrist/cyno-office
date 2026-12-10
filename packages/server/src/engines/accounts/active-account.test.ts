import { ENGINE_ACTIVE_ACCOUNT_PATH, ENGINE_ACCOUNTS_PATH, type EngineAccountsResponse } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { useTestApp } from "../../dev/test-app";
import { useTempDirs } from "../../dev/test-utils";
import { EngineAccountStore } from "./account-store";
import { agentAccountFor, agentLoginKey } from "./agent-account";
import { AGY_LIVE_TARGET, agySlotTarget } from "./agy-vault";
import { MemoryCredentialStore } from "../../platform/windows-credentials";

const setupApp = useTestApp();
const tempDir = useTempDirs();

describe("conta em uso do motor", () => {
  it("vale para o agente sem conta própria, é lembrada e volta à padrão quando a conta some", async () => {
    const dataDir = await tempDir();
    const realHomeDir = await tempDir();
    const store = await EngineAccountStore.open(dataDir, { realHomeDir });
    const work = await store.create("claude", "Trabalho");
    const other = await store.create("claude", "Reserva");
    await store.setActive("claude", work.id);
    const reopened = await EngineAccountStore.open(dataDir, { realHomeDir });
    const accounts = { store: reopened, platform: "linux" as const };
    expect(agentAccountFor({ engine: "claude" }, accounts).account?.id).toBe(work.id);
    expect(agentAccountFor({ engine: "claude", account: other.id }, accounts).account?.id).toBe(other.id);
    await reopened.remove(work.id);
    expect(reopened.activeId("claude")).toBeUndefined();
    expect(agentAccountFor({ engine: "claude" }, accounts)).toEqual({});
    await expect(reopened.setActive("claude", "nao-existe")).rejects.toThrow("não encontrada");
  });

  it("troca pela API; no Windows o Antigravity não troca", async () => {
    const test = await setupApp({ engineAccounts: { platform: "win32" } });
    const created = (await test.app.inject({ method: "POST", url: ENGINE_ACCOUNTS_PATH, payload: { engine: "claude", label: "Reserva" } })).json<{ account: { id: string } }>().account;
    const put = (engine: string, id: string) => test.app.inject({ method: "PUT", url: ENGINE_ACTIVE_ACCOUNT_PATH, payload: { engine, id } });
    const used = (body: EngineAccountsResponse) => body.accounts.filter((account) => account.active).map((account) => `${account.engine}:${account.id}`).sort();
    expect(used((await put("claude", created.id)).json())).toEqual([`claude:${created.id}`, "gemini:padrao"].sort());
    expect(used((await put("claude", "padrao")).json())).toEqual(["claude:padrao", "gemini:padrao"]);
    const gemini = (await test.app.inject({ method: "POST", url: ENGINE_ACCOUNTS_PATH, payload: { engine: "gemini", label: "Outra" } })).json<{ account: { id: string } }>().account;
    expect((await put("gemini", gemini.id)).statusCode).toBe(400);
  });

  it("no Windows com o Gerenciador de Credenciais o Antigravity troca pelo login guardado de cada conta", async () => {
    const credentials = new MemoryCredentialStore();
    credentials.entries.set(AGY_LIVE_TARGET, "login-pessoal");
    const test = await setupApp({
      engineAccounts: { platform: "win32", credentials, realHomeDir: await tempDir() },
      engineTools: { probe: async () => ({ ok: false, stdout: "" }) },
    });
    const list = async () => (await test.app.inject({ method: "GET", url: ENGINE_ACCOUNTS_PATH })).json<EngineAccountsResponse>();
    const put = (engine: string, id: string) => test.app.inject({ method: "PUT", url: ENGINE_ACTIVE_ACCOUNT_PATH, payload: { engine, id } });
    const geminiActive = (body: EngineAccountsResponse) => body.accounts.find((account) => account.engine === "gemini" && account.active)?.id;
    expect((await list()).loginSwap).toEqual(["gemini"]);

    const work = (await test.app.inject({ method: "POST", url: ENGINE_ACCOUNTS_PATH, payload: { engine: "gemini", label: "Trabalho" } })).json<{ account: { id: string } }>().account;
    // Sem login guardado: não entra em uso e o login do agy fica como está.
    const refused = await put("gemini", work.id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ error: string }>().error).toMatch(/Entrar/);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");

    // Com login guardado: troca o login do agy e marca a conta em uso; a lista mostra quem tem login guardado.
    credentials.entries.set(agySlotTarget(work.id), "login-trabalho");
    const switched = await put("gemini", work.id);
    expect(switched.statusCode).toBe(200);
    expect(geminiActive(switched.json())).toBe(work.id);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-trabalho");
    expect(credentials.entries.get(agySlotTarget("padrao"))).toBe("login-pessoal");
    expect((await list()).accounts.find((account) => account.engine === "gemini" && account.isDefault)?.loggedIn).toBe(true);

    // A conta em uso não pode ser apagada; depois de voltar à padrão, apagar leva junto o login guardado dela.
    expect((await test.app.inject({ method: "DELETE", url: `${ENGINE_ACCOUNTS_PATH}/${work.id}` })).statusCode).toBe(409);
    expect(geminiActive((await put("gemini", "padrao")).json())).toBe("padrao");
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");
    expect((await test.app.inject({ method: "DELETE", url: `${ENGINE_ACCOUNTS_PATH}/${work.id}` })).statusCode).toBe(204);
    expect(credentials.entries.has(agySlotTarget(work.id))).toBe(false);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");
  });

  it("no Windows o agente do Antigravity reinicia quando a conta em uso troca", async () => {
    const dataDir = await tempDir();
    const store = await EngineAccountStore.open(dataDir, { realHomeDir: await tempDir() });
    const work = await store.create("gemini", "Trabalho");
    const accounts = { store, platform: "win32" as const };
    expect(agentLoginKey({ engine: "gemini" }, accounts)).toBe("em-uso:padrao");
    await store.setActive("gemini", work.id);
    expect(agentLoginKey({ engine: "gemini", account: "outra" }, accounts)).toBe(`em-uso:${work.id}`);
    expect(agentLoginKey({ engine: "gemini" }, { store, platform: "linux" })).toBe(work.id);
  });
});
