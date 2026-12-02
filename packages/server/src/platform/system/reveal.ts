import { spawn } from "node:child_process";
import path from "node:path";

/** O que mostrar no gerenciador de arquivos do computador onde o server roda. */
export type RevealTarget = { path: string; kind: "file" | "folder" };
export type Revealer = (target: RevealTarget) => Promise<void>;

export type RevealCommand = { command: string; args: string[]; verbatim?: boolean };

/**
 * O comando que mostra o alvo: um arquivo aparece SELECIONADO dentro da pasta dele; nada é executado nem aberto no
 * programa padrão. No Windows o `explorer` só entende `/select,"caminho"` escrito assim, por isso `verbatim`
 * (os caminhos nunca têm aspas: o Windows não aceita e os nomes de anexo são saneados).
 */
export function revealCommand(platform: NodeJS.Platform, target: RevealTarget): RevealCommand {
  if (platform === "win32") {
    const quoted = `"${target.path.replaceAll('"', "")}"`;
    return { command: "explorer.exe", args: [target.kind === "file" ? `/select,${quoted}` : quoted], verbatim: true };
  }
  if (platform === "darwin") return { command: "open", args: target.kind === "file" ? ["-R", target.path] : [target.path] };
  return { command: "xdg-open", args: [target.kind === "file" ? path.dirname(target.path) : target.path] };
}

/** Abre o gerenciador de arquivos. Só falha se o comando não existir (o `explorer` devolve 1 mesmo quando abre). */
export const showInFileManager: Revealer = (target) => {
  const { command, args, verbatim } = revealCommand(process.platform, target);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore", ...(verbatim ? { windowsVerbatimArguments: true } : {}) });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
};
