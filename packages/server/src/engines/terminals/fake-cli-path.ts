import { fileURLToPath } from "node:url";

/** CLI falsa (node + script): os testes nunca chamam o `claude` de verdade. */
export const FAKE_CLI = fileURLToPath(new URL("./fake-cli.mjs", import.meta.url));
