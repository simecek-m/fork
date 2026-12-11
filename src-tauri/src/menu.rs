//! System menu on macOS: Fork (About, Settings… ⌘,), File (Open…, Recent,
//! Close Repository), View (Reload), Window, Help. Labels are localized (cs/en).
//! On Windows the window has no menu – the UI handles shortcuts (Ctrl+O, F5, Ctrl+W, Ctrl+,).

use tauri::AppHandle;

use crate::config::Config;

#[cfg(target_os = "macos")]
mod imp {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
    use tauri::{AppHandle, Emitter, Manager};

    use crate::config::Config;

    struct Texts {
        about: &'static str,
        settings: &'static str,
        file: &'static str,
        open: &'static str,
        recent: &'static str,
        no_recent: &'static str,
        close: &'static str,
        view: &'static str,
        reload: &'static str,
        window: &'static str,
        help: &'static str,
        help_item: &'static str,
        edit: &'static str,
    }

    fn texts(lang: &str) -> Texts {
        if lang == "en" {
            Texts { about: "About Fork", settings: "Settings…", file: "File", open: "Open…", recent: "Recent", no_recent: "No recent repositories", close: "Close Repository", view: "View", reload: "Reload", window: "Window", help: "Help", help_item: "Fork Help", edit: "Edit" }
        } else {
            Texts { about: "O aplikaci Fork", settings: "Nastavení…", file: "Soubor", open: "Otevřít…", recent: "Nedávné", no_recent: "Žádná nedávná repa", close: "Zavřít repozitář", view: "Zobrazit", reload: "Obnovit", window: "Okno", help: "Nápověda", help_item: "Nápověda k aplikaci Fork", edit: "Úpravy" }
        }
    }

    fn build(app: &AppHandle, cfg: &Config) -> tauri::Result<Menu<tauri::Wry>> {
        let t = texts(&cfg.language);
        let about = MenuItem::with_id(app, "about", t.about, true, None::<&str>)?;
        let settings = MenuItem::with_id(app, "settings", t.settings, true, Some("Cmd+,"))?;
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
                &MenuItem::with_id(app, "open", t.open, true, Some("Cmd+O"))?,
                &recent,
                &PredefinedMenuItem::separator(app)?,
                &MenuItem::with_id(app, "close", t.close, true, Some("Cmd+W"))?,
            ],
        )?;
        // Edit menu so that ⌘C / ⌘A work in text and in the commit detail.
        let edit = Submenu::with_items(
            app,
            t.edit,
            true,
            &[&PredefinedMenuItem::copy(app, None)?, &PredefinedMenuItem::select_all(app, None)?],
        )?;
        let view = Submenu::with_items(
            app,
            t.view,
            true,
            &[
                &MenuItem::with_id(app, "reload", t.reload, true, Some("Cmd+R"))?,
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
