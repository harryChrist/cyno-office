import type { AppRuntimeId } from "@cyno/shared";
import catalog from "../../platform/components/catalog.json" with { type: "json" };

/**
 * Runtimes compartilhados que a plataforma baixa sozinha para `data/platform/runtimes/<id>/`
 * (sem sudo, nada no sistema). Cada binário tem o sha256 fixado; o arquivo baixado só vale se bater.
 */
export type RuntimeTarget = { url: string; sha256: string; sizeMB: number };
export type RuntimeDef = {
  id: AppRuntimeId;
  label: string;
  version: string;
  /** Chave "<os>-<arch>" -> arquivo. */
  targets: Record<string, RuntimeTarget>;
  /** Binário principal, relativo à pasta do runtime. */
  bin: string;
  /** Formato do arquivo baixado. */
  archive: "tar.gz" | "tar.xz" | "zip";
  /** Pastas de nível único que o pacote traz e que saem do caminho (`tar --strip-components`; no zip, igual). */
  strip: number;
  /** Onde os arquivos extraídos ficam, dentro da pasta do runtime. */
  into: string;
  /** Só estes caminhos do pacote (padrões do tar); vazio = tudo. */
  only?: string[];
};

/**
 * Os endereços, versões e sha256 ficam em `platform/components/catalog.json` (`appRuntimes`), junto com os programas
 * do próprio Cyno: uma fonte só.
 * - ffmpeg: build estático GPL (BtbN/FFmpeg-Builds, com libx264, libass e drawtext) de um lançamento mensal (o projeto
 *   guarda a tag; o `latest` muda todo dia). Só o ffmpeg e o ffprobe saem do pacote.
 * - chrome: Chrome Headless Shell (Chrome for Testing) na versão que o HyperFrames fixa; os dois apps de vídeo usam o
 *   mesmo. O pacote é .zip e a máquina pode não ter `unzip`: o instalador descompacta sozinho.
 */
export const RUNTIMES = catalog.appRuntimes as unknown as Record<AppRuntimeId, RuntimeDef>;

/** "<os>-<arch>" da máquina, no formato da tabela acima. */
export function platformKey(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  return `${platform}-${arch}`;
}
