// Verificações de nomes de arquivo que só quebram em outros sistemas. O macOS e o Windows não diferenciam maiúsculas de
// minúsculas e o Windows ainda tem nomes e tamanhos de caminho proibidos: no Linux do CI tudo isso passa. São funções
// puras (recebem os caminhos relativos, com "/") para o teste do repositório e os testes das próprias verificações.

/** Extensões de módulo que um `import` resolve. */
export const MODULE = /\.(?:[cm]?[jt]sx?)$/;

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
// eslint-disable-next-line no-control-regex -- os caracteres de controle fazem parte do que é proibido
const WINDOWS_INVALID_CHARS = /[<>:"|?*\u0000-\u001f]/;

function dirname(file: string): string {
  const i = file.lastIndexOf("/");
  return i < 0 ? "" : file.slice(0, i);
}

function normalize(file: string): string {
  const out: string[] = [];
  for (const part of file.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

/** Dois caminhos (arquivo OU pasta, em qualquer lugar) que só diferem na caixa das letras. */
export function caseCollisions(files: readonly string[]): string[] {
  const byLower = new Map<string, Set<string>>();
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join("/");
      const key = prefix.toLowerCase();
      const set = byLower.get(key) ?? new Set<string>();
      set.add(prefix);
      byLower.set(key, set);
    }
  }
  return [...byLower.values()].filter((set) => set.size > 1).map((set) => [...set].join(" ↔ "));
}

/** Um módulo e uma pasta, lado a lado, com o mesmo nome a não ser pela caixa (ex.: `Foo.tsx` e `foo/`). */
export function moduleFolderCollisions(files: readonly string[]): string[] {
  const modules = new Map<string, Set<string>>(); // "pasta|nome-minúsculo" -> nomes de módulo
  const folders = new Map<string, Set<string>>(); // "pasta|nome-minúsculo" -> nomes de pasta
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i];
      if (name === undefined) continue;
      const dir = parts.slice(0, i).join("/");
      if (i === parts.length - 1) {
        if (!MODULE.test(name) || /\.d\.ts$/.test(name)) continue;
        const stem = name.replace(MODULE, "");
        const key = `${dir}|${stem.toLowerCase()}`;
        modules.set(key, (modules.get(key) ?? new Set<string>()).add(stem));
      } else {
        const key = `${dir}|${name.toLowerCase()}`;
        folders.set(key, (folders.get(key) ?? new Set<string>()).add(name));
      }
    }
  }
  const found: string[] = [];
  for (const [key, stems] of modules) {
    const dirs = folders.get(key);
    if (!dirs) continue;
    if ([...dirs].some((d) => ![...stems].every((s) => s === d))) found.push(`${key.split("|")[0] || "."}: ${[...stems].join(", ")} ↔ pasta ${[...dirs].join(", ")}`);
  }
  return found;
}

/** Nomes que o Windows não aceita: caracteres proibidos, nomes reservados (con, nul...) e fim com ponto ou espaço. */
export function windowsNameProblems(files: readonly string[]): string[] {
  const found = new Set<string>();
  for (const file of files) {
    for (const part of file.split("/")) {
      if (WINDOWS_INVALID_CHARS.test(part)) found.add(`caractere proibido: ${file}`);
      else if (/[. ]$/.test(part)) found.add(`termina com ponto ou espaço: ${file}`);
      else if (WINDOWS_RESERVED.test(part)) found.add(`nome reservado (${part}): ${file}`);
    }
  }
  return [...found];
}

/** Caminhos relativos acima do limite (o Windows para em 260 caracteres contando a pasta onde o projeto está). */
export function longPaths(files: readonly string[], limit: number): string[] {
  return files.filter((file) => file.length > limit).map((file) => `${file.length}: ${file}`);
}

const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+|require\(\s*|vi\.mock\(\s*)(["'])(\.{1,2}\/[^"'\n]+)\1/g;
const SUFFIXES = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", "/index.ts", "/index.tsx", "/index.js", "/index.mjs"];

/** `import "./foo"` quando o arquivo é `Foo.tsx`: funciona no macOS e no Windows e quebra no Linux. */
export function wrongCaseImports(files: readonly string[], read: (file: string) => string): string[] {
  const real = new Set(files);
  const lowerToReal = new Map(files.map((file) => [file.toLowerCase(), file]));
  const found: string[] = [];
  for (const file of files) {
    if (!MODULE.test(file)) continue;
    for (const match of read(file).matchAll(IMPORT)) {
      const spec = match[2];
      if (spec === undefined) continue;
      const target = normalize(`${dirname(file)}/${spec.replace(/\?.*$/, "")}`);
      const candidates = SUFFIXES.map((suffix) => target + suffix);
      if (candidates.some((candidate) => real.has(candidate))) continue;
      // o TypeScript aceita `./x.js` para `x.ts`
      const swapped = target.replace(/\.(m?)js$/, ".$1ts");
      if (swapped !== target && (real.has(swapped) || real.has(`${swapped}x`))) continue;
      const hit = candidates.map((candidate) => lowerToReal.get(candidate.toLowerCase())).find((candidate) => candidate !== undefined);
      if (hit) found.push(`${file}: "${spec}" existe como ${hit}`);
    }
  }
  return found;
}
