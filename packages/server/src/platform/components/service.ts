import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, rename, rm, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import type { ComponentState, CynoComponent, PackageManager } from "@cyno/shared";
import { unzipTo } from "../../library/apps/unzip";
import { errorMessage } from "../../util/text";
import { pathDelimiter, pathKey } from "../os";
import type { ComponentDef, ComponentDownload } from "./catalog";
import { realProbe, type ComponentProbe } from "./detect";

/** Folga de disco além do que o componente pede (bytes). */
const SPARE_BYTES = 200_000_000;
/** Sem receber nada por este tempo, o download é dado como parado. */
const STALL_MS = 60_000;
/** Por quanto tempo vale o que foi lido do computador (a tela pergunta várias vezes durante um download). */
const SEEN_TTL_MS = 30_000;
const MARKER = "componente.json";

type Job = { state: Extract<ComponentState, "downloading" | "verifying" | "extracting" | "error">; received: number; error?: string };
type Seen = { ready: boolean; version?: string; note?: string };
type Downloadable = ComponentDef & { download: ComponentDownload };

export type ComponentsOptions = {
  /** Pasta dos componentes (no app de computador fica fora da pasta de dados: não entra em backup). */
  root: string;
  defs: readonly ComponentDef[];
  fetch?: typeof fetch;
  probe?: ComponentProbe;
  /** O ambiente em que o PATH ganha as pastas das cópias instaladas (padrão: o do processo). */
  env?: NodeJS.ProcessEnv;
  /** Espaço livre em `dir` (bytes); `undefined` = não deu para saber. */
  freeBytes?: (dir: string) => Promise<number | undefined>;
  /** Registro na Atividade. */
  record?: (action: string, summary: string, data?: Record<string, unknown>) => void;
  log?: { warn: (data: unknown, message: string) => void };
};

const realFreeBytes = async (dir: string): Promise<number | undefined> => {
  try {
    const info = await statfs(dir);
    return info.bavail * info.bsize;
  } catch {
    return undefined;
  }
};

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

const versionIn = (line: string): string | undefined => /(\d+\.\d+(?:\.\d+)*)/.exec(line)?.[1];

/** `found` é pelo menos `need`? (compara número a número) */
export function versionAtLeast(found: string, need: string): boolean {
  const have = found.split(".").map(Number);
  for (const [index, wanted] of need.split(".").map(Number).entries()) {
    const part = have[index] ?? 0;
    if (part !== wanted) return part > wanted;
  }
  return true;
}

/**
 * Confere os programas que o Cyno usa e baixa os que o catálogo manda baixar. Só baixa quando o dono pede; o arquivo
 * precisa bater com o sha256 fixado, é descompactado numa pasta provisória e só então toma o lugar definitivo.
 * Onde o catálogo traz um comando, o serviço só mostra o comando e confere de novo depois.
 */
export class ComponentsService {
  private readonly jobs = new Map<string, Job>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly seen = new Map<string, { at: number; result: Promise<Seen> }>();
  private readonly addedToPath: string[] = [];
  private readonly closing = new AbortController();

  constructor(private readonly options: ComponentsOptions) {
    this.exposeOnPath();
  }

  /** O app baixa este componente neste sistema (e então só a cópia dele vale para quem abre pelo caminho). */
  downloads(id: string): boolean {
    return this.options.defs.some((def) => def.id === id && def.download);
  }

  async list(fresh = false): Promise<CynoComponent[]> {
    if (fresh) this.seen.clear();
    return Promise.all(this.options.defs.map((def) => this.view(def)));
  }

  /** O executável da cópia do Cyno (`undefined` = não instalada). */
  executableOf(id: string): string | undefined {
    const def = this.downloadable(id);
    return def && this.installed(def) ? path.join(this.folderOf(def), def.download.executable) : undefined;
  }

  /** Começa a instalar e volta na hora; pedir de novo enquanto instala (ou já instalado) não faz nada. `undefined` = não se baixa aqui. */
  async install(id: string): Promise<CynoComponent | undefined> {
    const def = this.downloadable(id);
    if (!def) return undefined;
    const current = await this.view(def);
    if (current.state !== "ready" && !this.running.has(id)) {
      this.jobs.set(id, { state: "downloading", received: 0 });
      const task = this.run(def).finally(() => this.running.delete(id));
      this.running.set(id, task);
    }
    return this.view(def);
  }

  /** Espera o que está instalando terminar (testes). */
  async idle(): Promise<void> {
    await Promise.all(this.running.values());
  }

  async close(): Promise<void> {
    this.closing.abort();
    await this.idle();
    this.removeFromPath();
  }

  private downloadable(id: string): Downloadable | undefined {
    return this.options.defs.find((def): def is Downloadable => def.id === id && def.download !== undefined);
  }

  private folderOf(def: Downloadable): string {
    return path.join(this.options.root, `${def.download.folder ?? def.id}-${def.download.revision}`);
  }

  private installed(def: Downloadable): boolean {
    const folder = this.folderOf(def);
    try {
      const marker = JSON.parse(readFileSync(path.join(folder, MARKER), "utf8")) as { sha256?: unknown };
      return marker.sha256 === def.download.sha256 && existsSync(path.join(folder, def.download.executable));
    } catch {
      return false;
    }
  }

  /** O que já está no computador, fora da pasta do Cyno. */
  private look(def: ComponentDef): Promise<Seen> {
    const cached = this.seen.get(def.id);
    if (cached && Date.now() - cached.at < SEEN_TTL_MS) return cached.result;
    const probe = this.options.probe ?? realProbe;
    const result = (async (): Promise<Seen> => {
      if (def.detect === "playwright") return { ready: (await probe.playwrightBrowser()) !== undefined };
      if (!def.check) return { ready: false };
      const [command, ...args] = def.check.command;
      const file = probe.which(command, this.options.root);
      if (!file) return { ready: false };
      const line = await probe.versionLine(file, args);
      if (line === undefined) return { ready: false, note: "Há um programa com esse nome no computador, mas ele não respondeu." };
      const version = versionIn(line);
      const { minVersion } = def.check;
      // Versão que não dá para ler (builds de desenvolvimento) vale.
      if (minVersion && version && !versionAtLeast(version, minVersion)) return { ready: false, note: `O computador tem a versão ${version}; é preciso a ${minVersion} ou mais nova.` };
      return { ready: true, ...(version ? { version } : {}) };
    })();
    this.seen.set(def.id, { at: Date.now(), result });
    return result;
  }

  private async view(def: ComponentDef): Promise<CynoComponent> {
    const base = { id: def.id, label: def.label, purpose: def.purpose, level: def.level, method: def.download ? ("download" as const) : ("command" as const) };
    const size = def.download ? { downloadBytes: def.download.bytes, diskBytes: def.download.diskBytes, from: new URL(def.download.url).hostname } : {};
    if (def.download && !this.running.has(def.id) && this.installed(def as Downloadable)) return { ...base, ...size, state: "ready", source: "cyno", version: def.version };
    const job = this.jobs.get(def.id);
    if (job) {
      return {
        ...base,
        ...size,
        state: job.state,
        ...(job.state === "downloading" ? { receivedBytes: job.received } : {}),
        ...(job.state === "error" && job.error ? { error: job.error } : {}),
      };
    }
    const seen = await this.look(def);
    if (seen.ready) return { ...base, state: "ready", source: "system", ...(seen.version ? { version: seen.version } : {}) };
    const note = [seen.note, def.note].filter(Boolean).join(" ");
    return { ...base, ...size, state: "missing", ...(note ? { note } : {}), ...(def.command ? { commands: this.commandsOf(def.command) } : {}) };
  }

  /** O comando desta distribuição; sem saber qual é (ou sem comando próprio), o que serve a todas, ou a lista inteira. */
  private commandsOf(commands: Partial<Record<PackageManager, string>>): { manager: PackageManager; command: string }[] {
    const manager = (this.options.probe ?? realProbe).packageManager();
    const chosen = manager && commands[manager] ? manager : commands.any ? "any" : undefined;
    const entries = Object.entries(commands) as [PackageManager, string][];
    return entries.filter(([name]) => !chosen || name === chosen).map(([name, command]) => ({ manager: name, command }));
  }

  /**
   * As cópias instaladas entram no FIM do PATH do servidor, que os agentes e os comandos herdam: o que já existe no
   * computador continua valendo primeiro.
   */
  private exposeOnPath(): void {
    const env = this.options.env ?? process.env;
    const key = pathKey(env);
    const delimiter = pathDelimiter();
    for (const def of this.options.defs) {
      if (!def.download || !this.installed(def as Downloadable)) continue;
      for (const dir of def.download.pathDirs) {
        const full = path.join(this.folderOf(def as Downloadable), dir);
        const parts = (env[key] ?? "").split(delimiter).filter(Boolean);
        if (parts.includes(full)) continue;
        env[key] = [...parts, full].join(delimiter);
        this.addedToPath.push(full);
      }
    }
  }

  private removeFromPath(): void {
    const env = this.options.env ?? process.env;
    const key = pathKey(env);
    const delimiter = pathDelimiter();
    const mine = new Set(this.addedToPath.splice(0));
    if (mine.size > 0) env[key] = (env[key] ?? "").split(delimiter).filter((part) => !mine.has(part)).join(delimiter);
  }

  private async run(def: Downloadable): Promise<void> {
    const downloads = path.join(this.options.root, "downloads");
    const folder = this.folderOf(def);
    const archive = path.join(downloads, `${path.basename(folder)}.${def.download.archive}`);
    const staging = `${folder}.parcial`;
    const job = this.jobs.get(def.id)!;
    try {
      await mkdir(downloads, { recursive: true });
      // Um arquivo já baixado e certo (a descompactação falhou da outra vez) é aproveitado.
      if (existsSync(archive)) job.state = "verifying";
      const reuse = existsSync(archive) && (await sha256Of(archive)) === def.download.sha256;
      const needed = (reuse ? 0 : def.download.bytes) + def.download.diskBytes + SPARE_BYTES;
      const free = await (this.options.freeBytes ?? realFreeBytes)(this.options.root);
      if (free !== undefined && free < needed) throw new Error(`falta espaço em disco: são precisos ${megabytes(needed)} e há ${megabytes(free)} livres`);
      if (!reuse) {
        job.state = "downloading";
        await this.download(def.download, archive, job);
      }
      job.state = "extracting";
      await rm(staging, { recursive: true, force: true });
      await this.extract(def.download, archive, staging);
      if (!existsSync(path.join(staging, def.download.executable))) throw new Error("o pacote não trouxe o programa esperado");
      await writeFile(path.join(staging, MARKER), `${JSON.stringify({ id: def.id, version: def.version, sha256: def.download.sha256 }, null, 2)}\n`, "utf8");
      await rm(folder, { recursive: true, force: true });
      await renamePatiently(staging, folder);
      await rm(archive, { force: true });
      await this.dropOldRevisions(def);
      this.jobs.delete(def.id);
      this.seen.delete(def.id);
      this.exposeOnPath();
      this.options.record?.("componente_instalado", `${def.label} baixado`, { component: def.id, version: def.version });
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      if (this.closing.signal.aborted) {
        this.jobs.delete(def.id);
        return;
      }
      job.state = "error";
      job.error = errorMessage(error);
      this.options.log?.warn({ err: error, component: def.id }, "não foi possível instalar o componente");
      this.options.record?.("componente_falhou", `Não foi possível baixar: ${def.label}`, { component: def.id, error: job.error });
    }
  }

  private async extract(download: ComponentDownload, archive: string, into: string): Promise<void> {
    if (download.archive === "zip") {
      await unzipTo(archive, into, { strip: download.strip, signal: this.closing.signal });
      return;
    }
    // `.tar.gz` só existe nos alvos de Linux, onde o `tar` é do sistema.
    await mkdir(into, { recursive: true });
    await promisify(execFile)("tar", ["-xzf", archive, "-C", into, `--strip-components=${download.strip}`], { signal: this.closing.signal });
  }

  private async download(source: ComponentDownload, target: string, job: Job): Promise<void> {
    const partial = `${target}.parcial`;
    const stalled = new AbortController();
    const signal = AbortSignal.any([this.closing.signal, stalled.signal]);
    let timer: NodeJS.Timeout | undefined;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), STALL_MS);
      timer.unref();
    };
    const hash = createHash("sha256");
    try {
      alive();
      const response = await (this.options.fetch ?? fetch)(source.url, { signal, redirect: "follow" });
      if (!response.ok || !response.body) throw new Error(`o servidor respondeu ${response.status}`);
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          alive();
          hash.update(chunk);
          job.received += chunk.length;
          done(job.received > source.bytes ? new Error("o arquivo é maior que o esperado") : null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body as WebReadableStream), meter, createWriteStream(partial), { signal });
    } catch (error) {
      await rm(partial, { force: true });
      if (stalled.signal.aborted) throw new Error("o download parou de responder; confira a internet e tente de novo", { cause: error });
      throw new Error(downloadFailure(error), { cause: error });
    } finally {
      clearTimeout(timer);
    }
    job.state = "verifying";
    const actual = hash.digest("hex");
    if (actual !== source.sha256) {
      await rm(partial, { force: true });
      throw new Error(`o arquivo baixado não é o esperado (assinatura ${actual.slice(0, 12)}…); nada foi instalado`);
    }
    await rename(partial, target);
  }

  private async dropOldRevisions(def: Downloadable): Promise<void> {
    const current = path.basename(this.folderOf(def));
    const pattern = new RegExp(`^${def.download.folder ?? def.id}-[0-9][0-9.]*?(\\.parcial)?$`);
    for (const name of readdirSync(this.options.root)) {
      if (name === current || !pattern.test(name)) continue;
      // Uma revisão antiga ainda aberta fica para a próxima vez.
      await rm(path.join(this.options.root, name), { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** O certificado que chegou não bate com as raízes que o Node conhece. */
const CERTIFICATE_CODES = new Set(["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_GET_ISSUER_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT"]);

/** O `fetch` só diz "fetch failed": o motivo de verdade vem em `cause`. */
export function downloadFailure(error: unknown): string {
  let deepest: unknown = error;
  while (deepest instanceof Error && deepest.cause) deepest = deepest.cause;
  const code = (deepest as NodeJS.ErrnoException | undefined)?.code;
  if (code && CERTIFICATE_CODES.has(code)) {
    return "o certificado do site não foi reconhecido. Isso costuma ser a rede ou um antivírus inspecionando o HTTPS: o app instalado usa os certificados do sistema; rodando pelo código-fonte, inicie com NODE_USE_SYSTEM_CA=1";
  }
  return `o download não terminou (${code ?? errorMessage(deepest)}); confira a internet e tente de novo`;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** No Windows o antivírus segura os arquivos recém-escritos por um instante: tenta de novo antes de desistir. */
async function renamePatiently(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 300));
    }
  }
}
