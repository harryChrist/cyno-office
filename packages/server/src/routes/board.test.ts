import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Board } from "@cyno/shared";
import { describe, expect, it } from "vitest";
import { call, wsApi } from "../dev/test-api";
import { useTestApp } from "../dev/test-app";

const setupApp = useTestApp();

describe("API: quadros", () => {
  it("lista, detalhe, página, dados, PATCH e DELETE", async () => {
    const setup = await setupApp();
    const { app } = setup;
    const boards = setup.workspaces.get("principal").boards;
    expect(await call<Board[]>(app, "GET", `${wsApi()}/boards`)).toEqual([]);
    await boards.create({ title: "Obras", description: "Catálogo", html: "<script>alert(1)</script>", createdBy: "clara" });
    await boards.create({ title: "Estudos", description: "Concurso", html: "<p>e</p>", createdBy: "clara" });
    await boards.setData("Q-0001", { text: '{"works":{"w1":{"n":"A"}}}' });

    const list = await call<Board[]>(app, "GET", `${wsApi()}/boards`);
    expect(list.map((board) => board.id)).toEqual(["Q-0001", "Q-0002"]);
    expect(await call<Board>(app, "GET", `${wsApi()}/boards/Q-0001`)).toMatchObject({ title: "Obras", dataBytes: 26 });

    const page = await app.inject({ method: "GET", url: `${wsApi()}/boards/Q-0001/page` });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/plain");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["content-security-policy"]).toBe("sandbox");
    expect(page.body).toBe("<script>alert(1)</script>");

    const data = await app.inject({ method: "GET", url: `${wsApi()}/boards/Q-0001/data` });
    expect(data.headers["content-type"]).toContain("application/json");
    expect(data.json()).toEqual({ works: { w1: { n: "A" } } });

    expect(await call<Board>(app, "PATCH", `${wsApi()}/boards/Q-0001`, { title: "Novo nome", description: "Outra" })).toMatchObject({ title: "Novo nome", description: "Outra" });
    expect((await app.inject({ method: "PATCH", url: `${wsApi()}/boards/Q-0001`, payload: { title: "" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: `${wsApi()}/boards/Q-0001`, payload: { source: "x" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `${wsApi()}/boards/Q-0099` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `${wsApi()}/boards/Q-0099/data` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `${wsApi()}/boards/xyz` })).statusCode).toBe(400);

    await call(app, "DELETE", `${wsApi()}/boards/Q-0001`);
    expect((await app.inject({ method: "GET", url: `${wsApi()}/boards/Q-0001/page` })).statusCode).toBe(404);
    expect((await call<Board[]>(app, "GET", `${wsApi()}/boards`)).map((board) => board.id)).toEqual(["Q-0002"]);
  });

  it("internet do quadro: desligada recusa; ligada busca só os endereços liberados, com o segredo trocado no servidor e mascarado na volta", async () => {
    // A "API de fora": devolve o caminho e o cabeçalho que recebeu (ecoar o token é o pior caso).
    const seen: { url?: string; auth?: string } = {};
    const api = createServer((request, response) => {
      seen.url = request.url;
      seen.auth = request.headers.authorization;
      response.setHeader("Content-Type", "application/json");
      response.setHeader("Set-Cookie", "sessao=x");
      response.end(JSON.stringify({ ok: true, echo: request.headers.authorization }));
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const port = (api.address() as AddressInfo).port;
    try {
      const setup = await setupApp();
      const { app } = setup;
      await setup.workspaces.get("principal").boards.create({ title: "ClickUp", description: "Tarefas", html: "<p>x</p>", createdBy: "clara" });
      const fetchBoard = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `${wsApi()}/boards/Q-0001/fetch`, payload });
      const target = `http://127.0.0.1:${port}/tarefas?token={{secret:clickup}}`;

      expect((await fetchBoard({ url: target })).statusCode).toBe(403);

      // Com "*", a rede local continua fechada; listada pelo endereço, abre.
      await call(app, "PUT", `${wsApi()}/boards/Q-0001/network`, { enabled: true, domains: ["*"] });
      expect((await fetchBoard({ url: `http://127.0.0.1:${port}/` })).statusCode).toBe(403);
      const on = await call<Board>(app, "PUT", `${wsApi()}/boards/Q-0001/network`, { enabled: true, domains: [`http://127.0.0.1:${port}/qualquer/caminho`] });
      expect(on.network).toEqual({ domains: [`127.0.0.1:${port}`] });
      expect((await fetchBoard({ url: `http://127.0.0.1:${port + 1}/` })).statusCode).toBe(403);

      expect((await fetchBoard({ url: target })).statusCode).toBe(400); // segredo ainda não guardado
      const withSecret = await call<Board>(app, "PUT", `${wsApi()}/boards/Q-0001/secrets/clickup`, { value: "pk_123456" });
      expect(withSecret.secretNames).toEqual(["clickup"]);
      expect(JSON.stringify(await call<Board[]>(app, "GET", `${wsApi()}/boards`))).not.toContain("pk_123456");

      const result = await fetchBoard({ url: target, headers: { Authorization: "{{secret:clickup}}" } });
      expect(result.statusCode).toBe(200);
      expect(seen).toEqual({ url: "/tarefas?token=pk_123456", auth: "pk_123456" });
      const body = result.json() as { status: number; headers: Record<string, string>; body: string };
      expect(body.status).toBe(200);
      expect(body.body).not.toContain("pk_123456");
      expect(JSON.parse(body.body)).toEqual({ ok: true, echo: "••••••" });
      expect(body.headers["set-cookie"]).toBeUndefined();

      expect((await app.inject({ method: "DELETE", url: `${wsApi()}/boards/Q-0001/secrets/clickup` })).json<Board>().secretNames).toBeUndefined();
      expect((await call<Board>(app, "PUT", `${wsApi()}/boards/Q-0001/network`, { enabled: false, domains: [] })).network).toBeUndefined();
      expect((await fetchBoard({ url: `http://127.0.0.1:${port}/` })).statusCode).toBe(403);
    } finally {
      await new Promise((resolve) => api.close(resolve));
    }
  });
});
