import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import path from "node:path";

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * `rename` que insiste: no Windows, o antivírus, o indexador ou outro leitor seguram o destino por um instante e a troca
 * falha com EPERM. Fora desses códigos (ou depois de várias tentativas) o erro sobe.
 */
export async function renamePatiently(from: string, to: string, move: (from: string, to: string) => Promise<void> = rename): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await move(from, to);
      return;
    } catch (error) {
      if (attempt >= 8 || !BUSY.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 60));
    }
  }
}

/**
 * Escrita atômica: grava num arquivo temporário na mesma pasta, faz fsync e
 * renomeia por cima do destino. Quem lê nunca vê um arquivo pela metade.
 */
export async function writeFileAtomic(file: string, content: string, mode?: number): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    // `mode`: permissões do arquivo novo (ex.: 0o600 para arquivos com segredos).
    const handle = await open(tmp, "w", mode);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renamePatiently(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

export function writeJsonAtomic(file: string, data: unknown, mode?: number): Promise<void> {
  return writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`, mode);
}
