import { afterEach, describe, expect, it, vi } from "vitest";
import { windowsPty } from "./node-pty";
import type { PtyProcess } from "./pty-terminal";

function fakePty(pid: number) {
  let exit: (event: { exitCode: number }) => void = () => undefined;
  let send: (data: string) => void = () => undefined;
  const written: string[] = [];
  let released = 0;
  const raw = {
    pid,
    onData: (listener: (data: string) => void) => ((send = listener), { dispose: () => undefined }),
    onExit: (listener: (event: { exitCode: number }) => void) => ((exit = listener), { dispose: () => undefined }),
    write: (data: string) => void written.push(data),
    resize: () => undefined,
    kill: () => {
      released += 1;
    },
  } satisfies PtyProcess;
  const ended: number[] = [];
  const running = new Set<number>();
  const pty = windowsPty(raw, { endTree: (target) => void ended.push(target), alive: (target) => running.has(target) });
  const codes: number[] = [];
  pty.onExit((event) => codes.push(event.exitCode));
  return { raw, pty, ended, running, codes, written, released: () => released, send: (data: string) => send(data), exit: () => exit({ exitCode: 0 }) };
}

describe("terminal no Windows", () => {
  afterEach(() => vi.useRealTimers());

  it("fechar encerra a árvore, avisa quando o processo some e só então solta o console", () => {
    vi.useFakeTimers();
    const fake = fakePty(42);
    fake.running.add(42);
    fake.pty.kill("SIGHUP");
    fake.pty.kill("SIGKILL");
    vi.advanceTimersByTime(200);
    expect([fake.ended, fake.codes, fake.released()]).toEqual([[42], [], 0]);
    fake.running.delete(42);
    vi.advanceTimersByTime(50);
    expect(fake.codes).toEqual([1]);
    vi.advanceTimersByTime(500);
    fake.exit(); // o aviso atrasado do console não conta de novo
    expect([fake.codes, fake.released()]).toEqual([[1], 1]);
  });

  it("programa que saiu sozinho: o aviso passa com o código dele e nada é encerrado", () => {
    vi.useFakeTimers();
    const fake = fakePty(42);
    fake.exit();
    fake.pty.kill();
    vi.advanceTimersByTime(500);
    expect([fake.ended, fake.codes, fake.released()]).toEqual([[], [0], 1]);
  });

  it("pedido antes de o pid existir espera por ele", () => {
    vi.useFakeTimers();
    const fake = fakePty(0);
    fake.pty.kill();
    vi.advanceTimersByTime(200);
    expect(fake.ended).toEqual([]);
    fake.running.add(7);
    fake.raw.pid = 7;
    vi.advanceTimersByTime(100);
    expect([fake.ended, fake.released()]).toEqual([[7], 0]);
  });

  it("responde a pergunta do console ao abrir, uma vez só, e não a repassa", () => {
    const fake = fakePty(42);
    const seen: string[] = [];
    fake.pty.onData((data) => seen.push(data));
    fake.send("\x1b[c\x1b[?1004h");
    fake.send("oi");
    fake.send("\x1b[c"); // a do programa lá dentro segue para a tela
    expect(fake.written).toEqual(["\x1b[?1;2c"]);
    expect(seen).toEqual(["\x1b[?1004h", "oi", "\x1b[c"]);
  });
});
