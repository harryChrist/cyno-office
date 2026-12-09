import { isProcessAlive, isWindows, killProcessTree, ptyExecutable } from "../../platform/os";
import type { PtyProcess, PtySpawnFn } from "./pty-terminal";

/** Espera para soltar o console depois que o programa saiu (o resto da saída ainda pode estar chegando). */
const RELEASE_MS = 300;
/** Ao fechar, de quanto em quanto tempo olhar se o pid já existe e se o programa já morreu (por até 10 s). */
const POLL_MS = 25;
const POLLS = 400;
/** A conpty.dll do pacote pergunta ao abrir "que terminal é você?" e segura a saída por 3 s até a resposta. */
const DEVICE_QUERY = "\x1b[c";
const DEVICE_REPLY = "\x1b[?1;2c";

type Exit = { exitCode: number; signal?: number };
export type WindowsPtyDeps = { endTree: (pid: number) => void; alive: (pid: number) => boolean };

/**
 * No Windows, `kill()` num terminal vivo, enquanto outro abre ou fecha, derruba o processo inteiro (corrupção de memória,
 * 0xC0000374; reproduzido com o @lydell/node-pty 1.2.0-beta.15). Então aqui fechar é encerrar a árvore de processos, e o
 * `kill()` do node-pty só roda depois que o programa saiu, para soltar o console. O aviso de saída sai assim que o
 * processo some: o do console chega um a dois segundos depois.
 */
export function windowsPty(raw: PtyProcess, deps: WindowsPtyDeps = { endTree: (pid) => killProcessTree(pid), alive: (pid) => isProcessAlive(pid) }): PtyProcess {
  const dataListeners = new Set<(data: string) => void>();
  const exitListeners = new Set<(event: Exit) => void>();
  let answered = false;
  let closing = false;
  let exited = false;

  const finish = (event: Exit): void => {
    if (exited) return;
    exited = true;
    for (const listener of [...exitListeners]) listener(event);
    setTimeout(() => {
      try {
        raw.kill();
      } catch {
        // o console já foi solto
      }
    }, RELEASE_MS).unref();
  };
  raw.onExit(finish);
  raw.onData((data) => {
    let output = data;
    // Só a primeira pergunta é a do console; ela sai da saída para a tela não responder de novo (iria como tecla digitada).
    if (!answered && output.includes(DEVICE_QUERY)) {
      answered = true;
      raw.write(DEVICE_REPLY);
      output = output.replace(DEVICE_QUERY, "");
    }
    if (output && !exited) for (const listener of [...dataListeners]) listener(output);
  });

  // O pid só aparece quando a conexão com o console termina; depois de mandar encerrar, espera o processo sumir.
  const close = (polls: number, ended: number): void => {
    if (exited) return;
    let target = ended;
    if (!target && raw.pid > 0) {
      target = raw.pid;
      deps.endTree(target);
    } else if (target && !deps.alive(target)) return finish({ exitCode: 1 });
    if (polls < POLLS) setTimeout(() => close(polls + 1, target), POLL_MS).unref();
  };
  const subscribe = <T>(set: Set<T>, listener: T) => {
    set.add(listener);
    return { dispose: () => void set.delete(listener) };
  };

  return {
    get pid() {
      return raw.pid;
    },
    onData: (listener) => subscribe(dataListeners, listener),
    onExit: (listener) => subscribe(exitListeners, listener),
    write: (data) => raw.write(data),
    resize: (cols, rows) => {
      if (!exited) raw.resize(cols, rows);
    },
    kill: () => {
      if (closing || exited) return;
      closing = true;
      close(0, 0);
    },
  };
}

/** node-pty só é carregado quando um terminal sobe (binário nativo pré-compilado). */
export async function loadNodePty(): Promise<PtySpawnFn> {
  const pty = await import("@lydell/node-pty");
  return (file, args, options) => {
    const executable = ptyExecutable(file, options.env, options.cwd);
    if (!isWindows()) return pty.spawn(executable, args, options);
    // A conpty.dll que vem no pacote solta o console depois da saída; com a do Windows sobraria um `conhost` por terminal.
    return windowsPty(pty.spawn(executable, args, { ...options, useConptyDll: true }));
  };
}
