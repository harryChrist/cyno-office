import { ENGINE_ACTIVE_ACCOUNT_PATH, ENGINE_ACCOUNTS_PATH, type EngineAccountsResponse } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { useTestApp } from "../../dev/test-app";
import { useTempDirs } from "../../dev/test-utils";
import { EngineAccountStore } from "./account-store";
import { agentAccountFor } from "./agent-account";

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
});
