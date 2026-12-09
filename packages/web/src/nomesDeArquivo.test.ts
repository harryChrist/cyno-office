import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { caseCollisions, longPaths, MODULE, moduleFolderCollisions, windowsNameProblems, wrongCaseImports } from "./nomesDeArquivoChecks";

// No macOS e no Windows o disco não diferencia maiúsculas de minúsculas. Com `Markdown.tsx` e `markdown.ts` na mesma
// pasta, `import ... from "./Markdown"` acha primeiro `markdown.ts` (o Vite tenta `.ts` antes de `.tsx`) e o build
// quebra lá, embora passe no Linux do CI. Este teste barra dois módulos que só mudam na caixa das letras.
const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const repoRoot = path.resolve(packages, "..");
const SKIP = new Set(["node_modules", "dist", ".vite", "coverage"]);

function collisions(dir: string, found: string[] = []): string[] {
  const seen = new Map<string, string>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) collisions(path.join(dir, entry.name), found);
      continue;
    }
    if (!MODULE.test(entry.name) || /\.d\.ts$/.test(entry.name)) continue;
    const key = entry.name.replace(/\.test(?=\.)/, "#test").replace(MODULE, "").toLowerCase();
    const other = seen.get(key);
    const base = entry.name.replace(MODULE, "");
    if (other !== undefined && other !== base) found.push(path.relative(packages, path.join(dir, `${other} ↔ ${entry.name}`)));
    else seen.set(key, base);
  }
  return found;
}

describe("nomes de arquivo", () => {
  it("nenhum módulo difere de outro só em maiúsculas e minúsculas (quebra o build no macOS e no Windows)", () => {
    expect(collisions(packages)).toEqual([]);
  });
});

// Os parentes do mesmo problema, no repositório inteiro (docs, scripts, pastas, assets...): arquivos do git, e no
// lugar deles a árvore de pastas quando o git não está disponível.
const WALK_SKIP = new Set([...SKIP, ".git", "target", "data", "data-home"]);

function walk(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (WALK_SKIP.has(entry.name)) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

function repoFiles(): string[] {
  try {
    const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return [...new Set(listed.split("\0").filter(Boolean))].filter((file) => existsSync(path.join(repoRoot, file)));
  } catch {
    return walk(repoRoot);
  }
}

// O Windows para em 260 caracteres contando a pasta onde o projeto está: sobram uns 180 para o caminho dentro dele.
const MAX_RELATIVE_PATH = 180;

describe("nomes de arquivo no repositório inteiro", () => {
  const files = repoFiles();

  it("olha arquivos de verdade (o teste não é vazio)", () => {
    expect(files.length).toBeGreaterThan(500);
    expect(files).toContain("package.json");
  });

  it("nenhum arquivo ou pasta difere de outro só na caixa das letras", () => {
    expect(caseCollisions(files)).toEqual([]);
  });

  it("nenhum módulo tem o mesmo nome de uma pasta ao lado, só mudando a caixa (Foo.tsx e foo/)", () => {
    expect(moduleFolderCollisions(files)).toEqual([]);
  });

  it("nenhum nome é inválido ou reservado no Windows (nem termina com ponto ou espaço)", () => {
    expect(windowsNameProblems(files)).toEqual([]);
  });

  it(`nenhum caminho passa de ${MAX_RELATIVE_PATH} caracteres (o Windows para em 260 contando a pasta do projeto)`, () => {
    expect(longPaths(files, MAX_RELATIVE_PATH)).toEqual([]);
  });

  it("todo import relativo usa a mesma caixa do arquivo (senão passa no Windows e no macOS e quebra no Linux do CI)", () => {
    expect(wrongCaseImports(files, (file) => readFileSync(path.join(repoRoot, file), "utf8"))).toEqual([]);
  });
});

describe("as verificações de nome pegam o que prometem", () => {
  it("caseCollisions: arquivos e pastas que só mudam na caixa, não os iguais", () => {
    expect(caseCollisions(["a/Foo.tsx", "a/foo.tsx", "b/c.ts"])).toEqual(["a/Foo.tsx ↔ a/foo.tsx"]);
    expect(caseCollisions(["x/Foo/a.ts", "x/foo/b.ts"])).toEqual(["x/Foo ↔ x/foo"]);
    expect(caseCollisions(["a/Foo.tsx", "a/Bar.tsx", "a/Foo.css"])).toEqual([]);
  });

  it("moduleFolderCollisions: módulo e pasta com a caixa trocada, mas não o par normal (Foo.tsx e Foo/)", () => {
    expect(moduleFolderCollisions(["a/Foo.tsx", "a/foo/index.ts"])).toEqual(["a: Foo ↔ pasta foo"]);
    expect(moduleFolderCollisions(["a/foo.tsx", "a/foo/index.ts"])).toEqual([]);
    expect(moduleFolderCollisions(["a/Foo.css", "a/foo/index.ts"])).toEqual([]);
  });

  it("windowsNameProblems: caractere proibido, nome reservado e ponto no fim; nomes comuns passam", () => {
    const found = windowsNameProblems(["a/ok.ts", "a/x?.ts", "a/con.ts", "a/aux.test.ts", "a/fim.", "a/console.ts"]);
    expect(found).toHaveLength(4);
    expect(found.join("\n")).toMatch(/caractere proibido: a\/x\?\.ts/);
    expect(found.join("\n")).toMatch(/nome reservado \(con\.ts\)/);
    expect(found.join("\n")).toMatch(/nome reservado \(aux\.test\.ts\)/);
    expect(found.join("\n")).toMatch(/termina com ponto ou espaço: a\/fim\./);
  });

  it("longPaths: só o que passa do limite", () => {
    expect(longPaths(["a".repeat(20), "b".repeat(21)], 20)).toEqual([`21: ${"b".repeat(21)}`]);
  });

  it("wrongCaseImports: pega ./foo para Foo.tsx; aceita a caixa certa, ./x.js para x.ts e pasta com index", () => {
    const files = ["a/Foo.tsx", "a/b.ts", "a/util.ts", "a/pasta/index.ts"];
    const read = (source: string) => (file: string) => (file === "a/b.ts" ? source : "");
    expect(wrongCaseImports(files, read('import { x } from "./foo";'))).toEqual(['a/b.ts: "./foo" existe como a/Foo.tsx']);
    expect(wrongCaseImports(files, read('import { x } from "./Foo";'))).toEqual([]);
    expect(wrongCaseImports(files, read('import { x } from "./util.js";'))).toEqual([]);
    expect(wrongCaseImports(files, read('import("./pasta");'))).toEqual([]);
    expect(wrongCaseImports(files, read('import("./Pasta");'))).toEqual(['a/b.ts: "./Pasta" existe como a/pasta/index.ts']);
  });
});
