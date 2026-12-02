import { createReadStream } from "node:fs";
import { MEDIA_USER_CREATOR } from "@cyno/shared";
import { z } from "zod";
import type { CynoAttachments } from "../../platform/cyno/attachments";
import { cleanMime } from "../../workspace/media/media-service";
import type { WorkspaceRuntime } from "../../workspace/runtime";
import { defineTool, type McpTool, type McpToolResult } from "../protocol";
import { findByRef } from "../structure-tools";

export type AttachmentToolsDeps = {
  attachments: CynoAttachments;
  workspaces: { list: () => { id: string; name: string }[]; find: (id: string) => WorkspaceRuntime | undefined };
};

/** `attachment_to_workspace`: o arquivo que o dono mandou ao Cyno vai para a biblioteca de mídia de um workspace. */
export function attachmentTools(deps: AttachmentToolsDeps): McpTool[] {
  return [
    defineTool({
      name: "attachment_to_workspace",
      description:
        "Copies a file the owner attached in this chat into the media library of ONE workspace, so its Maestro and agents can use it. Returns the media id (M-0001): cite it in the briefing of send_request (or in the task) so they know which file to use.",
      input: z.object({
        attachment_id: z.string().trim().min(1).max(40).describe("The attachment id shown in the owner's message"),
        workspace: z.string().trim().min(1).max(120).describe("Workspace id or name"),
        title: z.string().trim().min(1).max(120).optional().describe("Title in the library, in Brazilian Portuguese (defaults to the file name)"),
      }),
      call: async ({ attachment_id, workspace, title }): Promise<McpToolResult> => {
        const found = findByRef(deps.workspaces.list(), workspace);
        const runtime = found ? deps.workspaces.find(found.id) : undefined;
        if (!found || !runtime) return { text: `No workspace "${workspace}". Use list_workspaces.`, isError: true };
        const file = await deps.attachments.find(attachment_id);
        if (!file) return { text: `No attachment "${attachment_id}". Use the id shown in the owner's message.`, isError: true };
        try {
          const item = await runtime.media.addStream(createReadStream(file.file), cleanMime(file.meta.mime), { title: title ?? file.meta.name, createdBy: MEDIA_USER_CREATOR, origin: "upload", fileName: file.meta.name });
          return { text: `"${file.meta.name}" is now media ${item.id} in the library of ${found.name}.` };
        } catch (error) {
          return { text: error instanceof Error ? error.message : String(error), isError: true };
        }
      },
    }),
  ];
}
