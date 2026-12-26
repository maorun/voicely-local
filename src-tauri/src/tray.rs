//! macOS menu-bar item that mirrors the dictation state.
//!
//! The state carries no dictated text: only one of three fixed names crosses the
//! command boundary, so the tray cannot leak transcript data.
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tauri::{
    image::Image,
    menu::{
        CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItem, MenuItemBuilder, Submenu,
        SubmenuBuilder,
    },
    tray::{TrayIcon, TrayIconBuilder},
    AppHandle, Emitter, Manager, WindowEvent, Wry,
};

const TRAY_ID: &str = "voicely-tray";
const MENU_START: &str = "tray-start";
const MENU_STOP: &str = "tray-stop";
const MENU_PASTE_LAST: &str = "tray-paste-last";
const MENU_MICROPHONE_SUBMENU: &str = "tray-microphone-submenu";
const MENU_MICROPHONE_PREFIX: &str = "tray-mic:";
const DEFAULT_MICROPHONE_ID: &str = "default";
const DEFAULT_MICROPHONE_LABEL: &str = "Systemstandard";
const MENU_LANGUAGE_SUBMENU: &str = "tray-language-submenu";
const MENU_LANGUAGE_PREFIX: &str = "tray-lang:";
const MENU_AUTO_PASTE: &str = "tray-auto-paste";
const AUTO_PASTE_LABEL: &str = "Automatisch einfügen";
const TRAY_LANGUAGE_OPTIONS: [(&str, &str); 3] = [
    ("auto", "Automatisch"),
    ("de", "Deutsch"),
    ("en", "Englisch"),
];
const MENU_OPEN: &str = "tray-open";
const MENU_QUIT: &str = "tray-quit";
/// Event that tells the main window to start or stop a dictation. Payload: "start", "stop" or "paste-last".
pub const TRAY_ACTION_EVENT: &str = "tray-action";
/// Event that tells the main window to switch the active microphone. Payload: `{ microphoneId }`.
pub const TRAY_SELECT_MICROPHONE_EVENT: &str = "tray-select-microphone";
/// Event that tells the main window to switch the dictation language. Payload: `{ language }`.
pub const TRAY_SELECT_LANGUAGE_EVENT: &str = "tray-select-language";
/// Event that tells the main window to toggle automatic pasting. Payload: `{ enabled }`.
pub const TRAY_TOGGLE_AUTO_PASTE_EVENT: &str = "tray-toggle-auto-paste";

#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct TrayMicrophoneOption {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrayMicrophoneEntry {
    pub menu_id: String,
    pub device_id: String,
    pub label: String,
    pub checked: bool,
    pub enabled: bool,
}

fn sanitize_microphone_label(label: &str) -> String {
    label
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn parse_microphone_menu_id(menu_id: &str) -> Option<&str> {
    menu_id
        .strip_prefix(MENU_MICROPHONE_PREFIX)
        .filter(|id| !id.is_empty())
}

/// Builds the tray "Mikrofon" submenu entries with "Systemstandard" first, deduplicated and
/// sanitized device labels, a check mark on the active device (falling back to "default"),
/// and switching disabled when `enabled` is false.
pub fn build_microphone_entries(
    devices: &[TrayMicrophoneOption],
    selected_id: &str,
    enabled: bool,
) -> Vec<TrayMicrophoneEntry> {
    let mut seen_ids = HashSet::new();
    seen_ids.insert(DEFAULT_MICROPHONE_ID.to_string());
    let mut label_counts: HashMap<String, usize> = HashMap::new();
    let mut custom_devices: Vec<(String, String)> = Vec::new();
    for device in devices {
        let id = device.id.trim();
        if id.is_empty() || !seen_ids.insert(id.to_string()) {
            continue;
        }
        let base_label = sanitize_microphone_label(&device.label);
        let base_label = if base_label.is_empty() {
            format!("Mikrofon {}", custom_devices.len() + 1)
        } else {
            base_label
        };
        let count = label_counts.entry(base_label.clone()).or_insert(0);
        *count += 1;
        let label = if *count == 1 {
            base_label
        } else {
            format!("{base_label} ({count})")
        };
        custom_devices.push((id.to_string(), label));
    }
    let selected = selected_id.trim();
    let active_custom = custom_devices.iter().any(|(id, _)| id == selected);
    let mut entries = Vec::with_capacity(custom_devices.len() + 1);
    entries.push(TrayMicrophoneEntry {
        menu_id: format!("{MENU_MICROPHONE_PREFIX}{DEFAULT_MICROPHONE_ID}"),
        device_id: DEFAULT_MICROPHONE_ID.to_string(),
        label: DEFAULT_MICROPHONE_LABEL.to_string(),
        checked: !active_custom,
        enabled,
    });
    for (device_id, label) in custom_devices {
        let checked = active_custom && device_id == selected;
        entries.push(TrayMicrophoneEntry {
            menu_id: format!("{MENU_MICROPHONE_PREFIX}{device_id}"),
            device_id,
            label,
            checked,
            enabled,
        });
    }
    entries
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrayLanguageEntry {
    pub menu_id: String,
    pub code: String,
    pub label: String,
    pub checked: bool,
    pub enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrayQuickSettingsState {
    pub languages: Vec<TrayLanguageEntry>,
    pub auto_paste_checked: bool,
    pub auto_paste_enabled: bool,
}

pub fn parse_language_menu_id(menu_id: &str) -> Option<&'static str> {
    let code = menu_id.strip_prefix(MENU_LANGUAGE_PREFIX)?;
    TRAY_LANGUAGE_OPTIONS
        .iter()
        .find(|(option_code, _)| *option_code == code)
        .map(|(option_code, _)| *option_code)
}

pub fn normalize_tray_language(language: &str) -> &'static str {
    match language.trim() {
        "de" => "de",
        "en" => "en",
        _ => "auto",
    }
}

/// Builds the tray "Sprache" submenu entries (Auto, German, English) and the
/// "Automatisch einfügen" check state. Unknown language values fall back to `"auto"`.
pub fn build_quick_settings_state(
    language: &str,
    auto_paste_enabled: bool,
    language_enabled: bool,
    auto_paste_toggle_enabled: bool,
) -> TrayQuickSettingsState {
    let active_language = normalize_tray_language(language);
    let languages = TRAY_LANGUAGE_OPTIONS
        .iter()
        .map(|(code, label)| TrayLanguageEntry {
            menu_id: format!("{MENU_LANGUAGE_PREFIX}{code}"),
            code: (*code).to_string(),
            label: (*label).to_string(),
            checked: *code == active_language,
            enabled: language_enabled,
        })
        .collect();
    TrayQuickSettingsState {
        languages,
        auto_paste_checked: auto_paste_enabled,
        auto_paste_enabled: auto_paste_toggle_enabled,
    }
}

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

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TraySelectMicrophone {
    microphone_id: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TraySelectLanguage {
    language: &'static str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TrayToggleAutoPaste {
    enabled: bool,
}

pub struct TrayHandles {
    tray: TrayIcon<Wry>,
    start: MenuItem<Wry>,
    stop: MenuItem<Wry>,
    paste_last: MenuItem<Wry>,
    microphones: Submenu<Wry>,
    languages: Vec<(String, CheckMenuItem<Wry>)>,
    auto_paste: CheckMenuItem<Wry>,
}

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
    let default_mic = CheckMenuItemBuilder::with_id(
        format!("{MENU_MICROPHONE_PREFIX}{DEFAULT_MICROPHONE_ID}"),
        DEFAULT_MICROPHONE_LABEL,
    )
    .checked(true)
    .build(app)?;
    let microphones = SubmenuBuilder::with_id(app, MENU_MICROPHONE_SUBMENU, "Mikrofon")
        .item(&default_mic)
        .build()?;
    let initial_quick = build_quick_settings_state("de", false, true, false);
    let mut language_submenu = SubmenuBuilder::with_id(app, MENU_LANGUAGE_SUBMENU, "Sprache");
    let mut languages = Vec::with_capacity(initial_quick.languages.len());
    for entry in &initial_quick.languages {
        let item = CheckMenuItemBuilder::with_id(&entry.menu_id, &entry.label)
            .checked(entry.checked)
            .enabled(entry.enabled)
            .build(app)?;
        language_submenu = language_submenu.item(&item);
        languages.push((entry.code.clone(), item));
    }
    let language_menu = language_submenu.build()?;
    let auto_paste = CheckMenuItemBuilder::with_id(MENU_AUTO_PASTE, AUTO_PASTE_LABEL)
        .checked(initial_quick.auto_paste_checked)
        .enabled(initial_quick.auto_paste_enabled)
        .build(app)?;
    let open = MenuItemBuilder::with_id(MENU_OPEN, "Hauptfenster öffnen").build(app)?;
    // The main window hides on close, so the menu bar must offer a way to quit.
    let quit = MenuItemBuilder::with_id(MENU_QUIT, "Voicely Local beenden").build(app)?;
    let menu = MenuBuilder::new(app)
        .item(&start)
        .item(&stop)
        .item(&paste_last)
        .separator()
        .item(&microphones)
        .item(&language_menu)
        .item(&auto_paste)
        .separator()
        .item(&open)
        .separator()
        .item(&quit)
        .build()?;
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
            MENU_AUTO_PASTE => {
                if let Some(handles) = app.try_state::<TrayHandles>() {
                    if let Ok(enabled) = handles.auto_paste.is_checked() {
                        let _ = app.emit(
                            TRAY_TOGGLE_AUTO_PASTE_EVENT,
                            TrayToggleAutoPaste { enabled },
                        );
                    }
                }
            }
            MENU_OPEN => show_main_window(app),
            MENU_QUIT => app.exit(0),
            id => {
                if let Some(microphone_id) = parse_microphone_menu_id(id) {
                    let _ = app.emit(
                        TRAY_SELECT_MICROPHONE_EVENT,
                        TraySelectMicrophone {
                            microphone_id: microphone_id.to_string(),
                        },
                    );
                } else if let Some(language) = parse_language_menu_id(id) {
                    if let Some(handles) = app.try_state::<TrayHandles>() {
                        for (code, item) in &handles.languages {
                            let _ = item.set_checked(code.as_str() == language);
                        }
                    }
                    let _ = app.emit(TRAY_SELECT_LANGUAGE_EVENT, TraySelectLanguage { language });
                }
            }
        })
        .build(app)?;
    app.manage(TrayHandles {
        tray,
        start,
        stop,
        paste_last,
        microphones,
        languages,
        auto_paste,
    });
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

/// Rebuilds the "Mikrofon" submenu with local device labels and active/enabled flags.
pub fn update_microphones(
    app: &AppHandle,
    devices: &[TrayMicrophoneOption],
    selected_id: &str,
    enabled: bool,
) -> Result<(), String> {
    let handles = app.try_state::<TrayHandles>().ok_or("Menüleisten-Symbol wurde nicht initialisiert.")?;
    while handles
        .microphones
        .remove_at(0)
        .map_err(|e| e.to_string())?
        .is_some()
    {}
    for entry in build_microphone_entries(devices, selected_id, enabled) {
        let item = CheckMenuItemBuilder::with_id(&entry.menu_id, &entry.label)
            .checked(entry.checked)
            .enabled(entry.enabled)
            .build(app)
            .map_err(|e| e.to_string())?;
        handles
            .microphones
            .append(&item)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Updates the "Sprache" submenu check marks and the "Automatisch einfügen" toggle in the menu bar.
pub fn update_quick_settings(
    app: &AppHandle,
    language: &str,
    auto_paste_enabled: bool,
    language_enabled: bool,
    auto_paste_toggle_enabled: bool,
) -> Result<(), String> {
    let handles = app
        .try_state::<TrayHandles>()
        .ok_or("Menüleisten-Symbol wurde nicht initialisiert.")?;
    let state = build_quick_settings_state(
        language,
        auto_paste_enabled,
        language_enabled,
        auto_paste_toggle_enabled,
    );
    for (entry, (_, item)) in state.languages.iter().zip(handles.languages.iter()) {
        item.set_checked(entry.checked).map_err(|e| e.to_string())?;
        item.set_enabled(entry.enabled).map_err(|e| e.to_string())?;
    }
    handles
        .auto_paste
        .set_checked(state.auto_paste_checked)
        .map_err(|e| e.to_string())?;
    handles
        .auto_paste
        .set_enabled(state.auto_paste_enabled)
        .map_err(|e| e.to_string())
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

    #[test]
    fn microphone_entries_put_default_first_and_mark_active_device() {
        let devices = vec![
            TrayMicrophoneOption {
                id: "default".into(),
                label: "Ignored Default".into(),
            },
            TrayMicrophoneOption {
                id: "builtin".into(),
                label: "  MacBook Pro\tMikrofon\n".into(),
            },
            TrayMicrophoneOption {
                id: "headset".into(),
                label: "USB Headset".into(),
            },
            TrayMicrophoneOption {
                id: "headset".into(),
                label: "Duplicate ID".into(),
            },
        ];
        let entries = build_microphone_entries(&devices, "headset", true);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].device_id, "default");
        assert_eq!(entries[0].label, "Systemstandard");
        assert!(!entries[0].checked);
        assert!(entries[0].enabled);

        assert_eq!(entries[1].device_id, "builtin");
        assert_eq!(entries[1].label, "MacBook Pro Mikrofon");
        assert!(!entries[1].checked);
        assert!(entries[1].enabled);

        assert_eq!(entries[2].device_id, "headset");
        assert_eq!(entries[2].label, "USB Headset");
        assert!(entries[2].checked);
        assert!(entries[2].enabled);
    }

    #[test]
    fn microphone_entries_fall_back_to_default_and_disambiguate_labels() {
        let devices = vec![
            TrayMicrophoneOption {
                id: "mic-1".into(),
                label: "USB Audio".into(),
            },
            TrayMicrophoneOption {
                id: "mic-2".into(),
                label: "USB Audio".into(),
            },
            TrayMicrophoneOption {
                id: "mic-3".into(),
                label: "   ".into(),
            },
        ];
        let entries = build_microphone_entries(&devices, "missing-id", true);
        assert_eq!(entries.len(), 4);
        assert!(entries[0].checked);
        assert_eq!(entries[0].device_id, "default");
        assert_eq!(entries[1].label, "USB Audio");
        assert_eq!(entries[2].label, "USB Audio (2)");
        assert_eq!(entries[3].label, "Mikrofon 3");
        assert!(!entries[1].checked && !entries[2].checked && !entries[3].checked);
    }

    #[test]
    fn microphone_entries_disable_switching_while_recording() {
        let devices = vec![TrayMicrophoneOption {
            id: "headset".into(),
            label: "USB Headset".into(),
        }];
        let entries = build_microphone_entries(&devices, "headset", false);
        assert!(entries.iter().all(|entry| !entry.enabled));
        assert!(entries[1].checked);
    }

    #[test]
    fn parses_microphone_menu_ids_only_with_prefix() {
        assert_eq!(parse_microphone_menu_id("tray-mic:default"), Some("default"));
        assert_eq!(parse_microphone_menu_id("tray-mic:usb-1"), Some("usb-1"));
        assert_eq!(parse_microphone_menu_id("tray-mic:"), None);
        assert_eq!(parse_microphone_menu_id("tray-start"), None);
    }

    #[test]
    fn quick_settings_marks_active_language_and_falls_back_to_auto() {
        let de = build_quick_settings_state("de", true, true, true);
        assert_eq!(de.languages.len(), 3);
        assert_eq!(
            de.languages
                .iter()
                .map(|entry| (entry.code.as_str(), entry.label.as_str(), entry.checked, entry.enabled))
                .collect::<Vec<_>>(),
            vec![
                ("auto", "Automatisch", false, true),
                ("de", "Deutsch", true, true),
                ("en", "Englisch", false, true),
            ]
        );
        assert!(de.auto_paste_checked);
        assert!(de.auto_paste_enabled);

        let en = build_quick_settings_state("en", false, true, true);
        assert!(en.languages[2].checked);
        assert!(!en.languages[0].checked && !en.languages[1].checked);
        assert!(!en.auto_paste_checked);
        assert!(en.auto_paste_enabled);

        let fallback = build_quick_settings_state("fr", true, true, true);
        assert!(fallback.languages[0].checked);
        assert!(!fallback.languages[1].checked && !fallback.languages[2].checked);
    }

    #[test]
    fn quick_settings_disables_controls_while_recording_or_without_accessibility() {
        let recording = build_quick_settings_state("en", true, false, false);
        assert!(recording.languages.iter().all(|entry| !entry.enabled));
        assert!(recording.languages[2].checked);
        assert!(recording.auto_paste_checked);
        assert!(!recording.auto_paste_enabled);

        let no_accessibility = build_quick_settings_state("de", true, true, false);
        assert!(no_accessibility.languages.iter().all(|entry| entry.enabled));
        assert!(no_accessibility.auto_paste_checked);
        assert!(!no_accessibility.auto_paste_enabled);
    }

    #[test]
    fn parses_only_known_language_menu_ids() {
        assert_eq!(parse_language_menu_id("tray-lang:auto"), Some("auto"));
        assert_eq!(parse_language_menu_id("tray-lang:de"), Some("de"));
        assert_eq!(parse_language_menu_id("tray-lang:en"), Some("en"));
        assert_eq!(parse_language_menu_id("tray-lang:fr"), None);
        assert_eq!(parse_language_menu_id("tray-lang:"), None);
        assert_eq!(parse_language_menu_id("tray-auto-paste"), None);
    }
}
