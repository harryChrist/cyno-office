import { buildProjectPlan, projectDefaults, type ForYouItem, type Project, type Task } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { repeatedFailure, requestDetail, requestLine, requestProblems, requestView, type RequestSnapshot } from "./request-view";

const AT = "2026-11-12T12:00:00.000Z";
const NOW = Date.parse(AT);
const names: Record<string, string> = { eco: "Eco", sol: "Sol" };
const pool = { agents: [{ id: "eco", name: "Eco" }, { id: "sol", name: "Sol" }] };

function project(): Project {
  const plan = buildProjectPlan(
    {
      sprints: [{ ref: "a", name: "Sprint 1", goal: "Base", start_at: "2026-11-10T12:00:00.000Z" }, { ref: "b", name: "Sprint 2" }],
      tasks: [
        { ref: "D1", title: "Front", briefing: "g", kind: "group" },
        { ref: "T1", title: "Tela", briefing: "Tela", owner: "Eco", parent: "D1", sprint: "a" },
        { ref: "T2", title: "Arte", briefing: "Arte", owner: "Sol", parent: "D1", sprint: "b" },
      ],
    },
    pool,
    AT,
    NOW,
  );
  if (!plan.ok) throw new Error("setup");
  const sprints = plan.sprints.map((sprint, index) => ({ ...sprint, status: index === 0 ? ("ativa" as const) : ("planejada" as const) }));
  return { ...projectDefaults(), id: "req-1", title: "Curso", status: "ativo", version: 1, tasks: plan.tasks, sprints, labels: [], createdAt: AT, updatedAt: AT } as unknown as Project;
}

const snap = (plan: Project, forYou: ForYouItem[] = []): RequestSnapshot => ({
  workspaceName: "Principal",
  project: plan,
  tasks: [{ id: "req-1", status: "in_progress" } as Task],
  forYou,
  media: [],
  agentName: (id) => names[id],
});
const record = { projectId: "req-1", workspace: "principal", title: "Curso", address: "principal/maestro", sentAt: AT };

describe("o estado de um pedido do Cyno mostra a sprint e a entrega esperando o OK", () => {
  it("sprint ativa com o dia, e o detalhe em árvore com as sprints", () => {
    const view = requestView(record, snap(project()), NOW);
    expect(view.sprint).toBe("Sprint 1 · day 3 of 7");
    expect(view.deliveryWaiting).toBeUndefined();
    expect(requestLine(view)).toContain("Sprint 1 · day 3 of 7");
    const detail = requestDetail(view, snap(project()));
    expect(detail).toContain("Sprints:");
    expect(detail).toContain("- Sprint 1 [ativa] 2026-11-10 → 2026-11-17; 0/1 done; goal: Base");
    expect(detail).toContain("- D1 «Front» (deliverable) [to do] 0/2; Eco, Sol");
    expect(detail).toContain("  - T1 «Tela» [to do]");
  });

  it("sprint fechando: a entrega que espera o OK do dono aparece na linha e no detalhe", () => {
    const plan = project();
    plan.sprints![0] = { ...plan.sprints![0]!, status: "fechando", summary: { builtAt: AT, done: [{ ref: "T1", title: "Tela", assignees: ["eco"], finishedAt: AT }], carried: [], failed: [], skipped: [], byAgent: {}, workedMs: 0 } };
    const view = requestView(record, snap(plan), NOW);
    expect(view.sprint).toBeUndefined();
    expect(view.deliveryWaiting).toBe("Sprint 1");
    expect(requestLine(view)).toContain("Sprint 1 delivery waits for the owner's OK");
    expect(requestDetail(view, snap(plan))).toContain("delivery waits for the owner's OK (1 done, 0 carried over)");
  });

  it("projeto sem sprints: nada de sprint na linha", () => {
    const plan = project();
    plan.sprints = [];
    const view = requestView(record, snap(plan), NOW);
    expect(view.sprint).toBeUndefined();
    expect(requestLine(view)).not.toContain("Sprint");
  });
});

describe("progresso do pedido por unidade (módulos ou tarefas)", () => {
  it("projeto com módulos conta módulos, mostra a dependência do módulo e informa a unidade", () => {
    const plan = project();
    plan.tasks.push(
      { ...plan.tasks[0]!, ref: "D2", title: "Back", dependsOn: ["D1"], order: 2000 },
      { ...plan.tasks[1]!, ref: "T3", title: "API", parent: "D2", ownerId: "eco", dependsOn: [], sprintId: undefined, status: "backlog" },
    );
    Object.assign(plan.tasks.find((task) => task.ref === "T1")!, { status: "concluida" });
    Object.assign(plan.tasks.find((task) => task.ref === "T2")!, { status: "concluida" });
    const view = requestView(record, snap(plan), NOW);
    expect(view).toMatchObject({ tasksDone: 1, tasksTotal: 2, unit: "modulos" });
    expect(requestLine(view)).toContain("1/2 modules");
    const detail = requestDetail(view, snap(plan));
    expect(detail).toContain(", 1/2 modules done.");
    expect(detail).toContain("- D2 «Back» (deliverable) [backlog] 0/1; Eco; depends on D1");
  });

  it("projeto só com tarefas continua contando tarefas", () => {
    const plan = project();
    plan.tasks = plan.tasks.filter((task) => task.ref !== "D1").map((task) => ({ ...task, parent: undefined }));
    const view = requestView(record, snap(plan), NOW);
    expect(view).toMatchObject({ tasksDone: 0, tasksTotal: 2, unit: "tarefas" });
    expect(requestLine(view)).toContain("0/2 tasks");
  });
});

describe("o Cyno fica sabendo o que deu errado", () => {
  it("tarefa que falhou vem com quem fez e o motivo, no começo do detalhe", () => {
    const plan = project();
    const leaf = plan.tasks.find((task) => task.ref === "T1")!;
    Object.assign(leaf, { status: "falhou", failure: "O site pediu login" });
    const found = requestProblems("req-1", snap(plan));
    expect(found).toHaveLength(1);
    expect(found[0]!.line).toBe("- T1 «Tela» failed (Eco): O site pediu login");
    const detail = requestDetail(requestView(record, snap(plan), NOW), snap(plan));
    expect(detail.indexOf("What went wrong:")).toBeLessThan(detail.indexOf("Tasks:"));
  });

  it("pedido que falhou sem virar tarefas traz o erro; cancelado não é problema", () => {
    const failed = { ...snap(project()), project: undefined, tasks: [{ id: "req-1", status: "failed", failureKind: "motor", result: "modelo não existe" } as Task] };
    expect(requestProblems("req-1", failed).map((problem) => problem.line)).toEqual(["- The request itself failed [engine error]: modelo não existe"]);
    const cancelled = { ...failed, tasks: [{ id: "req-1", status: "failed", outcome: "cancelled" } as Task] };
    expect(requestProblems("req-1", cancelled)).toEqual([]);
  });

  it("duas falhas do mesmo trabalho seguram o reenvio até o dono falar", () => {
    const failed = (projectId: string, closedAt: string) => ({ projectId, state: "falhou" as const, sentAt: AT, closedAt });
    const two = [failed("a", "2026-11-12T10:00:00.000Z"), failed("b", "2026-11-12T11:00:00.000Z")];
    expect(repeatedFailure(two.slice(0, 1), 0)).toBeUndefined();
    expect(repeatedFailure(two, 0)).toEqual({ times: 2, last: "b" });
    expect(repeatedFailure(two, Date.parse("2026-11-12T11:30:00.000Z"))).toBeUndefined();
  });
});
