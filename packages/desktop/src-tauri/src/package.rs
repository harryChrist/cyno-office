//! O pacote leve (servidor + tela) baixado pelo próprio servidor em `%LOCALAPPDATA%\CynoOffice\app\<build>\`. Aqui só
//! se decide de onde subir: o pacote novo (`current.json`), o último que funcionou (`good.json`) ou o que veio no
//! instalador. Um pacote que não responde é marcado com `bad-<build>` e nunca mais é usado.

use std::fs;
use std::path::{Path, PathBuf};

fn build_in(file: &Path) -> Option<u64> {
    let text = fs::read_to_string(file).ok()?;
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()?
        .get("build")?
        .as_u64()
}

/// O número do que veio dentro do instalador (`resources/app-version.json`).
pub fn bundled_build(resources: &Path) -> u64 {
    build_in(&resources.join("app-version.json")).unwrap_or(0)
}

pub fn entry_of(app_dir: &Path, build: u64) -> PathBuf {
    app_dir.join(build.to_string()).join("server").join("entry.mjs")
}

fn usable(app_dir: &Path, build: u64, bundled: u64) -> bool {
    build > bundled
        && !app_dir.join(format!("bad-{build}")).exists()
        && entry_of(app_dir, build).is_file()
}

/// O pacote de onde subir; `None` = o do instalador (que também vence quando é mais novo que o baixado).
pub fn choose(app_dir: &Path, bundled: u64) -> Option<u64> {
    ["current.json", "good.json"]
        .iter()
        .filter_map(|name| build_in(&app_dir.join(name)))
        .find(|&build| usable(app_dir, build, bundled))
}

/// O pacote subiu e respondeu: é para ele que se volta se o próximo falhar.
pub fn mark_good(app_dir: &Path, build: u64) {
    let _ = fs::write(app_dir.join("good.json"), format!("{{\"build\":{build}}}\n"));
}

pub fn mark_bad(app_dir: &Path, build: u64) {
    let _ = fs::write(app_dir.join(format!("bad-{build}")), "");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn install(app_dir: &Path, build: u64) {
        let entry = entry_of(app_dir, build);
        fs::create_dir_all(entry.parent().unwrap()).unwrap();
        fs::write(entry, "").unwrap();
    }

    #[test]
    fn escolhe_o_novo_volta_ao_bom_e_prefere_o_instalador_mais_novo() {
        let dir = std::env::temp_dir().join(format!("cyno-pacote-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(choose(&dir, 10), None);
        install(&dir, 11);
        install(&dir, 12);
        mark_good(&dir, 11);
        fs::write(dir.join("current.json"), "{\"build\":12}").unwrap();
        assert_eq!(choose(&dir, 10), Some(12));
        mark_bad(&dir, 12);
        assert_eq!(choose(&dir, 10), Some(11));
        // Um instalador mais novo que tudo o que foi baixado.
        assert_eq!(choose(&dir, 20), None);
        fs::remove_dir_all(&dir).unwrap();
    }
}
