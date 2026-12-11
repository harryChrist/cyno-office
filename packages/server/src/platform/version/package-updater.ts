import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { formatVersionLabel, type UpdateCheckState, type UpdateJob, type UpdateStep, type VersionResponse } from "@cyno/shared";
import { z } from "zod";
import { unzipTo } from "../../library/apps/unzip";
import { renamePatiently, writeFileAtomic } from "../../store/atomic-write";
import { verifySignature } from "./minisign";

/**
 * Atualização do aplicativo de Windows pelo pacote leve (servidor + tela, sem instalador). A cada push na `main` com o CI
 * verde, o GitHub publica `app.json` e um .zip assinado; o app baixa, confere a assinatura, guarda em `<app>/<build>/` e
 * aponta `current.json` para ele. Quem escolhe de onde subir é a casca (veja `server.rs`), no próximo reinício.
 */

export const PACKAGE_MANIFEST_URL = "https://github.com/harryChrist/cyno-office/releases/download/app-latest/app.json";
/** A chave pública do atualizador (a mesma de `tauri.conf.json`; um teste confere). */
export const PACKAGE_PUBLIC_KEY = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEQ4N0FGMUI2MTI0ODVCQ0MKUldUTVcwZ1N0dkY2MkplR0ZEUllGb2pDRXAwY0VOaWdSMXJScldwK2VBMnRCc3NUVm0zVGtiVFIK";
const FIRST_CHECK_MS = 20_000;
const CHECK_INTERVAL_MS = 10 * 60_000;
const MANUAL_COOLDOWN_MS = 15_000;
const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;

const commitSchema = z.object({ hash: z.string(), date: z.string(), subject: z.string() });
export const packageManifestSchema = z.object({
  build: z.number().int().positive(),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  date: z.string(),
  /** A menor versão da casca (a janela) que roda este pacote. */
  minShell: z.string().regex(/^\d+\.\d+\.\d+$/),
  file: z.string().regex(/^[\w-]+(\.[\w-]+)*\.zip$/),
  signature: z.string().min(1),
  notes: z.array(commitSchema).max(30).default([]),
});
export type PackageManifest = z.infer<typeof packageManifestSchema>;

/** O que veio dentro do instalador (`resources/app-version.json`) ou do pacote em uso. */
export const appBuildSchema = z.object({
  build: z.number().int().nonnegative(),
  commit: z.string(),
  date: z.string(),
  /** A versão do produto (package.json da raiz) com que o pacote foi gerado; pacotes antigos não têm. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
});
export type AppBuild = z.infer<typeof appBuildSchema>;

export function readAppBuild(root: string): AppBuild {
  try {
    return appBuildSchema.parse(JSON.parse(readFileSync(path.join(root, "app-version.json"), "utf8")));
  } catch {
    return { build: 0, commit: "", date: "" };
  }
}

const older = (version: string, than: string) => {
  const [a, b] = [version, than].map((text) => text.split(/[.+-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i += 1) if (a![i] !== b![i]) return (a![i] ?? 0) < (b![i] ?? 0);
  return false;
};

export type PackageUpdaterOptions = {
  /** `%LOCALAPPDATA%\CynoOffice\app`: um pacote por pasta, com `current.json` apontando o próximo. */
  appDir: string;
  running: AppBuild;
  /** Versão da casca instalada. */
  shellVersion: string;
  url?: string;
  publicKey?: string;
  fetch?: typeof fetch;
  now?: () => number;
  auto?: boolean;
};

type CheckResult = Pick<UpdateCheckState, "status" | "remote" | "commits" | "commitsUrl" | "reason">;

export class PackageUpdateService {
  private state: UpdateCheckState;
  private job: UpdateJob | null = null;
  private inFlight: Promise<UpdateCheckState> | null = null;
  private lastStartedAt = 0;
  private timers: NodeJS.Timeout[] = [];
  readonly checker = { check: (options: { manual?: boolean } = {}) => this.check(options) };

  constructor(private readonly options: PackageUpdaterOptions) {
    this.state = { auto: options.auto !== false, branch: "main", checking: false, checkedAt: null, status: "none", remote: null, count: null, commits: null, commitsUrl: null, reason: null };
  }

  private now() {
    return (this.options.now ?? Date.now)();
  }

  /** O build que a casca vai subir no próximo reinício (0 = nenhum pacote baixado). */
  private readyBuild(): { build: number; commit: string } {
    try {
      const current = appBuildSchema.parse(JSON.parse(readFileSync(path.join(this.options.appDir, "current.json"), "utf8")));
      return existsSync(path.join(this.options.appDir, String(current.build), "server", "entry.mjs")) ? current : { build: 0, commit: "" };
    } catch {
      return { build: 0, commit: "" };
    }
  }

  async view(): Promise<VersionResponse> {
    const { running, shellVersion } = this.options;
    const ready = this.readyBuild();
    const restartNeeded = ready.build > running.build;
    const short = (hash: string) => (hash ? { hash, short: hash.slice(0, 7) } : null);
    const commit = running.commit ? { hash: running.commit, short: running.commit.slice(0, 7), date: running.date, subject: "" } : null;
    // A versão que a tela mostra é a do pacote em uso (chega pela atualização); sem ela, a do instalador.
    const info = { version: running.version ?? shellVersion, build: running.build || null, commit, dirty: false };
    return {
      version: { ...info, branch: "main", source: "file", repoUrl: "https://github.com/harryChrist/cyno-office", label: formatVersionLabel(info) },
      check: { ...this.state, checking: this.inFlight !== null },
      update: {
        enabled: true,
        canDownload: !restartNeeded && this.state.status === "update-available" && this.inFlight === null,
        runMode: "desktop",
        restartNeeded,
        diskCommit: restartNeeded ? short(ready.commit) : null,
        runningCommit: short(running.commit),
        job: this.job,
      },
    };
  }

  /** Verifica e, havendo pacote novo, já baixa. Chamadas juntas dividem a mesma verificação. */
  check(options: { manual?: boolean } = {}): Promise<UpdateCheckState> {
    if (this.inFlight) return this.inFlight;
    if (options.manual && this.state.checkedAt !== null && this.now() - this.lastStartedAt < MANUAL_COOLDOWN_MS) return Promise.resolve(this.state);
    this.lastStartedAt = this.now();
    this.inFlight = this.run()
      .catch((): CheckResult => ({ status: "unavailable", remote: null, commits: null, commitsUrl: null, reason: "Não foi possível verificar agora." }))
      .then((result) => {
        this.state = { ...this.state, ...result, count: result.commits?.length ?? null, checkedAt: new Date(this.now()).toISOString() };
        this.inFlight = null;
        return this.state;
      });
    return this.inFlight;
  }

  async startUpdate(): Promise<{ started: true } | { started: false; running: true }> {
    if (this.inFlight) return { started: false, running: true };
    void this.check();
    return { started: true };
  }

  private async run(): Promise<CheckResult> {
    const fetcher = this.options.fetch ?? fetch;
    const url = this.options.url ?? PACKAGE_MANIFEST_URL;
    const none = { remote: null, commits: null, commitsUrl: null, reason: null };
    const response = await fetcher(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    // Antes da primeira publicação o endereço não existe.
    if (response.status === 404) return { ...none, status: "up-to-date" };
    if (!response.ok) return { ...none, status: "unavailable", reason: `O GitHub respondeu ${response.status}.` };
    const manifest = packageManifestSchema.parse(await response.json());
    const newest = Math.max(this.options.running.build, this.readyBuild().build);
    if (manifest.build <= newest) return { ...none, status: "up-to-date" };

    const found: CheckResult = {
      status: "update-available",
      remote: { hash: manifest.commit, short: manifest.commit.slice(0, 7) },
      commits: manifest.notes.filter((note) => !this.options.running.date || Date.parse(note.date) > Date.parse(this.options.running.date)).map((note) => ({ ...note, short: note.hash.slice(0, 7) })),
      commitsUrl: "https://github.com/harryChrist/cyno-office/commits/main",
      reason: null,
    };
    if (older(this.options.shellVersion, manifest.minShell)) return { ...none, status: "unavailable", reason: "Esta versão precisa de um instalador novo: baixe em github.com/harryChrist/cyno-office/releases." };
    if (existsSync(path.join(this.options.appDir, `bad-${manifest.build}`))) return { ...none, status: "unavailable", reason: "A última versão não abriu neste computador; o app espera a próxima." };
    await this.download(manifest, new URL(manifest.file, url).href);
    return found;
  }

  private async download(manifest: PackageManifest, url: string): Promise<void> {
    const startedAt = new Date(this.now()).toISOString();
    const job: UpdateJob = { state: "running", step: "fetching", startedAt, finishedAt: null, from: this.options.running.commit.slice(0, 7) || null, to: null, codeUpdated: false, installRan: false, installFailed: false, message: null, log: [] };
    this.job = job;
    const step = (name: UpdateStep, line: string) => {
      job.step = name;
      job.log.push(line);
    };
    const staging = path.join(this.options.appDir, `.baixando-${manifest.build}`);
    const archive = `${staging}.zip`;
    try {
      step("fetching", `Baixando a versão ${manifest.version} (${manifest.commit.slice(0, 7)}).`);
      const response = await (this.options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(5 * 60_000) });
      if (!response.ok) throw new Error(`O download respondeu ${response.status}.`);
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length > MAX_PACKAGE_BYTES) throw new Error("O pacote é grande demais.");
      if (!verifySignature(data, manifest.signature, this.options.publicKey ?? PACKAGE_PUBLIC_KEY)) throw new Error("A assinatura do pacote não confere: nada foi instalado.");
      step("installing", "Assinatura conferida. Preparando os arquivos.");
      await mkdir(this.options.appDir, { recursive: true });
      await rm(staging, { recursive: true, force: true });
      await writeFile(archive, data);
      await unzipTo(archive, staging);
      for (const needed of [path.join("server", "entry.mjs"), path.join("web", "index.html"), "app-version.json"]) {
        if (!existsSync(path.join(staging, needed))) throw new Error(`O pacote veio sem ${needed}.`);
      }
      // Quem manda no número é o pacote assinado: um `app.json` trocado não faz um pacote antigo passar por novo.
      if (readAppBuild(staging).build !== manifest.build) throw new Error("O pacote não é o que o app.json anuncia.");
      const folder = path.join(this.options.appDir, String(manifest.build));
      await rm(folder, { recursive: true, force: true });
      await renamePatiently(staging, folder);
      await writeFileAtomic(path.join(this.options.appDir, "current.json"), `${JSON.stringify({ build: manifest.build, commit: manifest.commit, date: manifest.date })}\n`);
      await this.prune([String(manifest.build), String(this.options.running.build)]);
      Object.assign(job, { state: "done", step: null, finishedAt: new Date(this.now()).toISOString(), to: manifest.commit.slice(0, 7), codeUpdated: true, message: "Versão nova pronta. Reinicie o app para usar." });
    } catch (error) {
      Object.assign(job, { state: "failed", step: null, finishedAt: new Date(this.now()).toISOString(), message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      await rm(staging, { recursive: true, force: true });
      await rm(archive, { force: true });
    }
  }

  /** Só ficam o pacote novo e o que está rodando (para voltar atrás). */
  private async prune(keep: string[]): Promise<void> {
    for (const entry of await readdir(this.options.appDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^\d+$/.test(entry.name) || keep.includes(entry.name)) continue;
      await rm(path.join(this.options.appDir, entry.name), { recursive: true, force: true }).catch(() => undefined);
    }
  }

  start(): void {
    if (this.options.auto === false || this.timers.length > 0) return;
    const first = setTimeout(() => {
      void this.check();
      this.timers.push(setInterval(() => void this.check(), CHECK_INTERVAL_MS).unref());
    }, FIRST_CHECK_MS);
    this.timers.push(first.unref());
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }
}
