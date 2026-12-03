import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PackageManager } from "@cyno/shared";
import { loadChromium } from "../../workspace/browser/playwright";
import { executableCandidates, pathDelimiter, readPathEnv } from "../os";

/** O que o serviço de componentes pergunta ao computador (os testes trocam). */
export type ComponentProbe = {
  /** O executável no PATH, ignorando o que estiver dentro de `except`. */
  which(command: string, except: string): string | undefined;
  /** Primeira linha da saída de `file args` (`undefined` = não rodou). */
  versionLine(file: string, args: string[]): Promise<string | undefined>;
  /** O Chromium da instalação do Playwright, se existir. */
  playwrightBrowser(): Promise<string | undefined>;
  /** Gerenciador de pacotes desta distribuição do Linux, ou `brew` no Mac; `undefined` = não se sabe. */
  packageManager(): PackageManager | undefined;
};

const VERSION_TIMEOUT_MS = 8000;

export function findOnPath(command: string, except = "", env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const skip = except ? path.resolve(except).toLowerCase() : "";
  for (const dir of readPathEnv(env, platform).split(pathDelimiter(platform)).filter(Boolean)) {
    if (skip && path.resolve(dir).toLowerCase().startsWith(skip)) continue;
    for (const name of executableCandidates(command, env, platform)) {
      const candidate = path.join(dir, name);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // não está nesta pasta
      }
    }
  }
  return undefined;
}

/** `ID`/`ID_LIKE` do `/etc/os-release` -> gerenciador de pacotes. */
export function packageManagerOf(osRelease: string): PackageManager | undefined {
  const ids = [...osRelease.matchAll(/^ID(?:_LIKE)?=(.*)$/gm)].flatMap((match) => match[1]!.replace(/["']/g, "").split(/\s+/));
  if (ids.some((id) => id === "debian" || id === "ubuntu")) return "apt";
  if (ids.some((id) => id === "fedora" || id === "rhel" || id === "centos")) return "dnf";
  if (ids.includes("arch")) return "pacman";
  return undefined;
}

export const realProbe: ComponentProbe = {
  which: (command, except) => findOnPath(command, except),
  versionLine: (file, args) =>
    new Promise((resolve) => {
      execFile(file, args, { timeout: VERSION_TIMEOUT_MS, windowsHide: true }, (error, stdout) => resolve(error ? undefined : (stdout.split(/\r?\n/)[0] ?? "").trim()));
    }),
  playwrightBrowser: async () => {
    try {
      const file = (await loadChromium()).executablePath();
      return file && existsSync(file) ? file : undefined;
    } catch {
      return undefined;
    }
  },
  packageManager: () => {
    if (process.platform === "darwin") return "brew";
    try {
      return packageManagerOf(readFileSync("/etc/os-release", "utf8"));
    } catch {
      return undefined;
    }
  },
};
