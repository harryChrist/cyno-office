import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Pasta em que o app do Claude e o claude.ai/code mostram a sessão do Remote Control do Maestro.
 *
 * Os apps agrupam as sessões pelo nome do repositório do GitHub no `origin` do git do cwd (testado: sem git, sem
 * `origin` ou com endereço fora do GitHub, a sessão cai em "Nenhuma pasta"; nome com espaço também). O dono
 * `cyno_office` tem `_`, que o GitHub não aceita em nome de usuário: o endereço nunca é o repositório de alguém.
 */
export const REMOTE_CONTROL_FOLDER_ORIGIN = "https://github.com/cyno_office/Cyno.git";

/** Primeira linha do `.git/config` que o Cyno cria: um `.git` sem ela não é dele e fica como está. */
const MARKER = "# cyno-office: repositório só para o Remote Control mostrar a pasta \"Cyno\"; nada aqui é versionado.";

const CONFIG = `${MARKER}
[core]
\trepositoryformatversion = 0
\tbare = false
\tlogallrefupdates = true
[remote "origin"]
\turl = ${REMOTE_CONTROL_FOLDER_ORIGIN}
\tfetch = +refs/heads/*:refs/remotes/origin/*
`;

/**
 * Deixa a pasta do agente como um repositório git vazio com o `origin` acima (escrito à mão: não depende do git
 * instalado). O `info/exclude` ignora tudo, então nada da pasta (CLAUDE.md, config do MCP com a chave) entra num
 * commit nem aparece no `git status`. O git continua sem subir acima da pasta (GIT_CEILING_DIRECTORIES do adaptador).
 * Um `.git` que não foi o Cyno que criou (ou um arquivo `.git`) fica intocado. Devolve se a pasta está com o nosso.
 */
export async function ensureRemoteControlFolder(cwd: string): Promise<boolean> {
  const gitDir = path.join(cwd, ".git");
  const kind = await stat(gitDir).then(
    (info) => (info.isDirectory() ? "dir" : "other"),
    () => "none" as const,
  );
  if (kind === "other") return false;
  if (kind === "dir") {
    const config = await readFile(path.join(gitDir, "config"), "utf8").catch(() => "");
    if (!config.startsWith(MARKER)) return false;
    if (config === CONFIG) return true;
  }
  for (const dir of ["objects/info", "objects/pack", "refs/heads", "refs/tags", "info"]) {
    await mkdir(path.join(gitDir, dir), { recursive: true });
  }
  if (kind === "none") await writeFile(path.join(gitDir, "HEAD"), "ref: refs/heads/main\n");
  await writeFile(path.join(gitDir, "info", "exclude"), "# Tudo fica fora do git: o repositório existe só pelo origin.\n*\n");
  await writeFile(path.join(gitDir, "config"), CONFIG);
  return true;
}
