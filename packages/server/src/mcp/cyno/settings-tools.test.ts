import { describe, expect, it, vi } from "vitest";
import { useTestApp } from "../../dev/test-app";

vi.setConfig({ testTimeout: 30_000 });

const setupApp = useTestApp();

async function setup() {
  const ctx = await setupApp();
  const tool = (name: string) => ctx.app.cyno.tools().find((candidate) => candidate.name === name)!;
  const update = (input: Record<string, unknown>) => tool("update_settings").call(tool("update_settings").input.parse(input) as never);
  const read = async () => (await tool("get_settings").call({} as never)).text;
  return { ...ctx, read, update };
}

describe("Cyno: configurações gerais", () => {
  it("lê e troca modelos padrão, orçamento e ajustes dele; as telas veem a mesma coisa", async () => {
    const ctx = await setup();
    expect(await ctx.read()).toContain("Default models");
    const changed = await ctx.update({ default_models: { agents: { engine: "claude", effort: "high" } }, budget: { weekUsd: 50 }, cyno: { idle_minutes: 25 } });
    expect(changed.isError).toBeUndefined();
    const models = (await ctx.app.inject({ method: "GET", url: "/api/settings/models" })).json<{ defaults: { agentes: unknown } }>();
    expect(models.defaults.agentes).toEqual({ engine: "claude", effort: "high" });
    const text = await ctx.read();
    expect(text).toContain("week US$ 50");
    expect(text).toContain("sleeps after 25 idle minutes");
  });

  it("guardar por menos tempo e ligar conectores locais exigem o OK do dono, e a recusa não grava nada", async () => {
    const ctx = await setup();
    await ctx.update({ local_connectors: false });
    const refused = await ctx.update({ retention: { logsDays: 7 }, local_connectors: true, cyno: { idle_minutes: 30 } });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Nothing changed");
    expect(refused.text).toContain("logsDays");
    expect(refused.text).toContain("local connectors");
    const before = await ctx.read();
    expect(before).toContain("logsDays 90");
    expect(before).toContain("Local connectors: off");
    expect(before).not.toContain("sleeps after 30");
    expect((await ctx.update({ retention: { logsDays: 7 }, owner_confirmed: true })).isError).toBeUndefined();
    expect(await ctx.read()).toContain("logsDays 7");
    // Guardar por mais tempo não apaga nada: dispensa a confirmação.
    expect((await ctx.update({ retention: { logsDays: 365 } })).isError).toBeUndefined();
  });

  it("regra de limite que não existe e pedido vazio são recusados", async () => {
    const ctx = await setup();
    expect((await ctx.update({ plan_limit: { key: "nada", enabled: true } })).text).toContain("no plan limit rule");
    expect((await ctx.update({})).text).toContain("Nothing to change");
  });
});
