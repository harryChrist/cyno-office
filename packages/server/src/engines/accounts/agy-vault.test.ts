import { describe, expect, it } from "vitest";
import { useTempDirs } from "../../dev/test-utils";
import { cmdkeyListed, MemoryCredentialStore } from "../../platform/windows-credentials";
import { EngineAccountStore } from "./account-store";
import { AGY_LIVE_TARGET, AgyLoginVault, agySlotTarget } from "./agy-vault";

const tempDir = useTempDirs();

async function setup() {
  const store = await EngineAccountStore.open(await tempDir(), { realHomeDir: await tempDir() });
  const credentials = new MemoryCredentialStore();
  return { store, credentials, vault: new AgyLoginVault(credentials, store) };
}

describe("troca de contas do Antigravity no Windows (login guardado por conta)", () => {
  it("entrar guarda o login em uso, o novo vira a conta em uso e a troca põe cada login de volta no lugar", async () => {
    const { store, credentials, vault } = await setup();
    const extra = await store.create("gemini", "Trabalho");
    credentials.entries.set(AGY_LIVE_TARGET, "login-pessoal");

    // Entrar na conta extra: o login em uso fica guardado na padrão e sai do lugar (o agy pede login).
    expect(await vault.beginLogin()).toBe("padrao");
    expect(credentials.entries.get(agySlotTarget("padrao"))).toBe("login-pessoal");
    expect(credentials.entries.has(AGY_LIVE_TARGET)).toBe(false);

    // O agy gravou o login novo: ele é guardado na conta extra, que passa a ser a em uso.
    credentials.entries.set(AGY_LIVE_TARGET, "login-trabalho");
    await vault.finishLogin(extra.id);
    expect(credentials.entries.get(agySlotTarget(extra.id))).toBe("login-trabalho");
    expect(store.activeId("gemini")).toBe(extra.id);

    // O agy renovou o login em uso; trocar para a padrão guarda o renovado e põe o pessoal no lugar.
    credentials.entries.set(AGY_LIVE_TARGET, "login-trabalho-renovado");
    await vault.switchTo("padrao");
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");
    expect(credentials.entries.get(agySlotTarget(extra.id))).toBe("login-trabalho-renovado");
    expect(store.activeId("gemini")).toBeUndefined();

    await vault.switchTo(extra.id);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-trabalho-renovado");
    expect(vault.current()).toBe(extra.id);

    // Já em uso: nada muda.
    const calls = credentials.calls;
    await vault.switchTo(extra.id);
    expect(credentials.calls).toBe(calls);
  });

  it("conta sem login guardado não entra em uso; login que não terminou devolve o anterior", async () => {
    const { store, credentials, vault } = await setup();
    const extra = await store.create("gemini", "Sem login");
    credentials.entries.set(AGY_LIVE_TARGET, "login-pessoal");

    await expect(vault.switchTo(extra.id)).rejects.toThrow(/Sem login.*Entrar/);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");
    expect(store.activeId("gemini")).toBeUndefined();

    const previous = await vault.beginLogin();
    expect(credentials.entries.has(AGY_LIVE_TARGET)).toBe(false);
    await vault.abortLogin(previous);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");

    // Se um login novo já entrou no lugar, ele não é sobrescrito.
    await vault.beginLogin();
    credentials.entries.set(AGY_LIVE_TARGET, "login-novo");
    await vault.abortLogin(previous);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-novo");

    // finishLogin sem login no lugar falha e não muda a conta em uso.
    credentials.entries.delete(AGY_LIVE_TARGET);
    await expect(vault.finishLogin(extra.id)).rejects.toThrow(/não apareceu/);
    expect(store.activeId("gemini")).toBeUndefined();
  });

  it("esquecer apaga só o login guardado da conta", async () => {
    const { store, credentials, vault } = await setup();
    const extra = await store.create("gemini", "Trabalho");
    credentials.entries.set(AGY_LIVE_TARGET, "login-pessoal");
    credentials.entries.set(agySlotTarget(extra.id), "login-trabalho");
    expect(await vault.hasSaved(extra.id)).toBe(true);
    await vault.forget(extra.id);
    expect(await vault.hasSaved(extra.id)).toBe(false);
    expect(credentials.entries.get(AGY_LIVE_TARGET)).toBe("login-pessoal");
  });

  it("recusa nomes de credencial com espaço, aspas ou curinga", async () => {
    const credentials = new MemoryCredentialStore();
    await expect(credentials.run([{ op: "exists", target: "a b" }])).rejects.toThrow(/inválido/);
    await expect(credentials.run([{ op: "delete", target: "x*" }])).rejects.toThrow(/inválido/);
    await expect(credentials.run([{ op: "copy", from: 'a"', to: "b" }])).rejects.toThrow(/inválido/);
  });

  it("lê a saída do cmdkey em português e em inglês", () => {
    const pt = "\r\nCredenciais atualmente armazenadas para gemini:antigravity:\r\n\r\n    Destino: gemini:antigravity\r\n    Tipo: Genérico \r\n    Usuário: antigravity\r\n";
    const en = "\nCurrently stored credentials for gemini:antigravity:\n\n    Target: LegacyGeneric:target=gemini:antigravity\n    Type: Generic \n    User: antigravity\n";
    const none = "\r\nCredenciais atualmente armazenadas para cyno-office:antigravity:x:\r\n\r\n* NENHUM *\r\n";
    expect(cmdkeyListed(pt, AGY_LIVE_TARGET)).toBe(true);
    expect(cmdkeyListed(en, AGY_LIVE_TARGET)).toBe(true);
    expect(cmdkeyListed(none, "cyno-office:antigravity:x")).toBe(false);
  });
});
