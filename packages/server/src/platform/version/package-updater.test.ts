import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { useTempDirs } from "../../dev/test-utils";
import { PACKAGE_PUBLIC_KEY, PackageUpdateService } from "./package-updater";

const tempDir = useTempDirs();
const repo = path.resolve(import.meta.dirname, "../../../../..");

/** Um par de chaves no formato do minisign, para assinar como o `tauri signer`. */
function signer() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const wrap = (lines: string[]) => Buffer.from(`${lines.join("\n")}\n`).toString("base64");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return {
    publicKey: wrap(["untrusted comment: teste", Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64")]),
    sign(data: Buffer) {
      const signature = sign(null, createHash("blake2b512").update(data).digest(), privateKey);
      const comment = "teste";
      const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
      return wrap(["untrusted comment: teste", Buffer.concat([Buffer.from("ED"), id, signature]).toString("base64"), `trusted comment: ${comment}`, global.toString("base64")]);
    },
  };
}

async function publish(build: number, options: { sign?: (data: Buffer) => string; inside?: number; minShell?: string } = {}) {
  const { zip } = (await import(pathToFileURL(path.join(repo, "packages/desktop/scripts/pack-app.mjs")).href)) as { zip: (entries: { name: string; data: Buffer }[]) => Buffer };
  const version = JSON.stringify({ build: options.inside ?? build, commit: "abcdef0123", date: "2026-12-10T00:00:00Z" });
  const data = zip([
    { name: "app-version.json", data: Buffer.from(version) },
    { name: "server/entry.mjs", data: Buffer.from(`export const build = ${build};`) },
    { name: "web/index.html", data: Buffer.from("<html></html>") },
  ]);
  const manifest = { build, version: "1.0.1", commit: "abcdef0123", date: "2026-12-10T00:00:00Z", minShell: options.minShell ?? "1.0.1", file: `cyno-app-${build}.zip`, signature: options.sign?.(data) ?? "", notes: [] };
  const fetcher = (async (url: string | URL) => new Response(String(url).endsWith("app.json") ? JSON.stringify(manifest) : new Uint8Array(data))) as typeof fetch;
  return fetcher;
}

async function service(fetcher: typeof fetch, publicKey: string, appDir?: string) {
  const dir = appDir ?? (await tempDir());
  return { dir, updates: new PackageUpdateService({ appDir: dir, running: { build: 10, commit: "0123456789", date: "2026-12-09T00:00:00Z" }, shellVersion: "1.0.1", publicKey, fetch: fetcher, url: "https://exemplo/app.json" }) };
}

describe("atualização pelo pacote leve", () => {
  it("baixa o pacote assinado, instala ao lado e pede reinício", async () => {
    const key = signer();
    const { dir, updates } = await service(await publish(12, { sign: key.sign }), key.publicKey);
    await updates.check();
    const view = await updates.view();
    expect(view.update).toMatchObject({ runMode: "desktop", restartNeeded: true, canDownload: false, diskCommit: { short: "abcdef0" } });
    expect(readFileSync(path.join(dir, "12", "server", "entry.mjs"), "utf8")).toContain("12");
    expect(JSON.parse(readFileSync(path.join(dir, "current.json"), "utf8"))).toMatchObject({ build: 12 });
  });

  it("não instala o que não confere: assinatura de outra chave, número trocado, janela antiga ou pacote já reprovado", async () => {
    const key = signer();
    for (const [options, reason] of [
      [{ sign: signer().sign }, "verificar"],
      [{ sign: key.sign, inside: 5 }, "verificar"],
      [{ sign: key.sign, minShell: "2.0.0" }, "instalador novo"],
    ] as const) {
      const { dir, updates } = await service(await publish(12, options), key.publicKey);
      const state = await updates.check();
      expect(state.status).toBe("unavailable");
      expect(state.reason).toContain(reason);
      expect(existsSync(path.join(dir, "current.json"))).toBe(false);
      expect((await updates.view()).update.restartNeeded).toBe(false);
    }
    const { dir, updates } = await service(await publish(12, { sign: key.sign }), key.publicKey);
    writeFileSync(path.join(dir, "bad-12"), "");
    expect((await updates.check()).reason).toContain("não abriu");
  });

  it("sem publicação, ou com a mesma versão, está em dia", async () => {
    const key = signer();
    const same = await service(await publish(10, { sign: key.sign }), key.publicKey);
    expect((await same.updates.check()).status).toBe("up-to-date");
    const none = await service((async () => new Response("", { status: 404 })) as typeof fetch, key.publicKey);
    expect((await none.updates.check()).status).toBe("up-to-date");
  });

  it("mostra a versão do pacote em uso; sem ela (pacote antigo), a do instalador", async () => {
    const key = signer();
    const base = { appDir: await tempDir(), shellVersion: "1.0.1", publicKey: key.publicKey, fetch: await publish(10), url: "https://exemplo/app.json" };
    const withVersion = new PackageUpdateService({ ...base, running: { build: 10, commit: "0123456789", date: "2026-12-09T00:00:00Z", version: "1.0.2" } });
    expect((await withVersion.view()).version.version).toBe("1.0.2");
    const old = new PackageUpdateService({ ...base, running: { build: 10, commit: "0123456789", date: "2026-12-09T00:00:00Z" } });
    expect((await old.view()).version.version).toBe("1.0.1");
  });

  it("a chave embutida é a mesma que o instalador usa", () => {
    const config = JSON.parse(readFileSync(path.join(repo, "packages/desktop/src-tauri/tauri.conf.json"), "utf8")) as { plugins: { updater: { pubkey: string } } };
    expect(PACKAGE_PUBLIC_KEY).toBe(config.plugins.updater.pubkey);
  });
});
