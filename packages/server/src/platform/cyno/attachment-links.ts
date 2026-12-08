import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Por quanto tempo um link copiado abre sem senha. */
export const ATTACHMENT_LINK_TTL_MS = 24 * 3_600_000;

/**
 * Links temporários de um anexo, para colar no navegador do computador, que não está logado no Cyno. O endereço leva o
 * prazo e uma assinatura (HMAC) de um segredo que só existe na memória: reiniciar o app vence todos. A rota que os
 * atende só responde a esta máquina.
 */
export class AttachmentLinks {
  private readonly secret = randomBytes(32);

  constructor(private readonly now: () => number) {}

  sign(id: string): { expiresAt: number; signature: string } {
    const expiresAt = this.now() + ATTACHMENT_LINK_TTL_MS;
    return { expiresAt, signature: this.digest(id, expiresAt).toString("hex") };
  }

  valid(id: string, expiresAt: number, signature: string): boolean {
    if (!Number.isSafeInteger(expiresAt) || expiresAt < this.now() || !/^[0-9a-f]{64}$/.test(signature)) return false;
    return timingSafeEqual(Buffer.from(signature, "hex"), this.digest(id, expiresAt));
  }

  private digest(id: string, expiresAt: number): Buffer {
    return createHmac("sha256", this.secret).update(`${id}.${expiresAt}`).digest();
  }
}
