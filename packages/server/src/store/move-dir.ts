import { cp, rename, rm } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

/** Erros de "a pasta está em uso" que passam sozinhos (no Windows: processo que acabou de sair, antivírus, indexador). */
const BUSY_CODES = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);

/** Esperas entre as tentativas de `rename` (somam uns 5,5 s). */
const DEFAULT_RETRY_DELAYS_MS = [100, 200, 400, 800, 1500, 2500];

export type MoveDirOptions = {
  /** Esperas entre as tentativas (testes passam `[]` ou valores curtos). */
  retryDelaysMs?: readonly number[];
  /** Troca o `rename` (testes simulam o Windows recusando). */
  rename?: (from: string, to: string) => Promise<void>;
};

/** Como a pasta chegou: `renamed` (movida) ou `copied` (copiada; a origem foi apagada em seguida, se deu). */
export type MoveDirResult = "renamed" | "copied";

/**
 * Move uma pasta. No Windows o `rename` de uma pasta falha com EPERM/EBUSY enquanto alguém ainda a tem aberta (a CLI de um
 * agente que acabou de parar, o antivírus lendo arquivos recém-criados): tenta de novo com espera crescente e, se continuar
 * recusando, copia a pasta inteira para o destino e apaga a origem. O destino nunca fica pela metade: se a cópia falha, ele
 * é apagado e o erro original sobe.
 */
export async function moveDir(from: string, to: string, options: MoveDirOptions = {}): Promise<MoveDirResult> {
  const move = options.rename ?? rename;
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let busy: unknown;
  for (let attempt = 0; ; attempt++) {
    try {
      await move(from, to);
      return "renamed";
    } catch (error) {
      if (!BUSY_CODES.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      busy = error;
      if (attempt >= delays.length) break;
      await sleep(delays[attempt]!);
    }
  }
  try {
    await cp(from, to, { recursive: true, errorOnExist: true, force: false });
  } catch {
    await rm(to, { recursive: true, force: true }).catch(() => undefined);
    throw busy;
  }
  // A cópia está completa. Se a origem ainda não deixa apagar, sobra lá (o id continua reservado) e o destino já tem tudo.
  await rm(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  return "copied";
}
