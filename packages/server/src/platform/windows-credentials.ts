import { execFile } from "node:child_process";

/**
 * Credenciais genéricas do Gerenciador de Credenciais do Windows, sem que o segredo passe pelo Node: o PowerShell
 * copia uma credencial para outra (`copy`), apaga (`delete`) ou diz se existe (`exists`) lá dentro, e só devolve sim/não.
 * Cada chamada roda uma lista de operações em ordem e para no primeiro erro.
 */
export type CredentialOp =
  | { op: "copy"; from: string; to: string }
  | { op: "delete"; target: string }
  | { op: "exists"; target: string };

export type CredentialStore = {
  /** Um booleano por operação: `copy` = a origem existia (sem origem nada é gravado); `delete` e `exists` = existia. */
  run(ops: readonly CredentialOp[]): Promise<boolean[]>;
  /** Só diz se a credencial existe (rápido: não compila nada). */
  exists(target: string): Promise<boolean>;
};

/** Nome de credencial aceito: sem aspas, espaços nem curingas (os nossos e o do `agy`). */
const TARGET_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,200}$/;

export function assertCredentialTarget(target: string): string {
  if (!TARGET_PATTERN.test(target)) throw new Error(`Nome de credencial inválido: "${target}"`);
  return target;
}

// CRED_TYPE_GENERIC = 1; ERROR_NOT_FOUND = 1168. A cópia mantém usuário e persistência da origem.
const CSHARP = String.raw`
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class CynoCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWrite(ref CREDENTIAL credential, int flags);
  [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDelete(string target, int type, int flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr buffer);

  public static bool Exists(string target) {
    IntPtr p;
    if (!CredRead(target, 1, 0, out p)) {
      int e = Marshal.GetLastWin32Error();
      if (e == 1168) return false;
      throw new Win32Exception(e);
    }
    CredFree(p);
    return true;
  }

  public static bool Copy(string from, string to) {
    IntPtr p;
    if (!CredRead(from, 1, 0, out p)) {
      int e = Marshal.GetLastWin32Error();
      if (e == 1168) return false;
      throw new Win32Exception(e);
    }
    try {
      CREDENTIAL src = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      CREDENTIAL dst = new CREDENTIAL();
      dst.Type = 1;
      dst.TargetName = to;
      dst.UserName = src.UserName;
      dst.Persist = src.Persist;
      dst.CredentialBlobSize = src.CredentialBlobSize;
      dst.CredentialBlob = src.CredentialBlob;
      if (!CredWrite(ref dst, 0)) throw new Win32Exception(Marshal.GetLastWin32Error());
      return true;
    } finally {
      CredFree(p);
    }
  }

  public static bool Delete(string target) {
    if (CredDelete(target, 1, 0)) return true;
    int e = Marshal.GetLastWin32Error();
    if (e == 1168) return false;
    throw new Win32Exception(e);
  }
}
`;

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CSHARP}
'@
$ops = [Console]::In.ReadToEnd() | ConvertFrom-Json
$out = @()
foreach ($o in @($ops)) {
  switch ($o.op) {
    'copy' { $out += [CynoCred]::Copy($o.from, $o.to) }
    'delete' { $out += [CynoCred]::Delete($o.target) }
    'exists' { $out += [CynoCred]::Exists($o.target) }
    default { throw "operação desconhecida: $($o.op)" }
  }
}
[Console]::Out.Write((($out | ForEach-Object { if ($_) { '1' } else { '0' } }) -join ''))
`;

/**
 * A saída do `cmdkey /list:<nome>` lista a credencial? Ela vem traduzida ("Destino:", "Target:"), mas o nome aparece
 * como está no fim da linha (às vezes depois de `LegacyGeneric:target=`). Sem credencial, só "* NENHUM *" / "* NONE *".
 */
export function cmdkeyListed(output: string, target: string): boolean {
  return output.split(/\r?\n/).some((line) => {
    const text = line.trimEnd();
    return text.endsWith(` ${target}`) || text.endsWith(`=${target}`);
  });
}

const ENCODED_SCRIPT =Buffer.from(SCRIPT, "utf16le").toString("base64");

/** O Gerenciador de Credenciais de verdade (só no Windows), pelo `powershell.exe` do sistema. */
export function windowsCredentialStore(options: { timeoutMs?: number } = {}): CredentialStore {
  return {
    exists(target) {
      assertCredentialTarget(target);
      return new Promise((resolve, reject) => {
        execFile("cmdkey.exe", [`/list:${target}`], { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
          if (error) {
            reject(new Error(`Gerenciador de Credenciais do Windows: ${error.message}`));
            return;
          }
          resolve(cmdkeyListed(String(stdout), target));
        });
      });
    },
    run(ops) {
      for (const item of ops) {
        if (item.op === "copy") {
          assertCredentialTarget(item.from);
          assertCredentialTarget(item.to);
        } else {
          assertCredentialTarget(item.target);
        }
      }
      if (ops.length === 0) return Promise.resolve([]);
      return new Promise((resolve, reject) => {
        const child = execFile(
          "powershell.exe",
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", ENCODED_SCRIPT],
          { windowsHide: true, timeout: options.timeoutMs ?? 30_000, maxBuffer: 64 * 1024 },
          (error, stdout, stderr) => {
            if (error) {
              const detail = String(stderr || error.message).trim().split(/\r?\n/)[0] ?? "";
              reject(new Error(`Gerenciador de Credenciais do Windows: ${detail}`));
              return;
            }
            const flags = String(stdout).trim();
            if (!/^[01]*$/.test(flags) || flags.length !== ops.length) {
              reject(new Error("Gerenciador de Credenciais do Windows: resposta inesperada"));
              return;
            }
            resolve([...flags].map((flag) => flag === "1"));
          },
        );
        child.stdin?.end(JSON.stringify(ops));
      });
    },
  };
}

/** Gerenciador de credenciais em memória, para os testes. */
export class MemoryCredentialStore implements CredentialStore {
  readonly entries = new Map<string, string>();
  calls = 0;

  async exists(target: string): Promise<boolean> {
    return this.entries.has(assertCredentialTarget(target));
  }

  async run(ops: readonly CredentialOp[]): Promise<boolean[]> {
    this.calls += 1;
    const results: boolean[] = [];
    for (const item of ops) {
      if (item.op === "copy") {
        const value = this.entries.get(assertCredentialTarget(item.from));
        if (value !== undefined) this.entries.set(assertCredentialTarget(item.to), value);
        results.push(value !== undefined);
      } else if (item.op === "delete") {
        results.push(this.entries.delete(assertCredentialTarget(item.target)));
      } else {
        results.push(this.entries.has(assertCredentialTarget(item.target)));
      }
    }
    return results;
  }
}
