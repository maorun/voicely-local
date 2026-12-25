use serde::Deserialize;
#[cfg(target_os = "macos")]
use std::process::Command;
use std::thread;
use tauri::{AppHandle, Manager};

fn active_window_overlay_position() -> Option<(f64, f64)> {
    #[cfg(target_os = "macos")]
    {
        // Accessibility coordinates are global across all displays, so the overlay
        // follows the user's active window even on a secondary monitor.
        let script = r#"tell application "System Events"
            set focusedProcess to first process whose frontmost is true
            set focusedWindow to window 1 of focusedProcess
            set {xPos, yPos} to position of focusedWindow
            set {windowWidth, windowHeight} to size of focusedWindow
            return (xPos as text) & "," & (yPos as text) & "," & (windowWidth as text) & "," & (windowHeight as text)
        end tell"#;
        let output = Command::new("osascript").args(["-e", script]).output().ok()?;
        if !output.status.success() { return None; }
        let values: Vec<f64> = String::from_utf8_lossy(&output.stdout).trim().split(',').filter_map(|value| value.trim().parse().ok()).collect();
        if values.len() != 4 { return None; }
        // Keep the 370×96 overlay centered at the bottom of the focused window.
        Some((values[0] + (values[2] - 370.0) / 2.0, values[1] + values[3] - 116.0))
    }
    #[cfg(not(target_os = "macos"))]
    { None }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OverlayPosition {
    x: f64,
    y: f64,
}

fn position_within_monitors(x: f64, y: f64, monitors: &[(f64, f64, f64, f64)]) -> bool {
    if !x.is_finite() || !y.is_finite() {
        return false;
    }
    monitors.iter().any(|&(mx, my, mw, mh)| {
        mx.is_finite()
            && my.is_finite()
            && mw.is_finite()
            && mh.is_finite()
            && mw > 0.0
            && mh > 0.0
            && x >= mx
            && x < mx + mw
            && y >= my
            && y < my + mh
    })
}

fn available_monitor_bounds(overlay: &tauri::WebviewWindow) -> Vec<(f64, f64, f64, f64)> {
    overlay
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|monitor| {
            let scale = monitor.scale_factor();
            if !scale.is_finite() || scale <= 0.0 {
                return None;
            }
            let pos = monitor.position();
            let size = monitor.size();
            Some((
                f64::from(pos.x) / scale,
                f64::from(pos.y) / scale,
                f64::from(size.width) / scale,
                f64::from(size.height) / scale,
            ))
        })
        .collect()
}

// Keep show/hide synchronous so they apply in call order; only the slow osascript lookup runs off the main thread.
#[tauri::command]
pub(crate) fn show_dictation_overlay(
    app: AppHandle,
    placement: Option<String>,
    saved_position: Option<OverlayPosition>,
) -> Result<(), String> {
    let overlay = app.get_webview_window("dictation").ok_or("Diktat-Leiste wurde nicht initialisiert.")?;
    if placement.as_deref() == Some("rememberPosition") {
        let monitors = available_monitor_bounds(&overlay);
        let restored = saved_position
            .filter(|pos| position_within_monitors(pos.x, pos.y, &monitors))
            .map(|pos| {
                overlay
                    .set_position(tauri::Position::Logical(tauri::LogicalPosition::new(pos.x, pos.y)))
                    .is_ok()
            })
            .unwrap_or(false);
        if !restored {
            let _ = overlay.center();
        }
        overlay.show().map_err(|e| format!("Diktat-Leiste konnte nicht eingeblendet werden: {e}"))?;
        return Ok(());
    }
    // The overlay must always become visible, even when Voicely's main window is
    // deliberately hidden after auto-paste. Start from a guaranteed on-screen
    // location, then move to the focused window only if its coordinates are sane.
    let _ = overlay.center();
    overlay.show().map_err(|e| format!("Diktat-Leiste konnte nicht eingeblendet werden: {e}"))?;
    thread::spawn(move || {
        if let Some((x, y)) = active_window_overlay_position().filter(|(x, y)| x.is_finite() && y.is_finite() && *x > -10_000.0 && *x < 10_000.0 && *y > -10_000.0 && *y < 10_000.0) {
            if overlay.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y))).is_err() { let _ = overlay.center(); }
        }
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn hide_dictation_overlay(app: AppHandle) -> Result<(), String> {
    let overlay = app.get_webview_window("dictation").ok_or("Diktat-Leiste wurde nicht initialisiert.")?;
    overlay.hide().map_err(|e| format!("Diktat-Leiste konnte nicht ausgeblendet werden: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_position_within_monitors_validates_bounds_and_missing_monitors() {
        let primary = (0.0, 0.0, 1440.0, 900.0);
        let secondary_left = (-1920.0, 0.0, 1920.0, 1080.0);
        let monitors = [primary, secondary_left];

        // Inside primary and secondary monitors
        assert!(position_within_monitors(100.0, 200.0, &monitors));
        assert!(position_within_monitors(0.0, 0.0, &monitors));
        assert!(position_within_monitors(-500.0, 400.0, &monitors));

        // Outside all connected monitors (including exclusive right/bottom edges)
        assert!(!position_within_monitors(1440.0, 200.0, &monitors));
        assert!(!position_within_monitors(100.0, 900.0, &monitors));
        assert!(!position_within_monitors(2000.0, 200.0, &monitors));
        assert!(!position_within_monitors(-2000.0, 200.0, &monitors));

        // Disconnected secondary monitor falls back when saved position was on it
        assert!(!position_within_monitors(-500.0, 400.0, &[primary]));

        // Empty monitor list or non-finite coordinates always reject
        assert!(!position_within_monitors(100.0, 200.0, &[]));
        assert!(!position_within_monitors(f64::NAN, 200.0, &monitors));
        assert!(!position_within_monitors(100.0, f64::INFINITY, &monitors));
    }
}
