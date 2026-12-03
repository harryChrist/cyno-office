import { COMPONENT_LEVELS, PACKAGE_MANAGERS } from "@cyno/shared";
import { z } from "zod";
import raw from "./catalog.json" with { type: "json" };

/**
 * O catálogo dos programas que o Cyno usa fica em `catalog.json`: um item por programa e, para cada sistema, se o app
 * **baixa** uma cópia própria (endereço e sha256 fixos) ou se **mostra um comando** para o dono rodar (o app nunca roda
 * comando). O arquivo vai dentro do app e só muda com uma atualização; nada nele é buscado na internet.
 *
 * As chaves de `platforms` são `<sistema>-<arquitetura>` ou só `<sistema>` (`win32`, `linux`, `darwin`).
 *
 * O navegador é o Chromium da revisão que o `playwright-core` instalado espera (um teste confere contra o `browsers.json`
 * dele). O Playwright não publica o sha256: o do catálogo é o do arquivo baixado daquele endereço. Os de git, ffmpeg e uv
 * são os que o GitHub publica em cada lançamento.
 */

const relativePath = z.string().min(1).max(200).refine((value) => !value.startsWith("/") && !value.includes("..") && !value.includes("\\"), "caminho relativo simples");

const downloadSchema = z.strictObject({
  url: z.url({ protocol: /^https$/ }),
  /** O arquivo baixado só vale se bater. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
  diskBytes: z.number().int().positive(),
  archive: z.enum(["zip", "tar.gz"]),
  /** Níveis de pasta do pacote que saem do caminho. */
  strip: z.number().int().min(0).max(3),
  /** Vai no nome da pasta (`<prefixo>-<revisão>`): revisões antigas saem depois de instalar a nova. */
  revision: z.string().regex(/^[0-9][0-9.]*$/),
  /** Prefixo da pasta; ausente = o id do componente. */
  folder: z.string().regex(/^[a-z][a-z0-9]*$/).optional(),
  /** Executável, relativo à pasta do componente. */
  executable: relativePath,
  /** Pastas que entram no fim do PATH do servidor (e do que ele abre) quando a cópia está instalada. */
  pathDirs: z.array(z.union([z.literal("."), relativePath])).max(4),
});

const commandsSchema = z.partialRecord(z.enum(PACKAGE_MANAGERS), z.string().min(1).max(200)).refine((value) => Object.keys(value).length > 0, "pelo menos um comando");

const platformSchema = z.union([
  z.strictObject({ download: downloadSchema }),
  z.strictObject({
    command: commandsSchema,
    /** `playwright`: pronto quando o Chromium da instalação do Playwright existe. Sem isto, vale o `check` do componente. */
    detect: z.literal("playwright").optional(),
    note: z.string().max(200).optional(),
  }),
]);

const componentSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9]*$/),
  label: z.string().min(1).max(60),
  purpose: z.string().min(1).max(200),
  level: z.enum(COMPONENT_LEVELS),
  /** A versão que o download traz. */
  version: z.string().min(1).max(40),
  /** Como achar o programa já instalado no computador (ausente = só vale a cópia do Cyno). */
  check: z.strictObject({ command: z.tuple([z.string().regex(/^[a-z0-9_-]+$/), z.string().max(20)]), minVersion: z.string().regex(/^\d+(\.\d+)*$/).optional() }).optional(),
  platforms: z.record(z.string().regex(/^(win32|linux|darwin)(-(x64|arm64))?$/), platformSchema),
});

export type ComponentDownload = z.output<typeof downloadSchema>;
export type ComponentCatalogEntry = z.output<typeof componentSchema>;

/** Um componente já resolvido para um sistema: ou `download`, ou `command`. */
export type ComponentDef = Omit<ComponentCatalogEntry, "platforms"> & (
  | { download: ComponentDownload; command?: undefined; detect?: undefined; note?: undefined }
  | { download?: undefined; command: z.output<typeof commandsSchema>; detect?: "playwright"; note?: string }
);

export const COMPONENT_CATALOG: readonly ComponentCatalogEntry[] = z.array(componentSchema).parse(raw.components);

/** O que o Cyno usa neste sistema (um componente sem entrada para o sistema não aparece). */
export function componentsFor(platform: NodeJS.Platform = process.platform, arch: string = process.arch, catalog: readonly ComponentCatalogEntry[] = COMPONENT_CATALOG): ComponentDef[] {
  return catalog.flatMap(({ platforms, ...entry }) => {
    const target = platforms[`${platform}-${arch}`] ?? platforms[platform];
    return target ? [{ ...entry, ...target } as ComponentDef] : [];
  });
}
