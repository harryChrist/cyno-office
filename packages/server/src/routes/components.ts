import { COMPONENTS_PATH, type ComponentResponse, type ComponentsResponse } from "@cyno/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ComponentsService } from "../platform/components/service";
import { HttpError } from "../platform/http/errors";

/** O dono confirma na tela antes: nada é baixado sem `confirm: true`. */
const installBodySchema = z.strictObject({ confirm: z.literal(true) });
const listQuerySchema = z.object({ fresh: z.enum(["0", "1"]).optional() });

export function registerComponentRoutes(app: FastifyInstance, components: ComponentsService): void {
  app.get(COMPONENTS_PATH, async (request): Promise<ComponentsResponse> => ({ components: await components.list(listQuerySchema.parse(request.query).fresh === "1") }));

  app.post(`${COMPONENTS_PATH}/:id/install`, async (request, reply): Promise<ComponentResponse> => {
    installBodySchema.parse(request.body);
    const component = await components.install((request.params as { id: string }).id);
    if (!component) throw new HttpError(404, "O app não baixa esse componente neste sistema");
    reply.code(202);
    return { component };
  });
}
