use serde::{Deserialize, Serialize};
use std::process::Command;
use std::time::{Duration, Instant};
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Manager;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CustomAppCommand {
    phrase: String,
    app_path: String,
}

#[derive(Debug, PartialEq, Eq)]
enum VoiceCommandAction {
    OpenApp { app: String, is_custom: bool },
    PasteLast,
    SetAutoPaste(bool),
    ClearEditor,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum VoiceCommandResult {
    OpenedApp { message: String },
    PasteLast,
    SetAutoPaste { enabled: bool },
    ClearEditor,
}

/// Whisper capitalises and punctuates transcripts ("Öffne Mail."), so compare commands by words only.
fn normalize_voice_command(value: &str) -> String {
    value
        .to_lowercase()
        .split_whitespace()
        .map(|word| word.trim_matches(|c: char| !c.is_alphanumeric() && c != '-'))
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn resolve_voice_command(command: &str, custom_apps: &[CustomAppCommand]) -> Option<VoiceCommandAction> {
    let normalized = normalize_voice_command(command);
    match normalized.as_str() {
        "öffne meine e-mails" | "öffne meine emails" | "öffne mail" => {
            Some(VoiceCommandAction::OpenApp { app: "Mail".to_string(), is_custom: false })
        }
        "öffne kalender" | "öffne meinen kalender" => {
            Some(VoiceCommandAction::OpenApp { app: "Calendar".to_string(), is_custom: false })
        }
        "öffne iterm" | "öffne terminal" | "öffne mein terminal" => {
            Some(VoiceCommandAction::OpenApp { app: "iTerm".to_string(), is_custom: false })
        }
        "öffne notizen" | "öffne meine notizen" => {
            Some(VoiceCommandAction::OpenApp { app: "Notes".to_string(), is_custom: false })
        }
        "letztes diktat einfügen"
        | "wiederhole letztes diktat"
        | "paste last dictation"
        | "repeat last dictation" => Some(VoiceCommandAction::PasteLast),
        "auto-paste an" | "autopaste an" | "auto paste an" | "auto paste on" | "auto-paste on" => {
            Some(VoiceCommandAction::SetAutoPaste(true))
        }
        "auto-paste aus" | "autopaste aus" | "auto paste aus" | "auto paste off" | "auto-paste off" => {
            Some(VoiceCommandAction::SetAutoPaste(false))
        }
        "editor leeren" | "text leeren" | "clear editor" => Some(VoiceCommandAction::ClearEditor),
        _ => custom_apps
            .iter()
            .find(|entry| !normalized.is_empty() && normalized == normalize_voice_command(&entry.phrase))
            .map(|entry| VoiceCommandAction::OpenApp { app: entry.app_path.clone(), is_custom: true }),
    }
}

#[tauri::command(async)]
pub(crate) fn execute_voice_command(
    command: String,
    custom_apps: Vec<CustomAppCommand>,
) -> Result<VoiceCommandResult, String> {
    match resolve_voice_command(&command, &custom_apps) {
        Some(VoiceCommandAction::PasteLast) => Ok(VoiceCommandResult::PasteLast),
        Some(VoiceCommandAction::SetAutoPaste(enabled)) => Ok(VoiceCommandResult::SetAutoPaste { enabled }),
        Some(VoiceCommandAction::ClearEditor) => Ok(VoiceCommandResult::ClearEditor),
        Some(VoiceCommandAction::OpenApp { app, is_custom }) => {
            if is_custom && (!app.ends_with(".app") || !std::path::Path::new(&app).is_dir()) {
                return Err("Der konfigurierte App-Befehl verweist nicht auf ein lokales .app-Bundle.".into());
            }
            let status = if is_custom {
                Command::new("open").arg(&app).status()
            } else {
                Command::new("open").args(["-a", &app]).status()
            }
            .map_err(|error| format!("App konnte nicht geöffnet werden: {error}"))?;
            if !status.success() {
                return Err("Die gewünschte lokale App konnte nicht geöffnet werden.".into());
            }
            Ok(VoiceCommandResult::OpenedApp {
                message: format!("{} wird geöffnet", if is_custom { command } else { app }),
            })
        }
        None => Err(
            "Befehl nicht erkannt. Verfügbar sind Mail, Kalender, iTerm, Notizen, „Letztes Diktat einfügen“, „Auto-Paste an/aus“, „Editor leeren“ und deine eigenen App-Befehle."
                .to_string(),
        ),
    }
}

#[tauri::command(async)]
pub(crate) fn frontmost_application_name() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let (_, name) = frontmost_application_identity();
        let trimmed = name.trim();
        if trimmed.is_empty() { None } else { Some(trimmed.to_string()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

#[tauri::command(async)]
pub(crate) fn list_running_applications() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        Command::new("lsappinfo")
            .arg("list")
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| parse_lsappinfo_running_apps(&String::from_utf8_lossy(&output.stdout)))
            .unwrap_or_default()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Vec::new()
    }
}

/// Accepts a paste target only when it is an absolute local `.app` path that the user listed as an app command.
/// The WebView supplies the allowlist, so this check has the same trust model as `execute_voice_command`: it blocks
/// stale or malformed settings and non-bundle paths, not a compromised WebView.
fn validate_paste_target(target: &str, allowed: &[String], exists: impl Fn(&str) -> bool) -> Result<(), String> {
    if !target.starts_with('/') || !target.ends_with(".app") || !allowed.iter().any(|entry| entry == target) {
        return Err(
            "Die Ziel-App steht nicht in deinen App-Befehlen. Wähle die Ziel-App neu oder nutze die aktive App."
                .into(),
        );
    }
    if !exists(target) {
        return Err("Die Ziel-App wurde nicht gefunden. Der Text bleibt im Editor.".into());
    }
    Ok(())
}

/// True when the frontmost process is the target bundle. The bundle path decides when it is known.
/// The bundle name is only a fallback for an unknown path, so a second copy of an app at another path never matches.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn focus_matches(front_path: &str, front_name: &str, target: &str) -> bool {
    let norm = |value: &str| value.trim().trim_end_matches('/').to_string();
    if !front_path.trim().is_empty() {
        return norm(front_path) == norm(target);
    }
    let stem = std::path::Path::new(target)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    !stem.is_empty() && front_name.trim().eq_ignore_ascii_case(stem)
}

/// Extracts the first double-quoted value after `marker` from `lsappinfo` output.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn lsappinfo_value(output: &str, marker: &str) -> String {
    let output = output.trim();
    let rest = if marker.is_empty() {
        Some(output)
    } else {
        output.split_once(marker).map(|(_, rest)| rest)
    };
    rest.and_then(|rest| rest.strip_prefix('"'))
        .and_then(|rest| rest.split_once('"'))
        .map(|(value, _)| value.to_string())
        .unwrap_or_default()
}

/// Parses the frontmost application name from `lsappinfo info -only name` output.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn lsappinfo_application_name(output: &str) -> Option<String> {
    let name = lsappinfo_value(output, "");
    let trimmed = name.trim();
    if trimmed.is_empty() { None } else { Some(trimmed.to_string()) }
}

/// Parses sorted, unique application names from `lsappinfo list` output.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_lsappinfo_running_apps(output: &str) -> Vec<String> {
    let mut apps: Vec<String> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for line in output.lines() {
        let trimmed = line.trim_start();
        let Some((prefix, rest)) = trimmed.split_once(')') else {
            continue;
        };
        if prefix.is_empty() || !prefix.bytes().all(|byte| byte.is_ascii_digit()) {
            continue;
        }
        let rest = rest.trim_start();
        let Some(after_quote) = rest.strip_prefix('"') else {
            continue;
        };
        let Some((raw_name, _)) = after_quote.split_once('"') else {
            continue;
        };
        let name = raw_name.trim();
        if name.is_empty() {
            continue;
        }
        if seen.insert(name.to_lowercase()) {
            apps.push(name.to_string());
        }
    }

    apps.sort_by(|left, right| {
        left.to_lowercase()
            .cmp(&right.to_lowercase())
            .then_with(|| left.cmp(right))
    });
    apps
}

/// Reads the frontmost app through `lsappinfo`, which needs no Automation permission, unlike System Events.
#[cfg(target_os = "macos")]
fn frontmost_application_identity() -> (String, String) {
    let run = |args: &[&str]| {
        Command::new("lsappinfo")
            .args(args)
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).to_string())
            .unwrap_or_default()
    };
    let front = run(&["front"]).trim().to_string();
    if front.is_empty() {
        return (String::new(), String::new());
    }
    (
        lsappinfo_value(&run(&["info", "-only", "bundlepath", &front]), "bundle path="),
        lsappinfo_application_name(&run(&["info", "-only", "name", &front])).unwrap_or_default(),
    )
}

/// Polls `identity` until the target app owns the focus. Fails after `timeout` so the text is never pasted elsewhere.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn wait_for_focus(
    target: &str,
    timeout: Duration,
    poll: Duration,
    identity: impl Fn() -> (String, String),
) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    loop {
        let (path, name) = identity();
        if focus_matches(&path, &name, target) {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err("Die Ziel-App hat den Fokus nicht erhalten. Der Text bleibt im Editor.".into());
        }
        std::thread::sleep(poll);
    }
}

/// Activates the target app and waits until it owns the focus.
#[cfg(target_os = "macos")]
fn activate_paste_target(target: &str) -> Result<(), String> {
    let status = Command::new("open")
        .arg(target)
        .status()
        .map_err(|error| format!("Ziel-App konnte nicht aktiviert werden: {error}"))?;
    if !status.success() {
        return Err("Ziel-App konnte nicht aktiviert werden. Der Text bleibt im Editor.".into());
    }
    wait_for_focus(target, Duration::from_secs(15), Duration::from_millis(150), frontmost_application_identity)?;
    // The app owns the focus, but its text field needs a moment before it accepts Command-V.
    std::thread::sleep(Duration::from_millis(250));
    // Check once more: another app can take the focus during the settle time, and Command-V must never reach it.
    wait_for_focus(target, Duration::ZERO, Duration::ZERO, frontmost_application_identity)
}

#[tauri::command(async)]
pub(crate) fn paste_into_active_app(
    app: AppHandle,
    restore_window: Option<bool>,
    target_app_path: Option<String>,
    allowed_apps: Option<Vec<String>>,
) -> Result<(), String> {
    // Validate before any window or focus change so a missing target app fails without side effects.
    let target = target_app_path.filter(|path| !path.trim().is_empty());
    if let Some(path) = &target {
        validate_paste_target(path, &allowed_apps.unwrap_or_default(), |p| std::path::Path::new(p).is_dir())?;
    }
    #[cfg(target_os = "macos")]
    {
        use core_graphics::{
            event::{CGEvent, CGEventFlags, CGEventTapLocation, KeyCode},
            event_source::{CGEventSource, CGEventSourceStateID},
        };

        if !macos_accessibility_client::accessibility::application_is_trusted() {
            return Err("Auto-Paste benötigt Bedienungshilfen. Aktiviere Voicely unter Systemeinstellungen > Datenschutz & Sicherheit > Bedienungshilfen und starte die App danach neu.".into());
        }

        let window = app.get_webview_window("main").ok_or("App-Fenster wurde nicht gefunden.")?;
        let manual_paste = restore_window.unwrap_or(true);
        // Global dictation never focuses the main window, so automatic paste already
        // targets the user's active app. Manual paste hands focus back first and then
        // restores Voicely after the command-V event has been delivered.
        if manual_paste {
            window
                .hide()
                .map_err(|e| format!("Voicely konnte nicht ausgeblendet werden: {e}"))?;
            std::thread::sleep(Duration::from_millis(250));
        }

        let result = (|| -> Result<(), String> {
            if let Some(path) = &target {
                activate_paste_target(path)?;
            }
            let source = CGEventSource::new(CGEventSourceStateID::HIDSystemState)
                .map_err(|_| "macOS konnte keine Eingabequelle für Auto-Paste erstellen.")?;
            let key_down = CGEvent::new_keyboard_event(source.clone(), KeyCode::ANSI_V, true)
                .map_err(|_| "macOS konnte das Auto-Paste-Ereignis nicht erstellen.")?;
            let key_up = CGEvent::new_keyboard_event(source, KeyCode::ANSI_V, false)
                .map_err(|_| "macOS konnte das Auto-Paste-Ereignis nicht erstellen.")?;
            key_down.set_flags(CGEventFlags::CGEventFlagCommand);
            key_up.set_flags(CGEventFlags::CGEventFlagCommand);
            key_down.post(CGEventTapLocation::HID);
            key_up.post(CGEventTapLocation::HID);
            Ok(())
        })();

        if manual_paste {
            let _ = window.show();
        }
        result
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, restore_window, target);
        Err("Auto-Paste ist derzeit nur für macOS verfügbar.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn paste_target_must_be_an_existing_allowlisted_app_bundle() {
        let allowed = vec!["/Applications/Notes.app".to_string()];
        assert!(validate_paste_target("/Applications/Notes.app", &allowed, |_| true).is_ok());
        // A missing bundle fails with a visible error.
        assert!(validate_paste_target("/Applications/Notes.app", &allowed, |_| false).unwrap_err().contains("nicht gefunden"));
        // A path outside the allowlist and a non-bundle path are rejected even when they exist.
        assert!(validate_paste_target("/Applications/Other.app", &allowed, |_| true).is_err());
        let plain = vec!["/usr/bin/true".to_string()];
        assert!(validate_paste_target("/usr/bin/true", &plain, |_| true).is_err());
        // A relative or dash-prefixed path never reaches `open`, even when the allowlist holds it.
        for odd in ["Notes.app", "-a/Notes.app", "/Applications/Notes.app/"] {
            assert!(validate_paste_target(odd, &[odd.to_string()], |_| true).is_err(), "{odd}");
        }
    }

    #[test]
    fn paste_target_uses_a_real_directory_check_in_the_command() {
        let root = std::env::temp_dir().join(format!("voicely-paste-target-{}", std::process::id()));
        let bundle = root.join("Real.app");
        let file = root.join("Fake.app");
        fs::create_dir_all(&bundle).expect("bundle dir");
        fs::write(&file, b"x").expect("fake bundle file");
        let is_dir = |path: &str| std::path::Path::new(path).is_dir();
        let (bundle, file) = (bundle.to_string_lossy().to_string(), file.to_string_lossy().to_string());
        let allowed = vec![bundle.clone(), file.clone()];
        assert!(validate_paste_target(&bundle, &allowed, is_dir).is_ok());
        assert!(validate_paste_target(&file, &allowed, is_dir).unwrap_err().contains("nicht gefunden"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lsappinfo_output_yields_the_bundle_path_and_name() {
        // Captured on macOS 27.2.1 with `lsappinfo info -only bundlepath|name <front ASN>`.
        let path = "[ NULL ]  ASN:0x0-0x6a06a: (in front) \n    bundleID=[ NULL ] \n    bundle path=\"/Users/me/Applications/Herdr.app\"\n    executable path=[ NULL ] \n !cgsConnection !signalled type=[ NULL ]  flavor=[ NULL ]  Version=[ NULL ]  Arch=!!none \n\n";
        let name = "\"Herdr\" ASN:0x0-0x6a06a: (in front) \n    bundleID=[ NULL ] \n    bundle path=[ NULL ] \n    executable path=[ NULL ] \n\n";
        assert_eq!(lsappinfo_value(path, "bundle path="), "/Users/me/Applications/Herdr.app");
        assert_eq!(lsappinfo_value(name, ""), "Herdr");
        // The name request reports `bundle path=[ NULL ]`, which must not parse as a path.
        assert_eq!(lsappinfo_value(name, "bundle path="), "");
        assert_eq!(lsappinfo_value("", ""), "");
    }

    #[test]
    fn lsappinfo_application_name_parses_name_and_returns_none_when_empty() {
        let name = "\"Herdr\" ASN:0x0-0x6a06a: (in front) \n    bundleID=[ NULL ] \n    bundle path=[ NULL ] \n    executable path=[ NULL ] \n\n";
        assert_eq!(lsappinfo_application_name(name).as_deref(), Some("Herdr"));
        assert_eq!(lsappinfo_application_name(""), None);
        assert_eq!(lsappinfo_application_name("   \n"), None);
        assert_eq!(lsappinfo_application_name("[ NULL ] ASN:0x0-0x6a06a: (in front)"), None);
    }

    #[test]
    fn parse_lsappinfo_running_apps_returns_sorted_unique_names() {
        let sample = r#"
1) "Slack" ASN:0x0-0x1001:
    bundleID="com.tinyspeck.slackmacgap"
    bundle path="/Applications/Slack.app"
2) "Code" ASN:0x0-0x2002: (in front)
    bundleID="com.microsoft.VSCode"
    bundle path="/Applications/Visual Studio Code (1).app"
3) [ NULL ] ASN:0x0-0x3003:
    bundleID=[ NULL ]
4) "" ASN:0x0-0x4004:
5) "   " ASN:0x0-0x5005:
6) "Mail" ASN:0x0-0x6006:
    bundleID="com.apple.mail"
7) "mail" ASN:0x0-0x7007:
8) "iTerm2" ASN:0x0-0x8008:
"#;
        assert_eq!(
            parse_lsappinfo_running_apps(sample),
            vec!["Code", "iTerm2", "Mail", "Slack"]
        );
        assert!(parse_lsappinfo_running_apps("").is_empty());
        assert!(parse_lsappinfo_running_apps("    bundleID=\"com.apple.mail\"\n").is_empty());
    }

    #[test]
    fn focus_matches_the_target_bundle_by_path_or_name() {
        assert!(focus_matches("/Applications/Notes.app/", "Notes", "/Applications/Notes.app"));
        assert!(focus_matches("", "notes", "/Applications/Notes.app"));
        assert!(!focus_matches("/Applications/Mail.app/", "Mail", "/Applications/Notes.app"));
        assert!(!focus_matches("", "", "/Applications/Notes.app"));
        // A known path that differs wins over an equal name, for example a second copy of the app.
        assert!(!focus_matches("/Users/me/Applications/Notes.app", "Notes", "/Applications/Notes.app"));
    }

    #[test]
    fn wait_for_focus_succeeds_once_the_target_is_frontmost_and_times_out_otherwise() {
        let calls = std::cell::Cell::new(0);
        let target = "/Applications/Notes.app";
        let eventually = || {
            calls.set(calls.get() + 1);
            if calls.get() < 3 {
                ("/Applications/Mail.app".to_string(), "Mail".to_string())
            } else {
                (target.to_string(), "Notes".to_string())
            }
        };
        assert!(wait_for_focus(target, Duration::from_secs(5), Duration::from_millis(1), eventually).is_ok());
        assert_eq!(calls.get(), 3);
        let never = || ("/Applications/Mail.app".to_string(), "Mail".to_string());
        let error = wait_for_focus(target, Duration::from_millis(20), Duration::from_millis(1), never).unwrap_err();
        assert!(error.contains("Fokus nicht erhalten"));
        // A zero timeout still checks once: it passes for the target and fails for another app.
        let here = || (target.to_string(), "Notes".to_string());
        assert!(wait_for_focus(target, Duration::ZERO, Duration::ZERO, here).is_ok());
        let elsewhere = || ("/Applications/Mail.app".to_string(), "Mail".to_string());
        assert!(wait_for_focus(target, Duration::ZERO, Duration::ZERO, elsewhere).is_err());
    }

    #[test]
    fn voice_commands_ignore_whisper_punctuation_and_case() {
        let custom = vec![CustomAppCommand {
            phrase: "Öffne Notion".into(),
            app_path: "/Applications/Notion.app".into(),
        }];
        assert_eq!(
            resolve_voice_command("Öffne Mail.", &custom),
            Some(VoiceCommandAction::OpenApp { app: "Mail".to_string(), is_custom: false })
        );
        assert_eq!(
            resolve_voice_command("  öffne   meine E-Mails! ", &custom),
            Some(VoiceCommandAction::OpenApp { app: "Mail".to_string(), is_custom: false })
        );
        assert_eq!(
            resolve_voice_command("Öffne Notion.", &custom),
            Some(VoiceCommandAction::OpenApp { app: "/Applications/Notion.app".to_string(), is_custom: true })
        );
        assert_eq!(resolve_voice_command("Lösche alles.", &custom), None);
        assert_eq!(
            resolve_voice_command("...", &[CustomAppCommand { phrase: "".into(), app_path: "/Applications/Notion.app".into() }]),
            None
        );
    }

    #[test]
    fn voice_commands_resolve_paste_last_phrases() {
        let custom = vec![CustomAppCommand {
            phrase: "Öffne Notion".into(),
            app_path: "/Applications/Notion.app".into(),
        }];
        assert_eq!(resolve_voice_command("Letztes Diktat einfügen.", &custom), Some(VoiceCommandAction::PasteLast));
        assert_eq!(resolve_voice_command("  Wiederhole   letztes Diktat! ", &custom), Some(VoiceCommandAction::PasteLast));
        assert_eq!(resolve_voice_command("Paste last dictation.", &custom), Some(VoiceCommandAction::PasteLast));
        assert_eq!(resolve_voice_command("Repeat last dictation!", &custom), Some(VoiceCommandAction::PasteLast));
        assert_eq!(resolve_voice_command("Letztes Diktat löschen.", &custom), None);
    }

    #[test]
    fn voice_commands_resolve_auto_paste_and_clear_editor_phrases() {
        let custom = vec![CustomAppCommand {
            phrase: "Öffne Notion".into(),
            app_path: "/Applications/Notion.app".into(),
        }];
        assert_eq!(resolve_voice_command("Auto-Paste an", &custom), Some(VoiceCommandAction::SetAutoPaste(true)));
        assert_eq!(resolve_voice_command("  Auto-Paste an! ", &custom), Some(VoiceCommandAction::SetAutoPaste(true)));
        assert_eq!(resolve_voice_command("Autopaste an.", &custom), Some(VoiceCommandAction::SetAutoPaste(true)));
        assert_eq!(resolve_voice_command("auto paste on", &custom), Some(VoiceCommandAction::SetAutoPaste(true)));
        assert_eq!(resolve_voice_command("Auto-Paste on.", &custom), Some(VoiceCommandAction::SetAutoPaste(true)));

        assert_eq!(resolve_voice_command("Auto-Paste aus", &custom), Some(VoiceCommandAction::SetAutoPaste(false)));
        assert_eq!(resolve_voice_command("Autopaste aus.", &custom), Some(VoiceCommandAction::SetAutoPaste(false)));
        assert_eq!(resolve_voice_command("auto paste off", &custom), Some(VoiceCommandAction::SetAutoPaste(false)));
        assert_eq!(resolve_voice_command("Auto-Paste off!", &custom), Some(VoiceCommandAction::SetAutoPaste(false)));

        assert_eq!(resolve_voice_command("Editor leeren", &custom), Some(VoiceCommandAction::ClearEditor));
        assert_eq!(resolve_voice_command("Editor leeren.", &custom), Some(VoiceCommandAction::ClearEditor));
        assert_eq!(resolve_voice_command("Text leeren!", &custom), Some(VoiceCommandAction::ClearEditor));
        assert_eq!(resolve_voice_command("clear editor", &custom), Some(VoiceCommandAction::ClearEditor));

        assert_eq!(resolve_voice_command("Auto-Paste umschalten", &custom), None);
        assert_eq!(resolve_voice_command("Verlauf leeren", &custom), None);
        assert_eq!(resolve_voice_command("clear history", &custom), None);
    }
}
