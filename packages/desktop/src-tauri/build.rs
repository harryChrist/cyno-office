// A janela carrega o servidor local (http://localhost), que o Tauri trata como página de fora: um comando nosso só
// responde a ela se estiver declarado aqui (gera a permissão `allow-<comando>`) e liberado em `capabilities/`.
const COMMANDS: &[&str] = &[
    "pick_folder",
    "desktop_notify",
    "get_data_dir",
    "is_update_ready",
    "open_link",
    "restart_server",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("falha ao preparar o app");
}
