import path from "node:path";
import { cleanFolderName, MEDIA_MIME_TABLE, type MediaItem } from "@cyno/shared";
import type { MediaService } from "../media/media-service";

/** Uma entrega como a página Arquivos a mostra: o caminho com nomes de gente e o arquivo real da biblioteca. */
export type Delivery = { path: string; file: string; size: number; mtime: string };

export type DeliveryLibrary = Pick<MediaService, "list" | "fileOf">;

function fileNameOf(item: MediaItem): string {
  const name = item.fileName.replace(/[\\/]/g, "_");
  return path.extname(name) ? name : `${name}.${MEDIA_MIME_TABLE[item.mime]?.ext ?? "bin"}`;
}

/**
 * A biblioteca vista como pastas: `prefix` ("" ou "Cyno"), a pasta de cada item (`folderOf`) e o nome do arquivo, sem
 * repetir (o mais antigo fica com o nome limpo; os outros ganham " (2)"). O que foi descartado não aparece.
 */
export function libraryDeliveries(library: DeliveryLibrary, prefix: string, folderOf: (item: MediaItem) => string): Delivery[] {
  const taken = new Set<string>();
  const found: Delivery[] = [];
  for (const item of library.list().reverse()) {
    if (item.status === "descartado") continue;
    const folders = [prefix, ...folderOf(item).split("/")].map((part) => cleanFolderName(part)).filter((part): part is string => part !== null);
    const { name: stem, ext } = path.posix.parse(fileNameOf(item));
    let target = [...folders, `${stem}${ext}`].join("/");
    for (let n = 2; taken.has(target.toLowerCase()); n += 1) target = [...folders, `${stem} (${n})${ext}`].join("/");
    taken.add(target.toLowerCase());
    found.push({ path: target, file: library.fileOf(item), size: item.size, mtime: item.createdAt });
  }
  return found;
}
