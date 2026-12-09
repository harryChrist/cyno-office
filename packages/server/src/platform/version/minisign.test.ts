import { describe, expect, it } from "vitest";
import { verifySignature } from "./minisign";

// Gerados com `tauri signer generate` e `tauri signer sign`, com uma chave descartável só deste teste.
const PUBLIC = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQ4RUVCNTZBMDFDOEZDMjAKUldRZy9NZ0Jhclh1U0lwbUI0aFplUGJWSlgydFQzREtCdjU5TU5CMDVnZko1UU5YaVlXSllTSEMK";
const SIGNATURE = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRZy9NZ0Jhclh1U05EOW1vd2pPSElYSmV1WW55WlBoR2dGZ3JOTWk1MXh0VDNpM2lUcEJ3VWw5dFRNSzlVRG5wcWxmS0svWFZVN21YUGFydjRQM0JCbWRqeUdwcDVMa3dzPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2ODQ4MTQ0CWZpbGU6ZGFkb3MuYmluCkxuN1FtNElvUlRod3lDUi8rQnNuUzVvQTBoeloxZWpZUDZlcmY2aUthK0tNYVRvQmVTd3JvU1VBb2Y2YUtUd05YU2MvY2NlUTNLRkhlbm82bVEyZUJRPT0K";
const DATA = Buffer.from("conteudo de teste do pacote");

describe("assinatura do pacote", () => {
  it("aceita só o arquivo assinado por aquela chave", () => {
    expect(verifySignature(DATA, SIGNATURE, PUBLIC)).toBe(true);
    expect(verifySignature(Buffer.concat([DATA, Buffer.from("!")]), SIGNATURE, PUBLIC)).toBe(false);
    expect(verifySignature(DATA, "", PUBLIC)).toBe(false);
    expect(verifySignature(DATA, SIGNATURE, Buffer.from("untrusted comment: x\nRWQAAAAA\n").toString("base64"))).toBe(false);
    const other = Buffer.from(Buffer.from(SIGNATURE, "base64").toString().replace("file:dados.bin", "file:outro.bin")).toString("base64");
    expect(verifySignature(DATA, other, PUBLIC)).toBe(false);
  });
});
