use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{Manager, AppHandle, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_shell::ShellExt;

use crate::state::AppState;

/// Abre o diálogo nativo do sistema para escolher uma pasta.
/// Devolve o caminho selecionado ou `None` se o usuário cancelar.
#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Escolher pasta")
        .pick_folder(move |folder| {
            let path = folder
                .and_then(|f| f.into_path().ok())
                .map(|p| p.to_string_lossy().into_owned());
            let _ = tx.send(path);
        });

    rx.await
        .map_err(|_| "Diálogo de pasta encerrado sem resposta".to_string())
}

/// Dispara uma notificação nativa do Windows (via `tauri-plugin-notification`).
/// Guarda `on_click_route` no estado para futura navegação ao ativar a notificação.
#[tauri::command]
pub fn desktop_notify(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: String,
    on_click_route: Option<String>,
) -> Result<bool, String> {
    if let Ok(mut guard) = state.last_notification_route.lock() {
        *guard = on_click_route;
    }

    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map(|()| true)
        .map_err(|e| format!("falha ao enviar notificação nativa: {e}"))
}

/// Informa a pasta de dados configurada pela casca.
#[tauri::command]
pub fn get_data_dir(state: State<'_, AppState>) -> String {
    state.data_dir.to_string_lossy().into_owned()
}

/// Devolve a versão pronta para instalação ao sair, ou `None` se não houver atualização baixada.
#[tauri::command]
pub fn is_update_ready(state: State<'_, AppState>) -> Option<String> {
    state
        .pending_update
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|p| p.version.clone()))
}

/// Quantas janelas de link já foram abertas (cada janela precisa de um nome próprio).
static LINK_WINDOWS: AtomicU32 = AtomicU32::new(0);

/// O endereço é do próprio app (um arquivo ou uma mídia do servidor local)?
fn is_own_address(url: &Url, web_port: u16) -> bool {
    url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
        && url.port_or_known_default() == Some(web_port)
}

/// "Abrir em outra aba": o que é do app abre numa janela do app (com a mesma sessão, sem pedir senha de novo);
/// um endereço de fora abre no navegador padrão do computador. Outros esquemas são recusados.
#[tauri::command]
pub async fn open_link(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
) -> Result<(), String> {
    let target = Url::parse(&url).map_err(|_| "endereço inválido".to_string())?;
    if is_own_address(&target, state.web_port) {
        let label = format!("link-{}", LINK_WINDOWS.fetch_add(1, Ordering::Relaxed));
        WebviewWindowBuilder::new(&app, label, WebviewUrl::External(target))
            .title("Cyno Office")
            .inner_size(1000.0, 760.0)
            .build()
            .map_err(|e| format!("falha ao abrir a janela: {e}"))?;
        return Ok(());
    }
    if !matches!(target.scheme(), "http" | "https" | "mailto") {
        return Err("só dá para abrir endereços da web ou de e-mail".to_string());
    }
    #[allow(deprecated)]
    app.shell()
        .open(target.as_str(), None)
        .map_err(|e| format!("falha ao abrir no navegador: {e}"))
}

/// Reinicia só o servidor (a janela fica) para aplicar o pacote baixado, e recarrega a tela.
#[tauri::command]
pub async fn restart_server(app: AppHandle) -> Result<(), String> {
    crate::server::stop_server(&app.state::<AppState>());
    // A porta precisa ser solta antes de o novo processo tentar usá-la.
    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
    let healthy = crate::server::boot(&app, crate::HEALTH_TIMEOUT).await;
    let url = app.state::<AppState>().web_url();
    crate::state::navigate_main_window(&app, &url);
    if healthy {
        Ok(())
    } else {
        Err("o servidor não voltou a responder".to_string())
    }
}
