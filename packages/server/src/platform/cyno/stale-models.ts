import { ENGINE_FALLBACK_MODELS, isCliEngine, type AgentEngine, type EngineInfo } from "@cyno/shared";
import type { WorkspaceManager } from "../workspaces/manager";

/**
 * Modelos que não existem mais. As CLIs trocam os nomes de vez em quando (o Antigravity lista os dele em
 * `agy models`); um agente que guardou o nome antigo só falharia na próxima tarefa. Aqui se compara o que cada
 * agente usa com a lista que o motor informa AGORA e se sugere o mais parecido.
 */

/** Quem usa um modelo (agente, id e workspace) e o que escolheu. `model` ausente = o padrão do motor. */
export type ModelUse = { agent: string; agentId: string; workspace: string; engine: AgentEngine; model?: string };

export type StaleModel = ModelUse & { model: string; suggestion?: string };

const words = (text: string): Set<string> => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

/** O id da lista mais parecido com `model` (palavras em comum, ex.: gemini-3.8-flash-medium → gemini-3.9-flash-medium); nada se for pouco parecido. */
export function closestModel(model: string, ids: readonly string[]): string | undefined {
  const wanted = words(model);
  let best: { id: string; score: number } | undefined;
  for (const id of ids) {
    const candidate = words(id);
    const shared = [...wanted].filter((word) => candidate.has(word)).length;
    const score = shared / (wanted.size + candidate.size - shared);
    if (!best || score > best.score) best = { id, score };
  }
  return best && best.score >= 0.5 ? best.id : undefined;
}

/**
 * Dos usos, os que citam um modelo que o motor não lista. Não conclui nada quando não dá para saber: motor ausente,
 * indisponível, de texto livre ou com a lista vazia (a detecção falhou ou a CLI não informa modelos).
 */
export function findStaleModels(engines: readonly EngineInfo[], uses: readonly ModelUse[]): StaleModel[] {
  const stale: StaleModel[] = [];
  for (const use of uses) {
    if (!isCliEngine(use.engine)) continue;
    const info = engines.find((candidate) => candidate.engine === use.engine);
    if (!info?.available || info.freeModel || info.models.length === 0) continue;
    const fallback = use.engine === "claude" || use.engine === "gemini" ? ENGINE_FALLBACK_MODELS[use.engine].model : undefined;
    const model = use.model ?? fallback;
    if (!model || info.models.some((candidate) => candidate.id === model)) continue;
    const suggestion = closestModel(model, info.models.map((candidate) => candidate.id));
    stale.push({ ...use, model, ...(suggestion ? { suggestion } : {}) });
  }
  return stale;
}

/** O motor/modelo de cada agente de CLI de todos os workspaces (simulados ficam de fora). */
export function collectModelUses(workspaces: Pick<WorkspaceManager, "list" | "find">): ModelUse[] {
  const uses: ModelUse[] = [];
  for (const workspace of workspaces.list()) {
    const runtime = workspaces.find(workspace.id);
    if (!runtime) continue;
    for (const agent of runtime.store.snapshot().agents) {
      if (agent.engine && isCliEngine(agent.engine)) uses.push({ agent: agent.name, agentId: agent.id, workspace: workspace.name, engine: agent.engine, ...(agent.model ? { model: agent.model } : {}) });
    }
  }
  return uses;
}
