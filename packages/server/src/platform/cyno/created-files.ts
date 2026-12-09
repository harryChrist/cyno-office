import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { canonicalToolName } from "@cyno/shared";

/** Quantos arquivos criados num turno vão para a resposta. */
export const CREATED_FILES_MAX = 20;

const WRITERS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** Onde cada motor diz o arquivo que escreveu. */
const PATH_KEYS = ["file_path", "path", "Path", "TargetFile", "target_file", "AbsolutePath", "notebook_path"];
/** O que a plataforma mesma grava na pasta do Cyno. */
const INTERNAL_FILES = new Set(["claude.md", "gemini.md", "agents.md", "mcp.json", "session.json"]);
const INTERNAL_FOLDERS = new Set(["anexos", "logs", "uploads", "conversas", "usage", "library"]);

/** O arquivo que esta chamada de ferramenta escreve (undefined: não é de escrever). */
export function writtenPath(name: string, input: Record<string, unknown> | undefined): string | undefined {
  if (!input || !WRITERS.has(canonicalToolName(name))) return undefined;
  for (const key of PATH_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

/**
 * Dos caminhos escritos no turno, os que o dono deve ver: existem, têm conteúdo, estão DENTRO da pasta de trabalho
 * (o link que aponta para fora não vale) e não são da própria plataforma.
 */
export async function createdFiles(paths: Iterable<string>, folder: string): Promise<string[]> {
  const root = await realpath(folder).catch(() => undefined);
  if (!root) return [];
  const found = new Set<string>();
  for (const candidate of paths) {
    const file = await realpath(path.resolve(folder, candidate)).catch(() => undefined);
    if (!file) continue;
    const inside = path.relative(root, file);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) continue;
    const parts = inside.split(path.sep);
    if (parts.some((part) => part.startsWith(".")) || (parts.length > 1 && INTERNAL_FOLDERS.has(parts[0]!.toLowerCase()))) continue;
    if (parts.length === 1 && INTERNAL_FILES.has(parts[0]!.toLowerCase())) continue;
    const info = await stat(file).catch(() => undefined);
    if (info?.isFile() && info.size > 0) found.add(file);
    if (found.size >= CREATED_FILES_MAX) break;
  }
  return [...found];
}
