import type { BrowserType } from "playwright-core";

let cached: Promise<BrowserType> | undefined;
let managed: (() => string | undefined) | undefined;

export const BROWSER_MISSING_MESSAGE =
  "O navegador do Cyno ainda não foi baixado neste computador. O dono baixa em Configurações, Sistema, Componentes.";

/**
 * Onde o próprio Cyno baixa o Chromium (Windows), a plataforma diz aqui como achar o executável. Sem isso (`undefined`),
 * vale o Chromium da instalação do Playwright.
 */
export function useManagedChromium(executable: (() => string | undefined) | undefined): void {
  managed = executable;
}

/** Como abrir o Chromium: sempre um do Cyno, nunca o Chrome ou o Edge do computador. */
export function chromiumTarget(): { channel: "chromium"; executablePath?: string } {
  if (!managed) return { channel: "chromium" };
  const executablePath = managed();
  if (!executablePath) throw new Error(BROWSER_MISSING_MESSAGE);
  return { channel: "chromium", executablePath };
}

/** Carrega `playwright-core` sob demanda: só quem usa o navegador paga a carga. */
export async function loadChromium(): Promise<BrowserType> {
  if (!cached) {
    cached = import("playwright-core").then(
      (mod) => mod.chromium,
      (error: unknown) => {
        cached = undefined;
        const code = (error as NodeJS.ErrnoException | null | undefined)?.code;
        if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
          throw new Error("playwright-core não está instalado neste pacote: reinstale o Cyno Office.", { cause: error });
        }
        throw error;
      },
    );
  }
  return cached;
}
