#!/usr/bin/env node
/**
 * Monta o pacote leve do app de Windows (o que `build-resources.mjs` já preparou: servidor + tela), assina com a chave do
 * atualizador e escreve o `app.json` que o app instalado consulta (veja `platform/version/package-updater.ts`).
 *
 * Uso (depois do build-resources), com a chave no ambiente:
 *   TAURI_SIGNING_PRIVATE_KEY(_PATH) e TAURI_SIGNING_PRIVATE_KEY_PASSWORD
 *   node packages/desktop/scripts/pack-app.mjs
 * Saída: packages/desktop/dist-package/{cyno-app-<build>.zip, app.json}
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

/** A menor versão da janela (instalador) que roda este pacote. Suba quando o pacote precisar de algo novo dela. */
const MIN_SHELL = "1.0.1";

const DESKTOP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(DESKTOP_DIR, "..", "..");
const RESOURCES = path.join(DESKTOP_DIR, "src-tauri", "resources");
const OUT = path.join(DESKTOP_DIR, "dist-package");

function files(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return files(path.join(dir, entry.name), name);
    return entry.name === ".gitkeep" ? [] : [name];
  });
}

/** Um .zip simples (deflate, sem zip64): o bastante para o `unzipTo` do app. */
export function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const file = Buffer.from(name, "utf8");
    const body = deflateRawSync(data, { level: 9 });
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // versão necessária
    common.writeUInt16LE(0x0800, 2); // nomes em UTF-8
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt32LE(0x00210000, 6); // data fixa: o mesmo conteúdo gera o mesmo arquivo
    common.writeUInt32LE(crc32(data) >>> 0, 10);
    common.writeUInt32LE(body.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(file.length, 22);
    const local = Buffer.concat([Buffer.from("504b0304", "hex"), common, file, body]);
    const head = Buffer.alloc(46);
    head.write("PK\x01\x02", 0, "latin1");
    head.writeUInt16LE(20, 4);
    common.copy(head, 6);
    head.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([head, file]));
    parts.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

const git = (...args) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();

function main() {
  const app = JSON.parse(readFileSync(path.join(RESOURCES, "app-version.json"), "utf8"));
  // A versão do produto (veja build-resources.mjs); pacotes antigos, sem ela, usam a do instalador.
  const version = app.version ?? JSON.parse(readFileSync(path.join(DESKTOP_DIR, "src-tauri", "tauri.conf.json"), "utf8")).version;
  const names = ["app-version.json", ...files(path.join(RESOURCES, "server"), "server"), ...files(path.join(RESOURCES, "web"), "web")];
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const file = `cyno-app-${app.build}.zip`;
  const archive = path.join(OUT, file);
  writeFileSync(archive, zip(names.map((name) => ({ name, data: readFileSync(path.join(RESOURCES, name)) }))));

  const windows = process.platform === "win32";
  execFileSync(windows ? "npx.cmd" : "npx", ["tauri", "signer", "sign", windows ? `"${archive}"` : archive], { cwd: DESKTOP_DIR, stdio: ["ignore", "ignore", "inherit"], shell: windows });
  const signature = readFileSync(`${archive}.sig`, "utf8").trim();
  rmSync(`${archive}.sig`);

  const notes = git("log", "-30", "--no-merges", "--format=%H%x1f%cI%x1f%s")
    .split("\n")
    .map((line) => {
      const [hash, date, subject] = line.split("\x1f");
      return { hash, date, subject };
    });
  writeFileSync(path.join(OUT, "app.json"), `${JSON.stringify({ build: app.build, version, commit: app.commit, date: app.date, minShell: MIN_SHELL, file, signature, notes }, null, 2)}\n`);
  console.log(`[pack-app] ${file} (${(statSync(archive).size / 1048576).toFixed(1)} MB, ${names.length} arquivos), build ${app.build}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
