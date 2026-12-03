/**
 * Programas que o Cyno usa e confere ao abrir (o navegador dele, git, ffmpeg, uv). Para cada sistema o catálogo diz se
 * o app baixa uma cópia na própria pasta ou se mostra um comando para o dono rodar. O app nunca roda esses comandos.
 */
export const COMPONENTS_PATH = "/api/system/components";
/** `?fresh=1`: confere de novo o que está instalado, sem usar o que foi lido há pouco. */
export const componentsPath = (fresh = false) => (fresh ? `${COMPONENTS_PATH}?fresh=1` : COMPONENTS_PATH);
export const componentInstallPath = (id: string) => `${COMPONENTS_PATH}/${encodeURIComponent(id)}/install`;

export const BROWSER_COMPONENT_ID = "navegador";

/** required: sem ele uma parte central não funciona; recommended: bom já ter. */
export const COMPONENT_LEVELS = ["required", "recommended"] as const;
export type ComponentLevel = (typeof COMPONENT_LEVELS)[number];

/** De quem é o comando: Debian/Ubuntu, Fedora, Arch, Homebrew, ou serve a qualquer um. */
export const PACKAGE_MANAGERS = ["apt", "dnf", "pacman", "brew", "any"] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** missing: não achado; downloading/verifying/extracting: instalando; error: a última tentativa falhou. */
export const COMPONENT_STATES = ["ready", "missing", "downloading", "verifying", "extracting", "error"] as const;
export type ComponentState = (typeof COMPONENT_STATES)[number];

export type CynoComponent = {
  id: string;
  label: string;
  /** Para que serve, em uma frase. */
  purpose: string;
  level: ComponentLevel;
  state: ComponentState;
  /** `download`: o app baixa; `command`: o dono roda um comando. */
  method: "download" | "command";
  /** Pronto: a cópia do Cyno ou o que já estava no computador. */
  source?: "cyno" | "system";
  /** A versão achada (ou, na cópia do Cyno, a baixada). */
  version?: string;
  /** Aviso de apoio (ex.: a versão achada é antiga). */
  note?: string;
  /** `download`: tamanho do arquivo, quanto ocupa depois e de onde vem. */
  downloadBytes?: number;
  diskBytes?: number;
  from?: string;
  /** `command`, quando falta: o que rodar. */
  commands?: { manager: PackageManager; command: string }[];
  /** Só durante o download. */
  receivedBytes?: number;
  /** Só em `error`: o que deu errado, em português. */
  error?: string;
};

export type ComponentsResponse = { components: CynoComponent[] };
export type ComponentResponse = { component: CynoComponent };

export function isComponentBusy(state: ComponentState): boolean {
  return state === "downloading" || state === "verifying" || state === "extracting";
}
