import { createHash, createPublicKey, verify } from "node:crypto";

/**
 * Confere a assinatura de um arquivo no formato do `tauri signer sign` (minisign "ED": Ed25519 sobre o BLAKE2b-512 do
 * arquivo), com a chave pública no formato do `tauri.conf.json` (o arquivo `.pub` em base64). Sem biblioteca.
 */
const ED25519_SPKI = Buffer.from("302a300506032b6570032100", "hex");
const TRUSTED = "trusted comment: ";

const lines = (base64: string) => Buffer.from(base64.trim(), "base64").toString("utf8").split(/\r?\n/);

export function verifySignature(data: Buffer, signature: string, publicKey: string): boolean {
  try {
    const key = Buffer.from(lines(publicKey)[1] ?? "", "base64");
    const [, blobLine = "", commentLine = "", globalLine = ""] = lines(signature);
    const blob = Buffer.from(blobLine, "base64");
    if (key.length !== 42 || blob.length !== 74 || blob.subarray(0, 2).toString() !== "ED") return false;
    if (!blob.subarray(2, 10).equals(key.subarray(2, 10))) return false; // assinado por outra chave
    const keyObject = createPublicKey({ key: Buffer.concat([ED25519_SPKI, key.subarray(10)]), format: "der", type: "spki" });
    const signed = blob.subarray(10);
    if (!verify(null, createHash("blake2b512").update(data).digest(), keyObject, signed)) return false;
    // A segunda assinatura cobre o comentário (data e nome do arquivo).
    if (!commentLine.startsWith(TRUSTED)) return false;
    return verify(null, Buffer.concat([signed, Buffer.from(commentLine.slice(TRUSTED.length))]), keyObject, Buffer.from(globalLine, "base64"));
  } catch {
    return false;
  }
}
