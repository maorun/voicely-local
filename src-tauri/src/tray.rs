//! macOS menu-bar item that mirrors the dictation state.
//!
//! The state carries no dictated text: only one of three fixed names crosses the
//! command boundary, so the tray cannot leak transcript data.
use serde::Serialize;
use tauri::{
    image::Image,
    menu::{MenuBuilder, MenuItem, MenuItemBuilder},
    tray::{TrayIcon, TrayIconBuilder},
    AppHandle, Emitter, Manager, WindowEvent, Wry,
};

const TRAY_ID: &str = "voicely-tray";
const MENU_START: &str = "tray-start";
const MENU_STOP: &str = "tray-stop";
const MENU_PASTE_LAST: &str = "tray-paste-last";
const MENU_OPEN: &str = "tray-open";
const MENU_QUIT: &str = "tray-quit";
/// Event that tells the main window to start or stop a dictation. Payload: "start", "stop" or "paste-last".
pub const TRAY_ACTION_EVENT: &str = "tray-action";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayState { Idle, Recording, Rewriting }

impl TrayState {
    pub fn parse(value: &str) -> Option<Self> {
        match value { "idle" => Some(Self::Idle), "recording" => Some(Self::Recording), "rewriting" => Some(Self::Rewriting), _ => None }
    }
    fn icon_bytes(self) -> &'static [u8] {
        match self {
            Self::Idle => include_bytes!("../icons/tray/idle.png"),
            Self::Recording => include_bytes!("../icons/tray/recording.png"),
            Self::Rewriting => include_bytes!("../icons/tray/rewriting.png"),
        }
    }
    /// Monochrome icons follow the menu-bar appearance; the red recording disc keeps its color.
    fn is_template(self) -> bool { self != Self::Recording }
    fn tooltip(self) -> &'static str {
        match self { Self::Idle => "Voicely Local — bereit", Self::Recording => "Voicely Local — Aufnahme läuft", Self::Rewriting => "Voicely Local — Text wird verarbeitet" }
    }
    /// (start enabled, stop enabled). A running transcription allows neither, so no second request can start.
    pub fn menu_enabled(self) -> (bool, bool) {
        match self { Self::Idle => (true, false), Self::Recording => (false, true), Self::Rewriting => (false, false) }
    }
}

#[derive(Serialize, Clone)]
struct TrayAction { action: &'static str }

pub struct TrayHandles { tray: TrayIcon<Wry>, start: MenuItem<Wry>, stop: MenuItem<Wry>, paste_last: MenuItem<Wry> }

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let start = MenuItemBuilder::with_id(MENU_START, "Diktat starten").build(app)?;
    let stop = MenuItemBuilder::with_id(MENU_STOP, "Diktat stoppen").enabled(false).build(app)?;
    // The window enables this entry when the history holds a dictation and Accessibility is granted.
    let paste_last = MenuItemBuilder::with_id(MENU_PASTE_LAST, "Letztes Diktat einfügen").enabled(false).build(app)?;
    let open = MenuItemBuilder::with_id(MENU_OPEN, "Hauptfenster öffnen").build(app)?;
    // The main window hides on close, so the menu bar must offer a way to quit.
    let quit = MenuItemBuilder::with_id(MENU_QUIT, "Voicely Local beenden").build(app)?;
    let menu = MenuBuilder::new(app).item(&start).item(&stop).item(&paste_last).separator().item(&open).separator().item(&quit).build()?;
    let state = TrayState::Idle;
    let tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(state.icon_bytes())?)
        .icon_as_template(state.is_template())
        .tooltip(state.tooltip())
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_START => { let _ = app.emit(TRAY_ACTION_EVENT, TrayAction { action: "start" }); }
            MENU_STOP => { let _ = app.emit(TRAY_ACTION_EVENT, TrayAction { action: "stop" }); }
            MENU_PASTE_LAST => { let _ = app.emit(TRAY_ACTION_EVENT, TrayAction { action: "paste-last" }); }
            MENU_OPEN => show_main_window(app),
            MENU_QUIT => app.exit(0),
            _ => {}
        })
        .build(app)?;
    app.manage(TrayHandles { tray, start, stop, paste_last });
    keep_main_window_alive(app);
    Ok(())
}

/// Closing the main window would destroy its WebView, and with it the shortcut, recording and
/// tray-action handlers. Hide the window instead, so the menu entry "Hauptfenster öffnen" can restore it.
fn keep_main_window_alive(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let hidden = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = hidden.hide();
            }
        });
    }
}

/// Enables the entry "Letztes Diktat einfügen". Only a flag crosses the command boundary, no text.
pub fn set_paste_last_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let handles = app.try_state::<TrayHandles>().ok_or("Menüleisten-Symbol wurde nicht initialisiert.")?;
    handles.paste_last.set_enabled(enabled).map_err(|e| e.to_string())
}

pub fn apply_state(app: &AppHandle, state: TrayState) -> Result<(), String> {
    let handles = app.try_state::<TrayHandles>().ok_or("Menüleisten-Symbol wurde nicht initialisiert.")?;
    let image = Image::from_bytes(state.icon_bytes()).map_err(|e| e.to_string())?;
    handles.tray.set_icon(Some(image)).map_err(|e| e.to_string())?;
    // Changing the icon resets the template flag on macOS, so set it after every icon change.
    handles.tray.set_icon_as_template(state.is_template()).map_err(|e| e.to_string())?;
    handles.tray.set_tooltip(Some(state.tooltip())).map_err(|e| e.to_string())?;
    let (start, stop) = state.menu_enabled();
    handles.start.set_enabled(start).map_err(|e| e.to_string())?;
    handles.stop.set_enabled(stop).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_only_the_three_known_states() {
        assert_eq!(TrayState::parse("idle"), Some(TrayState::Idle));
        assert_eq!(TrayState::parse("recording"), Some(TrayState::Recording));
        assert_eq!(TrayState::parse("rewriting"), Some(TrayState::Rewriting));
        assert_eq!(TrayState::parse("Recording"), None);
        assert_eq!(TrayState::parse(""), None);
    }

    #[test]
    fn menu_entries_match_the_state() {
        assert_eq!(TrayState::Idle.menu_enabled(), (true, false));
        assert_eq!(TrayState::Recording.menu_enabled(), (false, true));
        assert_eq!(TrayState::Rewriting.menu_enabled(), (false, false));
    }

    #[test]
    fn each_state_has_its_own_valid_png_icon() {
        let icons = [TrayState::Idle, TrayState::Recording, TrayState::Rewriting].map(|s| s.icon_bytes());
        for bytes in icons {
            assert_eq!(&bytes[..8], b"\x89PNG\r\n\x1a\n");
            // IHDR holds width and height as big-endian u32 at byte 16 and 20. Menu-bar icons are 44x44 (22 pt @2x).
            assert_eq!(u32::from_be_bytes(bytes[16..20].try_into().unwrap()), 44);
            assert_eq!(u32::from_be_bytes(bytes[20..24].try_into().unwrap()), 44);
        }
        assert_ne!(icons[0], icons[1]);
        assert_ne!(icons[1], icons[2]);
        assert_ne!(icons[0], icons[2]);
    }

    #[test]
    fn only_the_recording_icon_keeps_its_color() {
        assert!(TrayState::Idle.is_template());
        assert!(TrayState::Rewriting.is_template());
        assert!(!TrayState::Recording.is_template());
    }
}
