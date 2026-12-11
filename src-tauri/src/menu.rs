//! System menu on macOS: Fork (About, Settings… ⌘,), File (Open…, Recent,
//! Close Repository), Edit (Copy Commit ID), View (Command Palette…, Reload), Window, Help.
//! Labels are localized (cs/en). Items that are also palette commands take their
//! label and accelerator from the shared command table `src/commands.json`.
//! On Windows the window has no menu – the UI handles shortcuts (Ctrl+O, F5, Ctrl+W, Ctrl+,).

use tauri::AppHandle;

use crate::config::Config;

#[cfg(target_os = "macos")]
mod imp {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
    use tauri::{AppHandle, Emitter, Manager};

    use crate::config::Config;

    /// One entry of the shared command table.
    #[derive(serde::Deserialize)]
    struct Command {
        id: String,
        title: Localized,
        menu: Option<Localized>,
        accel: Option<String>,
    }
    #[derive(serde::Deserialize)]
    struct Localized {
        cs: String,
        en: String,
    }
    #[derive(serde::Deserialize)]
    struct Table {
        commands: Vec<Command>,
    }

    fn table() -> &'static Table {
        static TABLE: std::sync::OnceLock<Table> = std::sync::OnceLock::new();
        TABLE.get_or_init(|| serde_json::from_str(include_str!("../../src/commands.json")).expect("valid commands.json"))
    }

    /// Menu item for a command from the table: menu label (or title) and accelerator.
    fn item(app: &AppHandle, id: &str, lang: &str) -> tauri::Result<MenuItem<tauri::Wry>> {
        let c = table().commands.iter().find(|c| c.id == id).expect("command in commands.json");
        let l = c.menu.as_ref().unwrap_or(&c.title);
        let label = if lang == "en" { &l.en } else { &l.cs };
        MenuItem::with_id(app, id, label, true, c.accel.as_deref())
    }

    struct Texts {
        file: &'static str,
        recent: &'static str,
        no_recent: &'static str,
        view: &'static str,
        window: &'static str,
        help: &'static str,
        help_item: &'static str,
        edit: &'static str,
    }

    fn texts(lang: &str) -> Texts {
        if lang == "en" {
            Texts { file: "File", recent: "Recent", no_recent: "No recent repositories", view: "View", window: "Window", help: "Help", help_item: "Fork Help", edit: "Edit" }
        } else {
            Texts { file: "Soubor", recent: "Nedávné", no_recent: "Žádná nedávná repa", view: "Zobrazit", window: "Okno", help: "Nápověda", help_item: "Nápověda k aplikaci Fork", edit: "Úpravy" }
        }
    }

    fn build(app: &AppHandle, cfg: &Config) -> tauri::Result<Menu<tauri::Wry>> {
        let t = texts(&cfg.language);
        let lang = cfg.language.as_str();
        let about = item(app, "about", lang)?;
        let settings = item(app, "settings", lang)?;
        let app_menu = Submenu::with_items(
            app,
            "Fork",
            true,
            &[
                &about,
                &PredefinedMenuItem::separator(app)?,
                &settings,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::services(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::quit(app, None)?,
            ],
        )?;

        let recent = Submenu::new(app, t.recent, true)?;
        if cfg.recent.is_empty() {
            recent.append(&MenuItem::with_id(app, "recent-none", t.no_recent, false, None::<&str>)?)?;
        }
        for (i, r) in cfg.recent.iter().enumerate() {
            recent.append(&MenuItem::with_id(app, format!("recent:{i}"), &r.name, true, None::<&str>)?)?;
        }
        let file = Submenu::with_items(
            app,
            t.file,
            true,
            &[
                &item(app, "open", lang)?,
                &recent,
                &PredefinedMenuItem::separator(app)?,
                &item(app, "close", lang)?,
            ],
        )?;
        // Edit menu so that ⌘C / ⌘A work in text and in the commit detail.
        let edit = Submenu::with_items(
            app,
            t.edit,
            true,
            &[
                &PredefinedMenuItem::copy(app, None)?,
                &PredefinedMenuItem::select_all(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &item(app, "copyId", lang)?,
            ],
        )?;
        let view = Submenu::with_items(
            app,
            t.view,
            true,
            &[
                &item(app, "palette", lang)?,
                &PredefinedMenuItem::separator(app)?,
                &item(app, "reload", lang)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::fullscreen(app, None)?,
            ],
        )?;
        let window = Submenu::with_items(
            app,
            t.window,
            true,
            &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
        )?;
        let help = Submenu::with_items(app, t.help, true, &[&MenuItem::with_id(app, "help", t.help_item, true, None::<&str>)?])?;
        let _ = AboutMetadata::default();
        Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window, &help])
    }

    pub fn install(app: &AppHandle, cfg: &Config) -> tauri::Result<()> {
        let menu = build(app, cfg)?;
        app.set_menu(menu)?;
        app.on_menu_event(|app, event| {
            let id = event.id().0.as_str();
            match id {
                "settings" => {
                    let _ = crate::show_settings(app, None);
                }
                "about" => {
                    let _ = crate::show_settings(app, Some("about"));
                }
                _ => {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.set_focus();
                    }
                    let _ = app.emit_to("main", "menu", id.to_string());
                }
            }
        });
        Ok(())
    }

    pub fn refresh(app: &AppHandle, cfg: &Config) {
        if let Ok(menu) = build(app, cfg) {
            let _ = app.set_menu(menu);
        }
    }
}

#[cfg(target_os = "macos")]
pub fn install(app: &AppHandle, cfg: &Config) -> tauri::Result<()> {
    imp::install(app, cfg)
}

#[cfg(target_os = "macos")]
pub fn refresh(app: &AppHandle, cfg: &Config) {
    imp::refresh(app, cfg)
}

#[cfg(not(target_os = "macos"))]
pub fn install(_app: &AppHandle, _cfg: &Config) -> tauri::Result<()> {
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn refresh(_app: &AppHandle, _cfg: &Config) {}
