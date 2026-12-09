import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { REPO_ROOT } from "../../config";
import { defineTool, type McpTool, type McpToolResult } from "../protocol";

/**
 * `app_guide`: os guias do aplicativo, consultados SÓ quando o Cyno precisa explicar como algo funciona (nada
 * entra no contexto antes). Lidos do disco a cada consulta: `docs/` do repositório, ou a cópia que vai junto do
 * servidor empacotado no app de Windows (veja `build-resources.mjs`, que usa a mesma lista).
 */

export const GUIDE_FILES = ["usando-o-escritorio", "como-criar-agentes-e-workspaces", "conectar-o-gmail", "mcp-regras-e-permissoes", "decisoes-e-limitacoes", "como-rodar"] as const;

const SECTION_MAX_CHARS = 8000;
const SEARCH_RESULTS = 6;
const SNIPPET_CHARS = 220;

export type GuideSection = { id: string; guide: string; title: string; body: string };

/** A pasta dos guias: ao lado do servidor empacotado, ou `docs/` do repositório. */
export function guidesDir(): string {
  const bundled = fileURLToPath(new URL("./docs/", import.meta.url));
  return existsSync(path.join(bundled, `${GUIDE_FILES[0]}.md`)) ? bundled : path.join(REPO_ROOT, "docs");
}

/** Divide um guia pelas seções (`##` e `###`); o id é `guia#número`. */
export function guideSections(guide: string, markdown: string): GuideSection[] {
  const sections: GuideSection[] = [];
  let title = "Introdução";
  let parent = "";
  let lines: string[] = [];
  let fenced = false;
  const flush = () => {
    const body = lines.join("\n").trim();
    if (body) sections.push({ id: `${guide}#${sections.length + 1}`, guide, title, body });
    lines = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = fenced ? null : /^(##|###) +(.+)$/.exec(line);
    if (!heading) {
      lines.push(line);
      continue;
    }
    flush();
    if (heading[1] === "##") parent = heading[2]!.trim();
    title = heading[1] === "##" || !parent ? heading[2]!.trim() : `${parent} > ${heading[2]!.trim()}`;
  }
  flush();
  return sections;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** As seções que mais falam das palavras procuradas (o título pesa mais; sem acento e sem caixa). */
export function searchGuides(sections: GuideSection[], query: string): { section: GuideSection; snippet: string }[] {
  const words = [...new Set(plain(query).split(/[^a-z0-9]+/).filter((word) => word.length > 2))];
  if (words.length === 0) return [];
  return sections
    .map((section) => {
      const title = plain(section.title);
      const body = plain(section.body);
      let score = 0;
      for (const word of words) {
        if (title.includes(word)) score += 20;
        const hits = body.split(word).length - 1;
        if (hits > 0) score += 10 + Math.min(hits, 8);
      }
      const first = words.map((word) => body.indexOf(word)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
      const snippet = section.body.slice(Math.max(0, first - 60), first + SNIPPET_CHARS).replace(/\s+/g, " ").trim();
      return { section, snippet, score };
    })
    .filter((found) => found.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, SEARCH_RESULTS);
}

async function readGuides(dir: string): Promise<GuideSection[]> {
  const all = await Promise.all(
    GUIDE_FILES.map(async (guide) => {
      try {
        return guideSections(guide, await readFile(path.join(dir, `${guide}.md`), "utf8"));
      } catch {
        return [];
      }
    }),
  );
  return all.flat();
}

export function guideTools(dir: () => string = guidesDir): McpTool[] {
  return [
    defineTool({
      name: "app_guide",
      description:
        "Looks up the user guides of this application (in Brazilian Portuguese). Use it ONLY when you need to understand how something works to answer the owner (how to do something on a screen, what a setting does, limits). Pass `query` with a few Portuguese keywords to get the matching sections, then `section` with an id to read it (`page` for the rest of a long one). With no arguments it lists the guides and section titles.",
      input: z.object({
        query: z.string().trim().min(3).max(200).optional(),
        section: z.string().trim().max(80).optional().describe("A section id from the search or the list"),
        page: z.number().int().min(1).max(50).optional(),
      }),
      call: async ({ query, section, page }): Promise<McpToolResult> => {
        const sections = await readGuides(dir());
        if (sections.length === 0) return { text: "The guides are not available in this installation. Say you cannot check them; do not guess how the screens work.", isError: true };
        if (section) {
          const found = sections.find((candidate) => candidate.id === section);
          if (!found) return { text: `No section "${section}". Search with \`query\`.`, isError: true };
          const pages = Math.ceil(found.body.length / SECTION_MAX_CHARS);
          const wanted = Math.min(page ?? 1, pages);
          return { text: `${found.guide}.md — ${found.title}${pages > 1 ? ` (page ${wanted} of ${pages})` : ""}\n\n${found.body.slice((wanted - 1) * SECTION_MAX_CHARS, wanted * SECTION_MAX_CHARS)}` };
        }
        if (query) {
          const found = searchGuides(sections, query);
          if (found.length === 0) return { text: "Nothing in the guides matches. Try other words; if it is not there, say you did not find it." };
          return { text: found.map(({ section: hit, snippet }) => `- ${hit.id} — ${hit.title}\n  …${snippet}…`).join("\n") };
        }
        return { text: sections.map((item) => `- ${item.id} — ${item.title}`).join("\n").slice(0, SECTION_MAX_CHARS) };
      },
    }),
  ];
}
