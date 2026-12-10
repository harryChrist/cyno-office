import { DEFAULT_ACCOUNT_ID } from "@cyno/shared";
import { HttpError } from "../../platform/http/errors";
import type { CredentialStore } from "../../platform/windows-credentials";
import type { EngineAccountStore } from "./account-store";

/** A credencial em que o `agy` guarda o login no Windows (`gemini:antigravity`, usuário `antigravity`). */
export const AGY_LIVE_TARGET = "gemini:antigravity";

/** Onde o Cyno guarda a cópia do login de cada conta do Antigravity (no próprio Gerenciador de Credenciais). */
export function agySlotTarget(accountId: string): string {
  return `cyno-office:antigravity:${accountId}`;
}

/**
 * Troca de contas do Antigravity no Windows. O `agy` lê um login só (`gemini:antigravity`); o Cyno guarda uma cópia
 * do login de cada conta ao lado e põe a escolhida no lugar. O segredo nunca sai do Gerenciador de Credenciais.
 *
 * - A conta "em uso" (`activeId` do motor `gemini`) é a dona do login que está em `gemini:antigravity`.
 * - Antes de mexer no login em uso, ele é guardado na vaga da conta em uso (o `agy` renova o login sozinho).
 * - Operações em fila: uma troca nunca corre junto com outra.
 */
export class AgyLoginVault {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly credentials: CredentialStore,
    private readonly store: Pick<EngineAccountStore, "activeId" | "setActive" | "get">,
  ) {}

  /** A conta dona do login em uso. */
  current(): string {
    return this.store.activeId("gemini") ?? DEFAULT_ACCOUNT_ID;
  }

  /** Há um login em uso (`gemini:antigravity`)? */
  liveExists(): Promise<boolean> {
    return this.credentials.exists(AGY_LIVE_TARGET);
  }

  /** A conta tem login guardado pelo Cyno? */
  hasSaved(accountId: string): Promise<boolean> {
    return this.credentials.exists(agySlotTarget(accountId));
  }

  /**
   * Prepara o login de uma conta: guarda o login em uso na vaga da conta em uso e o tira do lugar, para o `agy`
   * pedir login. Devolve a conta que estava em uso (para voltar a ela se o login não terminar).
   */
  beginLogin(): Promise<string> {
    return this.serial(async () => {
      const previous = this.current();
      await this.credentials.run([
        { op: "copy", from: AGY_LIVE_TARGET, to: agySlotTarget(previous) },
        { op: "delete", target: AGY_LIVE_TARGET },
      ]);
      return previous;
    });
  }

  /** O login de `accountId` terminou: guarda a cópia dele e ela passa a ser a conta em uso. */
  finishLogin(accountId: string): Promise<void> {
    return this.serial(async () => {
      const [found] = await this.credentials.run([{ op: "copy", from: AGY_LIVE_TARGET, to: agySlotTarget(accountId) }]);
      if (!found) throw new Error("O login do Antigravity não apareceu no Gerenciador de Credenciais.");
      await this.store.setActive("gemini", accountId);
    });
  }

  /** O login não terminou: põe de volta o login da conta que estava em uso (se nada novo entrou no lugar). */
  abortLogin(previous: string): Promise<void> {
    return this.serial(async () => {
      if (await this.credentials.exists(AGY_LIVE_TARGET)) return;
      await this.credentials.run([{ op: "copy", from: agySlotTarget(previous), to: AGY_LIVE_TARGET }]);
    });
  }

  /** Passa o login em uso para `accountId` (precisa de login guardado). */
  switchTo(accountId: string): Promise<void> {
    return this.serial(async () => {
      const current = this.current();
      if (current === accountId) return;
      if (!(await this.credentials.exists(agySlotTarget(accountId)))) {
        const label = accountId === DEFAULT_ACCOUNT_ID ? "padrão" : (this.store.get(accountId)?.label ?? accountId);
        throw new HttpError(409, `A conta "${label}" ainda não tem login guardado: use Entrar nela primeiro.`);
      }
      await this.credentials.run([
        { op: "copy", from: AGY_LIVE_TARGET, to: agySlotTarget(current) },
        { op: "copy", from: agySlotTarget(accountId), to: AGY_LIVE_TARGET },
      ]);
      await this.store.setActive("gemini", accountId);
    });
  }

  /** Esquece o login guardado de uma conta apagada (nunca o login em uso). */
  forget(accountId: string): Promise<void> {
    return this.serial(async () => {
      await this.credentials.run([{ op: "delete", target: agySlotTarget(accountId) }]);
    });
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
