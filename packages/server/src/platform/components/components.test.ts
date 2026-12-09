import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { COMPONENTS_PATH, componentInstallPath, type ComponentsResponse } from "@cyno/shared";
import { afterEach, describe, expect, it } from "vitest";
import { useTestApp } from "../../dev/test-app";
import { RUNTIMES } from "../../library/apps/runtimes";
import { BROWSER_MISSING_MESSAGE, chromiumTarget } from "../../workspace/browser/playwright";
import { componentsFor, type ComponentDef, type ComponentDownload } from "./catalog";
import { packageManagerOf, type ComponentProbe } from "./detect";
import { ComponentsService, downloadFailure, versionAtLeast, type ComponentsOptions } from "./service";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 })));
});
async function temp() {
  const dir = await mkdtemp(path.join(tmpdir(), "cyno-comp-"));
  dirs.push(dir);
  return dir;
}

/** .zip mínimo, sem compressão. */
function makeZip(items: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(item.data.length, 18);
    local.writeUInt32LE(item.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, item.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(item.data.length, 20);
    central.writeUInt32LE(item.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + item.data.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, end]);
}

const ZIP = makeZip([{ name: "chrome-win64/chrome.exe", data: Buffer.from("programa") }]);
const windows = componentsFor("win32", "x64");
const browser = windows.find((def) => def.id === "navegador")!;

function fakeDef(overrides: Partial<ComponentDownload> = {}): ComponentDef {
  return { ...browser, download: { ...browser.download!, url: "https://exemplo.invalid/chrome.zip", sha256: createHash("sha256").update(ZIP).digest("hex"), bytes: ZIP.length, diskBytes: 8, pathDirs: ["chrome-win64"], ...overrides } } as ComponentDef;
}

const nothingHere: ComponentProbe = { which: () => undefined, versionLine: async () => undefined, playwrightBrowser: async () => undefined, packageManager: () => undefined };

const serving = (body: Buffer, calls: string[] = []): typeof fetch => async (url) => {
  calls.push(String(url));
  return new Response(new Uint8Array(body));
};

const service = (options: Partial<ComponentsOptions> & Pick<ComponentsOptions, "root">) => new ComponentsService({ defs: [fakeDef()], probe: nothingHere, env: {}, ...options });
const first = async (target: ComponentsService) => (await target.list())[0]!;

describe("catálogo de componentes (catalog.json)", () => {
  it("o Chromium do catálogo é o que o playwright-core instalado espera", () => {
    const require = createRequire(import.meta.url);
    const file = path.join(path.dirname(require.resolve("playwright-core/package.json")), "browsers.json");
    const chromium = (JSON.parse(readFileSync(file, "utf8")) as { browsers: { name: string; revision: string; browserVersion: string }[] }).browsers.find((candidate) => candidate.name === "chromium")!;
    expect({ revision: browser.download!.revision, version: browser.version }).toEqual({ revision: chromium.revision, version: chromium.browserVersion });
    expect(browser.download!.url).toContain(chromium.browserVersion);
  });

  it("o Windows baixa; Linux e Mac mostram comando (o uv do Linux é baixado, o mesmo dos Apps)", () => {
    const methods = (platform: NodeJS.Platform, arch: string) => componentsFor(platform, arch).map((def) => `${def.id}:${def.download ? "baixa" : "comando"}`);
    expect(methods("win32", "x64")).toEqual(["navegador:baixa", "git:baixa", "ffmpeg:baixa", "uv:baixa"]);
    expect(methods("linux", "x64")).toEqual(["navegador:comando", "git:comando", "ffmpeg:comando", "uv:baixa"]);
    expect(methods("darwin", "arm64")).toEqual(["navegador:comando", "git:comando", "ffmpeg:comando", "uv:comando"]);
    for (const arch of ["x64", "arm64"]) expect(componentsFor("linux", arch).find((def) => def.id === "uv")!.download!.sha256).toBe(RUNTIMES.uv.targets[`linux-${arch}`]!.sha256);
    expect(windows.filter((def) => def.level === "required").map((def) => def.id)).toEqual(["navegador"]);
  });

  it("reconhece a distribuição e compara versões", () => {
    expect(packageManagerOf('ID=ubuntu\nID_LIKE=debian')).toBe("apt");
    expect(packageManagerOf('ID="rocky"\nID_LIKE="rhel centos fedora"')).toBe("dnf");
    expect(packageManagerOf("ID=manjaro\nID_LIKE=arch")).toBe("pacman");
    expect(packageManagerOf("ID=void")).toBeUndefined();
    expect([versionAtLeast("6.1.1", "6.1"), versionAtLeast("4.4.2", "6.1"), versionAtLeast("10.0", "6.1")]).toEqual([true, false, true]);
  });
});

describe("baixar um componente", () => {
  it("baixa, confere, descompacta, tira a revisão antiga, entra no PATH e não baixa de novo", async () => {
    const root = await temp();
    await mkdir(path.join(root, "chromium-1000"));
    const calls: string[] = [];
    const actions: string[] = [];
    const env: NodeJS.ProcessEnv = { PATH: "antes" };
    const target = service({ root, env, fetch: serving(ZIP, calls), record: (action) => actions.push(action) });
    expect(await first(target)).toMatchObject({ state: "missing", method: "download", from: "exemplo.invalid" });
    expect(target.executableOf("navegador")).toBeUndefined();
    expect((await target.install("navegador"))?.state).toBe("downloading");
    await target.install("navegador");
    await target.idle();
    expect(await first(target)).toMatchObject({ state: "ready", source: "cyno" });
    expect(readFileSync(target.executableOf("navegador")!, "utf8")).toBe("programa");
    expect(existsSync(path.join(root, "chromium-1000"))).toBe(false);
    expect(env.PATH!.split(path.delimiter)).toEqual(["antes", path.join(root, "chromium-1254", "chrome-win64")]);
    await target.install("navegador");
    expect(calls).toHaveLength(1);
    expect(actions).toEqual(["componente_instalado"]);
    await target.close();
    expect(env.PATH).toBe("antes");
    // Outra instância (o app reaberto) reconhece o que está no disco.
    expect((await first(service({ root }))).state).toBe("ready");
  });

  it("recusa um arquivo que não bate com a assinatura e permite tentar de novo", async () => {
    let body: Buffer = Buffer.from("x".repeat(ZIP.length));
    const target = service({ root: await temp(), fetch: async () => new Response(new Uint8Array(body)) });
    await target.install("navegador");
    await target.idle();
    expect(await first(target)).toMatchObject({ state: "error" });
    expect((await first(target)).error).toContain("não é o esperado");
    expect(target.executableOf("navegador")).toBeUndefined();
    body = ZIP;
    await target.install("navegador");
    await target.idle();
    expect((await first(target)).state).toBe("ready");
  });

  it("diz o motivo de verdade quando o fetch falha, e explica o de certificado", () => {
    const failed = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error("tls"), { code }) });
    expect(downloadFailure(failed("UNABLE_TO_VERIFY_LEAF_SIGNATURE"))).toContain("NODE_USE_SYSTEM_CA=1");
    expect(downloadFailure(failed("ENOTFOUND"))).toBe("o download não terminou (ENOTFOUND); confira a internet e tente de novo");
  });

  it("falha com explicação sem espaço em disco e com o servidor fora", async () => {
    const full = service({ root: await temp(), fetch: serving(ZIP), freeBytes: async () => 1000 });
    await full.install("navegador");
    await full.idle();
    expect((await first(full)).error).toContain("falta espaço em disco");
    const down = service({ root: await temp(), fetch: async () => new Response("não", { status: 503 }) });
    await down.install("navegador");
    await down.idle();
    expect((await first(down)).error).toContain("503");
  });
});

describe("o que já está no computador", () => {
  const linux = componentsFor("linux", "x64").filter((def) => def.id === "git" || def.id === "ffmpeg");

  it("usa o que achar; versão antiga conta como faltando e vem o comando da distribuição", async () => {
    const lines: Record<string, string> = { "/usr/bin/git": "git version 2.43.0", "/usr/bin/ffmpeg": "ffmpeg version 4.4.2-0ubuntu0 Copyright (c) 2000-2021" };
    const probe: ComponentProbe = { ...nothingHere, which: (command) => `/usr/bin/${command}`, versionLine: async (file) => lines[file], packageManager: () => "apt" };
    const target = new ComponentsService({ root: await temp(), defs: linux, probe, env: {} });
    const [git, ffmpeg] = await target.list();
    expect(git).toMatchObject({ state: "ready", source: "system", version: "2.43.0" });
    expect(ffmpeg).toMatchObject({ state: "missing", method: "command", commands: [{ manager: "apt", command: "sudo apt install ffmpeg" }] });
    expect(ffmpeg!.note).toContain("4.4.2");
    expect(await target.install("ffmpeg")).toBeUndefined();
    // "Conferir de novo" depois de o dono rodar o comando.
    lines["/usr/bin/ffmpeg"] = "ffmpeg version 7.1 Copyright";
    expect((await target.list())[1]!.state).toBe("missing");
    expect((await target.list(true))[1]!.state).toBe("ready");
  });

  it("sem saber a distribuição, mostra todos os comandos", async () => {
    const target = new ComponentsService({ root: await temp(), defs: linux, probe: nothingHere, env: {} });
    expect((await target.list())[0]!.commands?.map((entry) => entry.manager)).toEqual(["apt", "dnf", "pacman"]);
  });

  it("no Windows, o git do computador vale e o app não baixa", async () => {
    const probe: ComponentProbe = { ...nothingHere, which: () => "C:\\Git\\cmd\\git.exe", versionLine: async () => "git version 2.51.0.windows.1" };
    const target = new ComponentsService({ root: await temp(), defs: windows.filter((def) => def.id === "git"), probe, env: {}, fetch: async () => { throw new Error("não devia baixar"); } });
    expect((await target.install("git"))?.state).toBe("ready");
  });
});

describe("rotas e navegador", () => {
  const makeApp = useTestApp();

  it("só baixa com a confirmação, e o navegador passa a ser o do Cyno", async () => {
    const root = await temp();
    const test = await makeApp({ components: { root, defs: [fakeDef({ pathDirs: [] })], probe: nothingHere, env: {}, fetch: serving(ZIP) } });
    const read = async () => (await test.app.inject({ method: "GET", url: `${COMPONENTS_PATH}?fresh=1` })).json<ComponentsResponse>().components[0]!;
    expect((await read()).state).toBe("missing");
    expect(() => chromiumTarget()).toThrow(BROWSER_MISSING_MESSAGE);
    expect((await test.app.inject({ method: "POST", url: componentInstallPath("navegador"), payload: {} })).statusCode).toBe(400);
    expect((await test.app.inject({ method: "POST", url: componentInstallPath("outro"), payload: { confirm: true } })).statusCode).toBe(404);
    expect((await test.app.inject({ method: "POST", url: componentInstallPath("navegador"), payload: { confirm: true } })).statusCode).toBe(202);
    await expect.poll(async () => (await read()).state).toBe("ready");
    expect(chromiumTarget().executablePath).toBe(path.join(root, "chromium-1254", "chrome-win64", "chrome.exe"));
    await test.app.close();
    expect(chromiumTarget()).toEqual({ channel: "chromium" });
  });
});
