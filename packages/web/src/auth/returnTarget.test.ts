import { describe, expect, it } from "vitest";
import { returnTarget } from "./authView";

const ORIGIN = "http://localhost:3067";
const from = (target: string) => returnTarget(`?voltar=${encodeURIComponent(target)}`, ORIGIN);

describe("para onde seguir depois do login", () => {
  it("só um endereço da API do próprio Cyno", () => {
    expect(from("/api/library/oauth/callback?code=c&state=s")).toBe("/api/library/oauth/callback?code=c&state=s");
    expect(from("https://outro.exemplo/api/x")).toBeNull();
    expect(from("//outro.exemplo/api/x")).toBeNull();
    expect(from("/api/../configuracoes")).toBeNull();
    expect(returnTarget("", ORIGIN)).toBeNull();
  });
});
