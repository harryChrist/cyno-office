import { lstat, mkdir, readdir, readFile, symlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_RETENTION, RETENTION_CLEANUP_PATH, RETENTION_PATH, type RetentionResponse } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { useTestApp } from "../../dev/test-app";
import { canSymlink, useTempDirs } from "../../dev/test-utils";
import { claudeProjectDirName, deletedWorkspaceDate, RetentionService } from "./retention";

const tempDir = useTempDirs();
const setupApp = useTestApp();

const NOW = new Date("2026-11-08T12:00:00.000Z");
const DAY = 86_400_000;
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

const ACTIVE = "11111111-1111-4111-8111-111111111111";
const OLD = "22222222-2222-4222-8222-222222222222";
const RECENT = "33333333-3333-4333-8333-333333333333";
const OLD_DIR = "44444444-4444-4444-8444-444444444444";

async function file(target: string, content: string, ageDays: number): Promise<string> {
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
  const when = new Date(NOW.getTime() - ageDays * DAY);
  await utimes(target, when, when);
  return target;
}

async function exists(target: string): Promise<boolean> {
  return lstat(target).then(
    () => true,
    () => false,
  );
}

/** DATA_DIR e uma pasta ~/.claude/projects falsas, com coisas que podem e que NUNCA podem ser apagadas. */
async function setup() {
  const root = await tempDir();
  const dataDir = path.join(root, "data");
  const projects = path.join(root, "claude", "projects");
  const agentDir = path.join(dataDir, "workspaces", "lab", "agents", "redator");
  await mkdir(agentDir, { recursive: true });
  await writeFile(path.join(agentDir, "session.json"), JSON.stringify({ provider: "claude", sessionId: ACTIVE, started: true }));
  const ours = path.join(projects, claudeProjectDirName(agentDir)!);
  const paths = {
    oldSession: await file(path.join(ours, `${OLD}.jsonl`), "velha", 30),
    activeSession: await file(path.join(ours, `${ACTIVE}.jsonl`), "atual (velha, mas em uso)", 30),
    recentSession: await file(path.join(ours, `${RECENT}.jsonl`), "recente", 1),
    oldSessionDir: await file(path.join(ours, OLD_DIR, "subagents", "a.jsonl"), "sub", 30),
    activeDir: await file(path.join(ours, ACTIVE, "subagents", "b.jsonl"), "sub atual", 30),
    notSession: await file(path.join(ours, "memory", "MEMORY.md"), "não é conversa", 30),
    // Outro projeto do usuário (inclusive com o mesmo começo de nome): nunca.
    otherProject: await file(path.join(projects, "-home-usuario-cyno", `${OLD}.jsonl`), "do usuário", 400),
    samePrefix: await file(path.join(projects, `${claudeProjectDirName(agentDir)}-2`, `${OLD}.jsonl`), "parecido", 400),
    // Logs de tarefa: velho (sai), novo (fica), de tarefa ativa (fica), outro arquivo (fica).
    oldLog: await file(path.join(dataDir, "workspaces", "lab", "logs", "t-velha.jsonl"), "{}", 120),
    newLog: await file(path.join(dataDir, "workspaces", "lab", "logs", "t-nova.jsonl"), "{}", 10),
    activeLog: await file(path.join(dataDir, "workspaces", "lab", "logs", "t-ativa.jsonl"), "{}", 120),
    strayLog: await file(path.join(dataDir, "workspaces", "lab", "logs", "LEIA.txt"), "x", 400),
    brainNote: await file(path.join(dataDir, "workspaces", "lab", "brains", "global", "historico", "2020-01-01-000000-x.md"), "# x", 2000),
  };
  // Outro agente cuja pasta de conversas é um link simbólico para fora: nunca é seguido.
  const outside = path.join(root, "fora");
  const outsideFile = await file(path.join(outside, `${OLD}.jsonl`), "fora", 400);
  const linkedAgent = path.join(dataDir, "workspaces", "lab", "agents", "ligado");
  await mkdir(linkedAgent, { recursive: true });
  if (canSymlink) await symlink(outside, path.join(projects, claudeProjectDirName(linkedAgent)!));
  const forgotten: string[] = [];
  // A pasta da conversa velha (subagentes) também é velha (o mtime da pasta conta).
  for (const dir of [path.join(ours, OLD_DIR, "subagents"), path.join(ours, OLD_DIR)]) {
    const when = new Date(NOW.getTime() - 30 * DAY);
    await utimes(dir, when, when);
  }
  const make = (claudeProjectsDir: string | null = projects) =>
    new RetentionService({
      dataDir,
      claudeProjectsDir: claudeProjectsDir ?? undefined,
      activeTaskIds: (ws) => new Set(ws === "lab" ? ["t-ativa"] : []),
      forgetLogs: (_ws, ids) => forgotten.push(...ids),
      now: () => NOW,
      log: silent,
    });
  return { root, dataDir, projects, ours, paths, outsideFile, make, forgotten };
}

describe("retenção do histórico", () => {
  it("nome da pasta do Claude Code: o caminho com tudo que não é letra/dígito trocado por '-'", () => {
    const rootPrefix = path.resolve("/").replace(/[^a-zA-Z0-9]/g, "-");
    expect(claudeProjectDirName(path.resolve("/home/usuario/cyno/data/workspaces/laboratorio/agents/maestro"))).toBe(`${rootPrefix}home-usuario-cyno-data-workspaces-laboratorio-agents-maestro`);
    expect(claudeProjectDirName(path.resolve("/a/b.c_d e"))).toBe(`${rootPrefix}a-b-c-d-e`);
    expect(claudeProjectDirName(path.resolve(`/${"x".repeat(300)}`))).toBeUndefined();
  });

  it("apaga só conversas velhas das pastas dos nossos agentes (nunca a sessão atual) e logs velhos de tarefas inativas", async () => {
    const { paths, outsideFile, make, forgotten } = await setup();
    const service = make();
    await service.load();
    const result = await service.cleanup();

    expect(await exists(paths.oldSession)).toBe(false);
    expect(await exists(path.dirname(path.dirname(paths.oldSessionDir)))).toBe(false);
    expect(await exists(paths.oldLog)).toBe(false);
    for (const kept of [paths.activeSession, paths.recentSession, paths.activeDir, paths.notSession, paths.otherProject, paths.samePrefix, paths.newLog, paths.activeLog, paths.strayLog, paths.brainNote, outsideFile]) {
      expect(await exists(kept)).toBe(true);
    }
    expect(result.transcripts).toEqual({ files: 2, bytes: "velha".length + "sub".length });
    expect(result.logs).toEqual({ files: 1, bytes: 2 });
    expect(forgotten).toEqual(["t-velha"]);

    // Rodar de novo não acha mais nada.
    expect(await service.cleanup()).toMatchObject({ transcripts: { files: 0 }, logs: { files: 0 } });
  });

  it("Atividade: 180 dias nos arquivos do dia, 60 nas métricas por hora; nunca apaga heartbeat nem marcador", async () => {
    const { dataDir, make } = await setup();
    const day = (ago: number) => new Date(NOW.getTime() - ago * DAY).toISOString().slice(0, 10);
    const wsDir = path.join(dataDir, "workspaces", "lab", "activity");
    const sysDir = path.join(dataDir, "activity");
    const oldWs = await file(path.join(wsDir, `${day(200)}.jsonl`), "{}", 0);
    const keptWs = await file(path.join(wsDir, `${day(170)}.jsonl`), "{}", 0);
    const oldSys = await file(path.join(sysDir, `${day(181)}.jsonl`), "{}", 0);
    const heartbeat = await file(path.join(sysDir, "heartbeat.json"), "{}", 999);
    const marker = await file(path.join(sysDir, ".migrated.json"), "{}", 999);
    await file(path.join(sysDir, "metrics-2026-06.jsonl"), "{}\n", 0);
    const lines = [90, 70, 10].map((ago) => JSON.stringify({ hour: new Date(NOW.getTime() - ago * DAY).toISOString() }));
    // Os dois meses do corte: o mais velho some inteiro; o do corte só perde as linhas com mais de 60 dias.
    await file(path.join(sysDir, `metrics-${day(60).slice(0, 7)}.jsonl`), `${lines.join("\n")}\n`, 0);
    const service = make(null);
    await service.load();
    const removed = await service.cleanActivity(NOW.getTime());
    expect(removed.files).toBe(3);
    expect(await exists(oldWs)).toBe(false);
    expect(await exists(oldSys)).toBe(false);
    expect(await exists(path.join(sysDir, "metrics-2026-06.jsonl"))).toBe(false);
    for (const kept of [keptWs, heartbeat, marker]) expect(await exists(kept)).toBe(true);
    const metrics = (await readFile(path.join(sysDir, `metrics-${day(60).slice(0, 7)}.jsonl`), "utf8")).trim().split("\n");
    // 90 e 70 dias atrás saem se caírem no mesmo arquivo do corte; o de 10 dias sobra.
    expect(metrics.every((line) => Date.parse((JSON.parse(line) as { hour: string }).hour) >= NOW.getTime() - 60 * DAY)).toBe(true);
  });

  it("0 dias = nunca apagar; sem a pasta de projetos do Claude, as conversas não são gerenciadas", async () => {
    const { paths, make } = await setup();
    const keepAll = make();
    await keepAll.update({ transcriptsDays: 0, logsDays: 0 });
    await keepAll.cleanup();
    expect(await exists(paths.oldSession)).toBe(true);
    expect(await exists(paths.oldLog)).toBe(true);

    const unmanaged = make(null);
    await unmanaged.load();
    await unmanaged.update({ transcriptsDays: 1, logsDays: 365 });
    const snapshot = await unmanaged.snapshot();
    expect(snapshot.transcriptsManaged).toBe(false);
    expect(snapshot.usage.transcripts).toEqual({ bytes: 0, files: 0 });
    await unmanaged.cleanup();
    expect(await exists(paths.oldSession)).toBe(true);
  });

  it("guarda a configuração em settings.json e mostra o uso de disco por categoria", async () => {
    const { dataDir, make } = await setup();
    const service = make();
    await service.load();
    expect(service.settings()).toEqual(DEFAULT_RETENTION);
    await service.update({ logsDays: 30 });
    const saved = JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")) as { retention: unknown };
    expect(saved.retention).toEqual({ transcriptsDays: 7, logsDays: 30, approvalsLiveDays: 7, avulsasDays: 0, deletedWorkspacesDays: 7 });
    const reloaded = make();
    await reloaded.load();
    expect(reloaded.settings()).toEqual({ transcriptsDays: 7, logsDays: 30, approvalsLiveDays: 7, avulsasDays: 0, deletedWorkspacesDays: 7 });
    await expect(reloaded.update({ logsDays: -1 })).rejects.toThrow();

    const snapshot = await reloaded.snapshot();
    expect(snapshot.usage.transcripts.files).toBe(6);
    expect(snapshot.usage.logs.files).toBe(4);
    expect(snapshot.usage.brains.files).toBe(1);
    expect(snapshot.transcriptsManaged).toBe(true);
  });

  it("settings.json antigo sem o prazo das aprovações vale 7; o prazo novo é gravado e avisa quem escuta", async () => {
    const { dataDir, make } = await setup();
    await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ retention: { transcriptsDays: 3, logsDays: 30 } }), "utf8");
    const service = make();
    await service.load();
    expect(service.settings()).toEqual({ transcriptsDays: 3, logsDays: 30, approvalsLiveDays: 7, avulsasDays: 0, deletedWorkspacesDays: 7 });
    const changes: [number, number][] = [];
    service.onChange((settings, before) => changes.push([before.approvalsLiveDays, settings.approvalsLiveDays]));
    await service.update({ approvalsLiveDays: 30 });
    await service.update({ approvalsLiveDays: 0 });
    expect(changes).toEqual([[7, 30], [30, 0]]);
    const saved = JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")) as { retention: { approvalsLiveDays: number } };
    expect(saved.retention.approvalsLiveDays).toBe(0);
    await expect(service.update({ approvalsLiveDays: -1 })).rejects.toThrow();
  });
});

describe("tarefas avulsas terminadas (ajuste avulsasDays)", () => {
  it("0 (o padrão) não chama a limpeza; maior que 0 chama uma vez por workspace com o prazo; falha de um não trava os outros", async () => {
    const { dataDir } = await setup();
    await mkdir(path.join(dataDir, "workspaces", "outro"), { recursive: true });
    const calls: [string, number][] = [];
    const make = () =>
      new RetentionService({
        dataDir,
        activeTaskIds: () => new Set(),
        cleanAvulsas: async (ws, days) => {
          calls.push([ws, days]);
          if (ws === "lab") throw new Error("disco cheio");
          return { deleted: 2, archivedDeleted: 1 };
        },
        now: () => NOW,
        log: silent,
      });
    const service = make();
    await service.load();
    expect(service.settings().avulsasDays).toBe(0);
    await service.cleanup();
    expect(calls).toEqual([]);

    await service.update({ avulsasDays: 30 });
    await service.cleanup();
    expect(calls.sort()).toEqual([["lab", 30], ["outro", 30]]);
    // O ajuste fica gravado e volta ao reabrir; valor inválido é recusado.
    const reloaded = make();
    await reloaded.load();
    expect(reloaded.settings().avulsasDays).toBe(30);
    await expect(reloaded.update({ avulsasDays: -1 })).rejects.toThrow();
    await expect(reloaded.update({ avulsasDays: 400 })).rejects.toThrow();
    await reloaded.update({ avulsasDays: 0 });
    calls.length = 0;
    await reloaded.cleanup();
    expect(calls).toEqual([]);
  });
});

describe("workspaces excluídos (ajuste deletedWorkspacesDays)", () => {
  /** Pastas na lixeira: uma de 14 dias, uma de 3, e coisas que NUNCA podem ser apagadas (nome fora do padrão, arquivo solto). */
  async function trash() {
    const dataDir = path.join(await tempDir(), "data");
    await mkdir(dataDir, { recursive: true });
    const make = () => new RetentionService({ dataDir, activeTaskIds: () => new Set(), now: () => NOW, log: silent });
    const dir = path.join(dataDir, "excluidos", "workspaces");
    const folders = {
      old: path.join(dir, "velho-2026-10-25T12-00-00-000Z"),
      recent: path.join(dir, "novo-2026-11-05T12-00-00-000Z"),
      stray: path.join(dir, "sem-carimbo"),
      loose: path.join(dir, "solto-2020-01-01T00-00-00-000Z.txt"),
    };
    // A data de modificação é nova de propósito: quem vale é o carimbo no nome (a cópia do Windows zera o mtime).
    await file(path.join(folders.old, "office.json"), "{}", 0);
    await file(path.join(folders.old, "tasks", "a.json"), "{}", 0);
    await file(path.join(folders.recent, "office.json"), "{}", 0);
    await file(path.join(folders.stray, "x.json"), "{}", 400);
    await file(folders.loose, "x", 400);
    return { dataDir, make, folders };
  }

  it("o padrão são 7 dias: apaga a pasta mais velha pelo carimbo do nome e conta o que saiu; o resto fica", async () => {
    const { make, folders } = await trash();
    const service = make();
    await service.load();
    expect(service.settings().deletedWorkspacesDays).toBe(7);
    expect((await service.snapshot()).usage.deletedWorkspaces.files).toBe(3);
    const result = await service.cleanup();
    expect(result.deletedWorkspaces).toEqual({ bytes: 4, files: 2 });
    expect(await exists(folders.old)).toBe(false);
    expect(await exists(folders.recent)).toBe(true);
    expect(await exists(folders.stray)).toBe(true);
    expect(await exists(folders.loose)).toBe(true);
    expect((await service.snapshot()).usage.deletedWorkspaces.files).toBe(1);
  });

  it("0 = nunca apaga; o prazo muda a limpeza, fica gravado e valor fora da faixa é recusado", async () => {
    const { make, folders } = await trash();
    const service = make();
    await service.load();
    await service.update({ deletedWorkspacesDays: 0 });
    await service.cleanup();
    expect(await exists(folders.old)).toBe(true);

    await service.update({ deletedWorkspacesDays: 2 });
    const reloaded = make();
    await reloaded.load();
    expect(reloaded.settings().deletedWorkspacesDays).toBe(2);
    await reloaded.cleanup();
    expect(await exists(folders.old)).toBe(false);
    expect(await exists(folders.recent)).toBe(false);
    expect(await exists(folders.stray)).toBe(true);
    await expect(reloaded.update({ deletedWorkspacesDays: -1 })).rejects.toThrow();
    await expect(reloaded.update({ deletedWorkspacesDays: 4000 })).rejects.toThrow();
  });

  it("sem a pasta excluidos a limpeza segue normal", async () => {
    const dataDir = path.join(await tempDir(), "data");
    await mkdir(dataDir, { recursive: true });
    const service = new RetentionService({ dataDir, activeTaskIds: () => new Set(), now: () => NOW, log: silent });
    await service.load();
    expect((await service.cleanup()).deletedWorkspaces).toEqual({ bytes: 0, files: 0 });
  });
});

describe("deletedWorkspaceDate", () => {
  it("lê o carimbo que o gerenciador põe no nome e ignora nomes fora do padrão", () => {
    expect(deletedWorkspaceDate("instagram-2026-11-29T12-34-56-789Z")).toBe(Date.parse("2026-11-29T12:34:56.789Z"));
    expect(deletedWorkspaceDate("meu-workspace-com-hifen-2026-01-02T00-00-00-000Z")).toBe(Date.parse("2026-01-02T00:00:00.000Z"));
    expect(deletedWorkspaceDate("instagram")).toBeUndefined();
    expect(deletedWorkspaceDate("2026-11-29T12-34-56-789Z")).toBeUndefined();
    expect(deletedWorkspaceDate("instagram-2026-13-45T99-99-99-999Z")).toBeUndefined();
  });
});

describe("API /api/settings/retention", () => {
  it("GET mostra os padrões; PATCH valida e grava; POST cleanup limpa e conta", async () => {
    const { app, dataDir } = await setupApp();
    const initial = (await app.inject({ method: "GET", url: RETENTION_PATH })).json<RetentionResponse>();
    expect(initial).toMatchObject({ settings: DEFAULT_RETENTION, transcriptsManaged: false, lastCleanup: null });
    expect(initial.usage.brains.files).toBeGreaterThan(0);

    expect((await app.inject({ method: "PATCH", url: RETENTION_PATH, payload: { logsDays: "muito" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: RETENTION_PATH, payload: { outra: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: RETENTION_PATH, payload: { avulsasDays: -5 } })).statusCode).toBe(400);
    const avulsas = await app.inject({ method: "PATCH", url: RETENTION_PATH, payload: { avulsasDays: 90 } });
    expect(avulsas.json<RetentionResponse>().settings.avulsasDays).toBe(90);
    await app.inject({ method: "PATCH", url: RETENTION_PATH, payload: { avulsasDays: 0 } });
    const patched = await app.inject({ method: "PATCH", url: RETENTION_PATH, payload: { transcriptsDays: 3 } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json<RetentionResponse>().settings).toEqual({ transcriptsDays: 3, logsDays: 90, approvalsLiveDays: 7, avulsasDays: 0, deletedWorkspacesDays: 7 });

    const cleaned = await app.inject({ method: "POST", url: RETENTION_CLEANUP_PATH });
    expect(cleaned.statusCode).toBe(200);
    expect(cleaned.json<RetentionResponse>().lastCleanup).toMatchObject({ transcripts: { files: 0 }, logs: { files: 0 } });
    expect(await readdir(dataDir)).toContain("settings.json");
  });
});
