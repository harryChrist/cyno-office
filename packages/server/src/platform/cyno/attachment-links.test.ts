import { Readable } from "node:stream";
import { cynoAttachmentLinkPath, cynoAttachmentUrl, type CynoAttachmentLink } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { useTestApp } from "../../dev/test-app";
import { ATTACHMENT_LINK_TTL_MS, AttachmentLinks } from "./attachment-links";

const setupApp = useTestApp();

describe("link temporário de um anexo", () => {
  it("vale só com a assinatura certa, para aquele anexo, dentro do prazo e no mesmo servidor", () => {
    let now = 1_000_000;
    const links = new AttachmentLinks(() => now);
    const { expiresAt, signature } = links.sign("aaaaaaaaaaaa");
    expect(links.valid("aaaaaaaaaaaa", expiresAt, signature)).toBe(true);
    expect(links.valid("bbbbbbbbbbbb", expiresAt, signature)).toBe(false);
    expect(links.valid("aaaaaaaaaaaa", expiresAt + 1, signature)).toBe(false);
    expect(links.valid("aaaaaaaaaaaa", expiresAt, "0".repeat(64))).toBe(false);
    expect(links.valid("aaaaaaaaaaaa", expiresAt, "")).toBe(false);
    expect(new AttachmentLinks(() => now).valid("aaaaaaaaaaaa", expiresAt, signature)).toBe(false);
    now += ATTACHMENT_LINK_TTL_MS + 1;
    expect(links.valid("aaaaaaaaaaaa", expiresAt, signature)).toBe(false);
  });

  it("o link copiado abre sem senha nesta máquina; de outro aparelho, e o endereço de sempre, continuam pedindo", async () => {
    const test = await setupApp({ auth: { open: false } });
    const meta = await test.app.cyno.attachments.save(Readable.from([Buffer.from("conteudo secreto")]), "nota.txt", "text/plain");
    const setup = await test.app.inject({ method: "POST", url: "/api/auth/setup", payload: { password: "x1" } });
    const cookie = String(setup.headers["set-cookie"]).split(";")[0]!;
    expect((await test.app.inject({ method: "GET", url: cynoAttachmentLinkPath(meta.id) })).statusCode).toBe(401);
    const link = (await test.app.inject({ method: "GET", url: cynoAttachmentLinkPath(meta.id), headers: { cookie } })).json<CynoAttachmentLink>();
    expect(link.url).toContain("/api/cyno/shared/");
    const opened = await test.app.inject({ method: "GET", url: link.url });
    expect([opened.statusCode, opened.body]).toEqual([200, "conteudo secreto"]);
    expect((await test.app.inject({ method: "GET", url: link.url, headers: { host: "192.168.0.10:3067" } })).statusCode).toBe(403);
    expect((await test.app.inject({ method: "GET", url: `${link.url}0` })).statusCode).toBe(403);
    expect((await test.app.inject({ method: "GET", url: cynoAttachmentUrl(meta.id) })).statusCode).toBe(401);
    const far = (await test.app.inject({ method: "GET", url: cynoAttachmentLinkPath(meta.id), headers: { cookie, host: "192.168.0.10:3067" } })).json<CynoAttachmentLink>();
    expect(far.url).toBe(cynoAttachmentUrl(meta.id));
  });
});
