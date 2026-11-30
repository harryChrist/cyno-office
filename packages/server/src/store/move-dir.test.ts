import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { useTempDirs } from "../dev/test-utils";
import { moveDir } from "./move-dir";

const tempDir = useTempDirs();
const busy = (code = "EPERM") => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
const exists = (target: string) => stat(target).then(() => true, () => false);

async function folder(): Promise<{ from: string; to: string }> {
  const root = await tempDir();
  const from = path.join(root, "workspaces", "instagram");
  await mkdir(path.join(from, "agents", "maestro"), { recursive: true });
  await writeFile(path.join(from, "workspace.json"), '{"ok":true}');
  await writeFile(path.join(from, "agents", "maestro", "session.json"), "{}");
  return { from, to: path.join(root, "excluidos", "workspaces", "instagram-1") };
}

describe("moveDir", () => {
  it("move com um rename normal", async () => {
    const { from, to } = await folder();
    await mkdir(path.dirname(to), { recursive: true });
    expect(await moveDir(from, to)).toBe("renamed");
    expect(await exists(from)).toBe(false);
    expect(await readFile(path.join(to, "workspace.json"), "utf8")).toBe('{"ok":true}');
  });

  it("EPERM/EBUSY passageiros (a pasta ainda aberta por um processo que acabou de sair): tenta de novo e consegue", async () => {
    const { from, to } = await folder();
    await mkdir(path.dirname(to), { recursive: true });
    const { rename } = await import("node:fs/promises");
    let calls = 0;
    const result = await moveDir(from, to, {
      retryDelaysMs: [1, 1, 1],
      rename: async (a, b) => {
        calls += 1;
        if (calls <= 2) throw busy(calls === 1 ? "EPERM" : "EBUSY");
        await rename(a, b);
      },
    });
    expect(result).toBe("renamed");
    expect(calls).toBe(3);
    expect(await exists(path.join(to, "agents", "maestro", "session.json"))).toBe(true);
  });

  it("o rename recusa o tempo todo: copia a pasta inteira e apaga a origem", async () => {
    const { from, to } = await folder();
    await mkdir(path.dirname(to), { recursive: true });
    let calls = 0;
    const result = await moveDir(from, to, {
      retryDelaysMs: [1, 1],
      rename: async () => {
        calls += 1;
        throw busy();
      },
    });
    expect(result).toBe("copied");
    expect(calls).toBe(3);
    expect(await exists(from)).toBe(false);
    expect(await readFile(path.join(to, "agents", "maestro", "session.json"), "utf8")).toBe("{}");
    expect(await readFile(path.join(to, "workspace.json"), "utf8")).toBe('{"ok":true}');
  });

  it("outro erro (a origem não existe) sobe na hora, sem tentar de novo nem copiar", async () => {
    const root = await tempDir();
    let calls = 0;
    await expect(
      moveDir(path.join(root, "nao-existe"), path.join(root, "destino"), {
        retryDelaysMs: [1, 1],
        rename: async () => {
          calls += 1;
          throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        },
      }),
    ).rejects.toThrow("ENOENT");
    expect(calls).toBe(1);
    expect(await exists(path.join(root, "destino"))).toBe(false);
  });

  it("a cópia também falha: o destino não fica pela metade e o erro original sobe", async () => {
    const root = await tempDir();
    const from = path.join(root, "sem-origem");
    const to = path.join(root, "destino");
    await expect(moveDir(from, to, { retryDelaysMs: [], rename: async () => Promise.reject(busy("EBUSY")) })).rejects.toThrow("EBUSY");
    expect(await exists(to)).toBe(false);
  });
});
