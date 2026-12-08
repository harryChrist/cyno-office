import { describe, expect, it } from "vitest";
import { renamePatiently } from "./atomic-write";

const failing = (code: string, times: number) => {
  let calls = 0;
  return {
    move: async () => {
      calls += 1;
      if (calls <= times) throw Object.assign(new Error(code), { code });
    },
    calls: () => calls,
  };
};

describe("trocar o arquivo por cima, com paciência", () => {
  it("insiste quando o Windows segura o destino (EPERM) e desiste nos outros erros", async () => {
    const held = failing("EPERM", 2);
    await renamePatiently("a", "b", held.move);
    expect(held.calls()).toBe(3);
    const missing = failing("ENOENT", 5);
    await expect(renamePatiently("a", "b", missing.move)).rejects.toThrow("ENOENT");
    expect(missing.calls()).toBe(1);
  });
});
