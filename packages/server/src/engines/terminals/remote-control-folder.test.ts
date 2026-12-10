import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureRemoteControlFolder, REMOTE_CONTROL_FOLDER_ORIGIN } from "./remote-control-folder";

function gitAvailable(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) } }).trim();

describe("ensureRemoteControlFolder", () => {
  let root: string;
  let cwd: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "cyno-rc-folder-"));
    cwd = path.join(root, "maestro");
    await mkdir(cwd);
    await writeFile(path.join(cwd, "CLAUDE.md"), "instruções\n");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("cria um repositório vazio com o origin do GitHub e repete sem mudar nada", async () => {
    expect(await ensureRemoteControlFolder(cwd)).toBe(true);
    const config = await readFile(path.join(cwd, ".git", "config"), "utf8");
    expect(config).toContain(`url = ${REMOTE_CONTROL_FOLDER_ORIGIN}`);
    expect(await ensureRemoteControlFolder(cwd)).toBe(true);
    expect(await readFile(path.join(cwd, ".git", "config"), "utf8")).toBe(config);
  });

  it.skipIf(!gitAvailable())("o git reconhece o repositório, lê o origin e não vê nenhum arquivo da pasta", async () => {
    await ensureRemoteControlFolder(cwd);
    expect(git(cwd, "remote", "get-url", "origin")).toBe(REMOTE_CONTROL_FOLDER_ORIGIN);
    expect(git(cwd, "status", "--porcelain", "--ignored=no")).toBe("");
    expect(git(cwd, "rev-parse", "--show-toplevel").replace(/\\/g, "/").toLowerCase()).toBe(cwd.replace(/\\/g, "/").toLowerCase());
  });

  it("deixa como está um .git que não foi o Cyno que criou", async () => {
    await mkdir(path.join(cwd, ".git"));
    await writeFile(path.join(cwd, ".git", "config"), "[core]\n\tbare = false\n");
    expect(await ensureRemoteControlFolder(cwd)).toBe(false);
    expect(await readFile(path.join(cwd, ".git", "config"), "utf8")).toBe("[core]\n\tbare = false\n");
  });

  it("deixa como está um arquivo .git (worktree)", async () => {
    await writeFile(path.join(cwd, ".git"), "gitdir: ../outro\n");
    expect(await ensureRemoteControlFolder(cwd)).toBe(false);
  });
});
