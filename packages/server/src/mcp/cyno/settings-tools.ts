import {
  AGENT_EFFORTS,
  describeModelChoice,
  IMPLEMENTED_CLI_ENGINES,
  updateBudgetBodySchema,
  updateRetentionBodySchema,
  usagePercent,
  USAGE_GUARD_MIN_PERCENT,
  type AgentEngine,
  type BudgetResponse,
  type CynoSettingsResponse,
  type EngineInfo,
  type ModelChoice,
  type ModelDefaults,
  type RetentionSettings,
  type UpdateBudgetBody,
  type UpdateCynoSettingsBody,
  type UpdateRetentionBody,
  type UsageGuardRuleBody,
  type UsageGuardView,
} from "@cyno/shared";
import { z } from "zod";
import { defineTool, type McpTool, type McpToolResult } from "../protocol";
import { checkModelExists } from "../structure-tools";

/** As configurações gerais da instalação que o Cyno lê e troca (as mesmas das telas de Configurações). */
export type PlatformSettingsPort = {
  models: { get: () => ModelDefaults; set: (defaults: ModelDefaults) => Promise<ModelDefaults> };
  retention: { get: () => Promise<RetentionSettings>; update: (change: UpdateRetentionBody) => Promise<unknown> };
  budget: { status: () => Promise<BudgetResponse>; set: (change: UpdateBudgetBody) => Promise<unknown> };
  planLimits: { view: () => UsageGuardView; setRule: (body: UsageGuardRuleBody) => Promise<unknown>; release: (key?: string) => Promise<unknown> };
  remoteControl: { get: () => boolean; set: (enabled: boolean) => Promise<unknown> };
  localConnectors: { get: () => boolean; set: (enabled: boolean) => Promise<unknown> };
};

export type SettingsToolsDeps = {
  platform: PlatformSettingsPort;
  cyno: { get: () => CynoSettingsResponse; update: (patch: UpdateCynoSettingsBody) => Promise<unknown> };
  engines: () => Promise<EngineInfo[]>;
  /** Registra no chat do Cyno o que mudou (o dono vê). */
  announce: (changes: string[]) => void;
};

const engineChoice = z.object({ engine: z.enum(IMPLEMENTED_CLI_ENGINES), model: z.string().trim().min(1).max(80).optional(), effort: z.enum(AGENT_EFFORTS).optional() });

const updateInput = z.object({
  default_models: z
    .object({
      maestro: engineChoice.optional().describe("Maestro of workspaces created from now on"),
      agents: engineChoice.optional().describe("Default for agents of workspaces created from now on"),
      subagents: z.object({ engine: z.enum(["claude", "gemini"]), model: z.string().trim().min(1).max(80).optional(), effort: z.enum(AGENT_EFFORTS).optional() }).optional(),
    })
    .optional(),
  plan_limit: z
    .object({ key: z.string().min(1).max(160).describe("Rule key from get_settings"), enabled: z.boolean().optional(), percent: z.number().int().min(USAGE_GUARD_MIN_PERCENT).max(100).optional() })
    .optional()
    .describe("Pauses work when the subscription usage reaches the percentage"),
  release_pause: z.object({ key: z.string().min(1).max(160).optional().describe("Omit to release all") }).optional(),
  budget: z.object({ dayUsd: updateBudgetBodySchema.shape.dayUsd, weekUsd: updateBudgetBodySchema.shape.weekUsd, monthUsd: updateBudgetBodySchema.shape.monthUsd }).optional().describe("API-equivalent budget (only warns). null removes a limit"),
  retention: z
    .object({
      transcriptsDays: updateRetentionBodySchema.shape.transcriptsDays,
      logsDays: updateRetentionBodySchema.shape.logsDays,
      approvalsLiveDays: updateRetentionBodySchema.shape.approvalsLiveDays,
      avulsasDays: updateRetentionBodySchema.shape.avulsasDays,
      deletedWorkspacesDays: updateRetentionBodySchema.shape.deletedWorkspacesDays,
    })
    .optional()
    .describe("Days kept on disk; 0 = never delete"),
  remote_control: z.boolean().optional().describe("Claude Code Remote Control on the Maestros"),
  local_connectors: z.boolean().optional().describe("Local (stdio) connectors, which run commands on this machine"),
  cyno: z.object({ idle_minutes: z.number().int().min(1).max(1440).optional(), digest_enabled: z.boolean().optional(), digest_time: z.string().regex(/^\d{2}:\d{2}$/).optional(), digest_frequency: z.enum(["daily", "weekly"]).optional() }).optional(),
  owner_confirmed: z.boolean().optional().describe("true ONLY when the owner explicitly asked for or confirmed a change that deletes data or loosens a protection"),
});

type UpdateInput = z.output<typeof updateInput>;

/** Retenção que apaga e que passa a guardar menos (0 = nunca apaga). Aprovações só são arquivadas. */
const DELETING_RETENTION = ["transcriptsDays", "logsDays", "avulsasDays", "deletedWorkspacesDays"] as const;

/** O que, no pedido, apaga dados ou afrouxa uma proteção: só passa com a confirmação do dono. */
export async function sensitiveChanges(platform: PlatformSettingsPort, input: UpdateInput): Promise<string[]> {
  const found: string[] = [];
  if (input.retention) {
    const current = await platform.retention.get();
    for (const key of DELETING_RETENTION) {
      const next = input.retention[key];
      if (next !== undefined && next !== 0 && (current[key] === 0 || next < current[key])) found.push(`retention ${key} ${current[key] || "never"} -> ${next} days deletes older data`);
    }
  }
  if (input.plan_limit) {
    const rule = platform.planLimits.view().rules.find((candidate) => candidate.key === input.plan_limit!.key);
    if (rule?.enabled && (input.plan_limit.enabled === false || (input.plan_limit.percent ?? 0) > rule.percent)) found.push(`loosens the plan limit "${rule.engineLabel} ${rule.label}"`);
  }
  if (input.release_pause) found.push("releases a pause of the plan limit");
  if (input.remote_control === true && !platform.remoteControl.get()) found.push("turns Remote Control on");
  if (input.local_connectors === true && !platform.localConnectors.get()) found.push("turns local connectors on (they run commands on this machine)");
  return found;
}

async function describeSettings(deps: SettingsToolsDeps): Promise<string> {
  const { platform } = deps;
  const models = platform.models.get();
  const choice = (value: ModelChoice | undefined) => (value ? describeModelChoice(value) : "not set");
  const retention = await platform.retention.get();
  const budget = await platform.budget.status();
  const rules = platform.planLimits.view().rules;
  const cyno = deps.cyno.get().settings;
  const money = (value: number | undefined) => (value === undefined ? "none" : `US$ ${value}`);
  return [
    "Platform settings (general; each workspace also has its own).",
    "",
    "Default models (apply to workspaces created from now on):",
    `- maestro: ${choice(models.maestro)}`,
    `- agents: ${choice(models.agentes)}`,
    ...Object.entries(models.subagentes).map(([engine, value]) => `- subagents (${engine}): ${value?.model ?? "same as the agent"}${value?.effort ? `, effort ${value.effort}` : ""}`),
    "",
    "Plan limits (pause work at a percentage of the subscription usage):",
    ...(rules.length > 0
      ? rules.map((rule) => `- key ${rule.key}: ${rule.engineLabel} ${rule.label}: ${rule.enabled ? `ON at ${rule.percent}%` : "off"}${rule.utilization === undefined ? "" : `, using ${usagePercent(rule.utilization)}% now`}${rule.paused ? ", PAUSED" : ""}`)
      : ["- no rule available yet"]),
    "",
    `Budget (only warns): day ${money(budget.limits.dayUsd)}, week ${money(budget.limits.weekUsd)}, month ${money(budget.limits.monthUsd)}.`,
    `Retention in days (0 = never): transcriptsDays ${retention.transcriptsDays}, logsDays ${retention.logsDays}, approvalsLiveDays ${retention.approvalsLiveDays}, avulsasDays ${retention.avulsasDays}, deletedWorkspacesDays ${retention.deletedWorkspacesDays}.`,
    `Remote Control: ${platform.remoteControl.get() ? "on" : "off"}. Local connectors: ${platform.localConnectors.get() ? "on" : "off"}.`,
    `Cyno: sleeps after ${cyno.idleMinutes} idle minutes; digest ${cyno.digest.enabled ? `${cyno.digest.frequency} at ${cyno.digest.time}` : "off"}.`,
    "",
    "Not available to you: engine accounts and logins, engine program paths, the app password. The owner changes those in Settings.",
  ].join("\n");
}

async function applySettings(deps: SettingsToolsDeps, input: UpdateInput): Promise<string> {
  const { platform } = deps;
  const { owner_confirmed: confirmed, ...changes } = input;
  if (Object.values(changes).every((value) => value === undefined)) throw new Error("Nothing to change.");
  // Tudo é conferido antes de gravar a primeira mudança.
  const sensitive = await sensitiveChanges(platform, input);
  if (sensitive.length > 0 && !confirmed) {
    throw new Error(`Nothing changed. This needs the owner's OK: ${sensitive.join("; ")}. If they have not asked for exactly this, ask them in the chat; then call again with owner_confirmed: true.`);
  }
  if (input.plan_limit && !platform.planLimits.view().rules.some((rule) => rule.key === input.plan_limit!.key)) throw new Error(`Nothing changed. There is no plan limit rule "${input.plan_limit.key}" (see get_settings).`);
  const wanted = input.default_models;
  const modelChecks: [AgentEngine, string | undefined][] = [wanted?.maestro, wanted?.agents, wanted?.subagents].flatMap((value) => (value ? [[value.engine, value.model] as [AgentEngine, string | undefined]] : []));
  for (const [engine, model] of modelChecks) {
    const problem = model ? await checkModelExists({ engines: deps.engines }, engine, model) : undefined;
    if (problem) throw new Error(`Nothing changed. ${problem}`);
  }

  const done: string[] = [];
  if (wanted && (wanted.maestro || wanted.agents || wanted.subagents)) {
    const current = platform.models.get();
    const clean = (value: { engine: ModelChoice["engine"]; model?: string | undefined; effort?: ModelChoice["effort"] | undefined }): ModelChoice => ({ engine: value.engine, ...(value.model ? { model: value.model } : {}), ...(value.effort ? { effort: value.effort } : {}) });
    const { subagents } = wanted;
    await platform.models.set({
      ...current,
      ...(wanted.maestro ? { maestro: clean(wanted.maestro) } : {}),
      ...(wanted.agents ? { agentes: clean(wanted.agents) } : {}),
      ...(subagents ? { subagentes: { ...current.subagentes, [subagents.engine]: { ...(subagents.model ? { model: subagents.model } : {}), ...(subagents.effort ? { effort: subagents.effort } : {}) } } } : {}),
    });
    done.push("modelos padrão (valem para workspaces novos)");
  }
  if (input.plan_limit) {
    await platform.planLimits.setRule(input.plan_limit);
    done.push("limite do plano");
  }
  if (input.release_pause) {
    await platform.planLimits.release(input.release_pause.key);
    done.push("pausa por limite liberada");
  }
  if (input.budget) {
    await platform.budget.set(updateBudgetBodySchema.parse(input.budget));
    done.push("orçamento");
  }
  if (input.retention) {
    await platform.retention.update(updateRetentionBodySchema.parse(input.retention));
    done.push("tempo de retenção");
  }
  if (input.remote_control !== undefined) {
    await platform.remoteControl.set(input.remote_control);
    done.push(`Remote Control ${input.remote_control ? "ligado" : "desligado"}`);
  }
  if (input.local_connectors !== undefined) {
    await platform.localConnectors.set(input.local_connectors);
    done.push(`conectores locais ${input.local_connectors ? "ligados" : "desligados"}`);
  }
  if (input.cyno) {
    const { idle_minutes: idle, digest_enabled: enabled, digest_time: time, digest_frequency: frequency } = input.cyno;
    await deps.cyno.update({
      ...(idle !== undefined ? { idleMinutes: idle } : {}),
      ...(enabled !== undefined || time || frequency ? { digest: { ...(enabled !== undefined ? { enabled } : {}), ...(time ? { time } : {}), ...(frequency ? { frequency } : {}) } } : {}),
    });
    done.push("ajustes do Cyno");
  }
  deps.announce(done);
  return `Changed: ${done.join(", ")}. Check with get_settings and tell the owner in one or two sentences (Brazilian Portuguese).`;
}

async function guarded(run: () => Promise<string>): Promise<McpToolResult> {
  try {
    return { text: await run() };
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}

/** `get_settings` e `update_settings`: as configurações gerais pelo chat do Cyno. */
export function settingsTools(deps: SettingsToolsDeps): McpTool[] {
  return [
    defineTool({
      name: "get_settings",
      description: "Reads the general settings of the platform: default models, plan limits (usage pause), budget, retention, Remote Control, local connectors and your own settings. Read-only.",
      input: z.object({}),
      call: () => guarded(() => describeSettings(deps)),
    }),
    defineTool({
      name: "update_settings",
      description:
        "Changes general settings of the platform (the same as the Settings screens). Pass only what changes; call get_settings first. Only for what the owner asked. Changes that delete data (shorter retention) or loosen a protection (plan limit, local connectors, Remote Control) also need owner_confirmed: true after the owner said yes. Default models only affect workspaces created later: for existing ones use set_workspace_models or set_agent_model.",
      input: updateInput,
      call: (input) => guarded(() => applySettings(deps, input)),
    }),
  ];
}
