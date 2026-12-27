use serde::Serialize;
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::process::Command;
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{stop_whisper_worker, TranscriptionState};

pub(crate) const WHISPER_RESOURCE: &str = "resources/models/ggml-small.bin";
pub(crate) const ACTIVE_MODEL_FILE: &str = "active-text-model";
pub(crate) const ACTIVE_WHISPER_FILE: &str = "active-whisper-model";
pub(crate) const BUNDLED_WHISPER_ID: &str = "whisper-small";
/// Bundle identifier of the first app versions. Their data directory holds legacy text models.
pub(crate) const LEGACY_BUNDLE_ID: &str = "com.example.voicelylocal";
const DISK_SPACE_SAFETY_MARGIN_BYTES: u64 = 512 * 1024 * 1024;

pub(crate) struct ModelSpec {
    pub(crate) id: &'static str,
    pub(crate) name: &'static str,
    pub(crate) description: &'static str,
    pub(crate) size_mb: u32,
    pub(crate) min_bytes: u64,
    pub(crate) url: &'static str,
    pub(crate) file: &'static str,
    pub(crate) sha256: &'static str,
}

pub(crate) const TEXT_MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "qwen3-4b",
        name: "Qwen3 4B",
        description: "Schnell für Korrekturen, Ton und kurze Nachrichten",
        size_mb: 2_500,
        min_bytes: 2_000_000_000,
        url: "https://huggingface.co/bartowski/Qwen_Qwen3-4B-GGUF/resolve/main/Qwen_Qwen3-4B-Q4_K_M.gguf",
        file: "qwen3-4b-q4_k_m.gguf",
        sha256: "fbe1d5edd4ce802ae3ae7c7e4ab7d09789d697fdac1fc7929f8df4ca3c41bae3",
    },
    ModelSpec {
        id: "qwen3-8b",
        name: "Qwen3 8B",
        description: "Empfohlen für hochwertige deutschsprachige Umformulierungen",
        size_mb: 5_200,
        min_bytes: 4_000_000_000,
        url: "https://huggingface.co/bartowski/Qwen_Qwen3-8B-GGUF/resolve/main/Qwen_Qwen3-8B-Q4_K_M.gguf",
        file: "qwen3-8b-q4_k_m.gguf",
        sha256: "54fffa050078e984116639c83dfb64b5aa6d4cd474e018b076777c632bbccccd",
    },
    ModelSpec {
        id: "qwen3-14b",
        name: "Qwen3 14B",
        description: "Höchste Qualität, benötigt mehr Speicher und Rechenzeit",
        size_mb: 8_900,
        min_bytes: 7_000_000_000,
        url: "https://huggingface.co/bartowski/Qwen_Qwen3-14B-GGUF/resolve/main/Qwen_Qwen3-14B-Q4_K_M.gguf",
        file: "qwen3-14b-q4_k_m.gguf",
        sha256: "915913e22399475dbe6c968ac014d9f1fbe08975e489279aede9d5c7b2c98eb6",
    },
];

pub(crate) const WHISPER_MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "whisper-base",
        name: "Schnell — Whisper Base",
        description: "Geringste Latenz für kurze Notizen",
        size_mb: 142,
        min_bytes: 140_000_000,
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
        file: "ggml-base.bin",
        sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    },
    ModelSpec {
        id: BUNDLED_WHISPER_ID,
        name: "Ausgewogen — Whisper Small",
        description: "In der App enthalten, sofort offline verfügbar",
        size_mb: 466,
        min_bytes: 460_000_000,
        url: "",
        file: "ggml-small.bin",
        sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
    },
    ModelSpec {
        id: "whisper-large-v3-turbo-q5",
        name: "Turbo — Whisper Large v3 Turbo (Q5)",
        description: "Hohe Genauigkeit für Deutsch & Englisch bei kompaktem Speicherbedarf",
        size_mb: 574,
        min_bytes: 570_000_000,
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
        file: "ggml-large-v3-turbo-q5_0.bin",
        sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
    },
    ModelSpec {
        id: "whisper-medium",
        name: "Präzise — Whisper Medium",
        description: "Beste Qualität für lange Diktate und Fachsprache",
        size_mb: 1_530,
        min_bytes: 1_500_000_000,
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin",
        file: "ggml-medium.bin",
        sha256: "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208",
    },
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TextModel {
    id: String,
    name: String,
    description: String,
    size_mb: u32,
    installed: bool,
    active: bool,
    installed_bytes: u64,
    partial_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    model_id: String,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

#[derive(Default)]
pub(crate) struct DownloadState(pub(crate) Arc<Mutex<HashSet<String>>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ActivationStatus {
    model_id: String,
    phase: &'static str,
    message: String,
}

pub(crate) fn bundled_model_path(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .resource_dir()
        .map_err(|e| format!("App-Ressourcen konnten nicht geöffnet werden: {e}"))?
        .join(WHISPER_RESOURCE);
    if !path.is_file() {
        return Err("Das integrierte Sprachmodell fehlt. Bitte die App erneut installieren.".into());
    }
    Ok(path)
}

fn migrate_legacy_text_models(current_root: &std::path::Path, current_models: &std::path::Path) {
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        let legacy_root = PathBuf::from(home).join("Library/Application Support").join(LEGACY_BUNDLE_ID);
        let legacy_models = legacy_root.join("text-models");
        let current_empty = !current_models.exists()
            || fs::read_dir(current_models)
                .map(|mut entries| entries.next().is_none())
                .unwrap_or(false);
        // Migrate only into an empty new store; never overwrite a newer partial or
        // downloaded model. Rename preserves multi-gigabyte GGUF files atomically.
        if legacy_models.is_dir() && current_empty {
            let _ = fs::remove_dir_all(current_models);
            let _ = fs::create_dir_all(current_root);
            if fs::rename(&legacy_models, current_models).is_ok() {
                let legacy_active = legacy_root.join(ACTIVE_MODEL_FILE);
                let current_active = current_root.join(ACTIVE_MODEL_FILE);
                if !current_active.exists() && legacy_active.is_file() {
                    let _ = fs::rename(legacy_active, current_active);
                }
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (current_root, current_models);
}

fn text_models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let directory = root.join("text-models");
    migrate_legacy_text_models(&root, &directory);
    fs::create_dir_all(&directory).map_err(|e| format!("Modellordner konnte nicht erstellt werden: {e}"))?;
    Ok(directory)
}

fn spec(id: &str) -> Result<&'static ModelSpec, String> {
    TEXT_MODELS
        .iter()
        .find(|model| model.id == id)
        .ok_or_else(|| "Unbekanntes Textmodell.".into())
}

pub(crate) fn verification_marker_path(path: &std::path::Path) -> PathBuf {
    path.with_extension(format!(
        "{}verified",
        path.extension().and_then(|value| value.to_str()).unwrap_or("")
    ))
}

fn write_verification_marker(path: &std::path::Path, checksum: &str) -> Result<(), String> {
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    fs::write(verification_marker_path(path), format!("{checksum}:{size}")).map_err(|e| e.to_string())
}

fn has_verification_marker(path: &std::path::Path, checksum: &str) -> bool {
    let Ok(size) = fs::metadata(path).map(|meta| meta.len()) else { return false };
    fs::read_to_string(verification_marker_path(path))
        .map(|value| value.trim() == format!("{checksum}:{size}"))
        .unwrap_or(false)
}

fn verify_model_file(path: &std::path::Path, expected: &str) -> Result<bool, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 262_144];
    loop {
        let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    let digest = hash.finalize();
    let actual = digest.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
    Ok(actual == expected)
}

fn verify_model_file_once(path: &std::path::Path, expected: &str) -> Result<bool, String> {
    if has_verification_marker(path, expected) {
        return Ok(true);
    }
    if !verify_model_file(path, expected)? {
        return Ok(false);
    }
    write_verification_marker(path, expected)?;
    Ok(true)
}

fn model_is_installed(directory: &std::path::Path, model: &ModelSpec) -> bool {
    fs::metadata(directory.join(model.file))
        .map(|meta| meta.len() >= model.min_bytes)
        .unwrap_or(false)
}

pub(crate) fn active_model_id(app: &AppHandle) -> Option<String> {
    fs::read_to_string(app.path().app_local_data_dir().ok()?.join(ACTIVE_MODEL_FILE))
        .ok()
        .map(|value| value.trim().to_string())
}

fn model_list(app: &AppHandle) -> Result<Vec<TextModel>, String> {
    let directory = text_models_dir(app)?;
    let active = active_model_id(app);
    Ok(TEXT_MODELS
        .iter()
        .map(|model| {
            let installed_bytes = fs::metadata(directory.join(model.file)).map(|meta| meta.len()).unwrap_or(0);
            let partial_bytes = fs::metadata(part_path(&directory.join(model.file)))
                .map(|meta| meta.len())
                .unwrap_or(0);
            TextModel {
                id: model.id.into(),
                name: model.name.into(),
                description: model.description.into(),
                size_mb: model.size_mb,
                installed: installed_bytes >= model.min_bytes,
                active: active.as_deref() == Some(model.id),
                installed_bytes,
                partial_bytes,
            }
        })
        .collect())
}

pub(crate) fn part_path(target: &std::path::Path) -> PathBuf {
    let mut name = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    name.push_str(".part");
    target.with_file_name(name)
}

/// Returns the HTTP `Range` header value that continues a download after `existing` bytes.
fn resume_range_header(existing: u64) -> Option<String> {
    if existing > 0 { Some(format!("bytes={existing}-")) } else { None }
}

/// Ids of the downloads that run right now. The cancel flags in `DownloadState` are a separate set and can outlive a download.
pub(crate) static RUNNING_DOWNLOADS: std::sync::LazyLock<Mutex<HashSet<String>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashSet::new()));

/// Marks a download as running and clears the mark on every exit path.
struct RunningDownload(String);

impl RunningDownload {
    fn start(model_id: &str) -> Self {
        let mut running = RUNNING_DOWNLOADS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        running.insert(model_id.to_string());
        Self(model_id.to_string())
    }
}

impl Drop for RunningDownload {
    fn drop(&mut self) {
        RUNNING_DOWNLOADS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&self.0);
    }
}

/// Runs `action` while holding the `running` lock, so no download of `model_id` can start during the action.
/// Refuses the action while a download of `model_id` runs.
fn unless_download_running<T>(
    running: &Mutex<HashSet<String>>,
    model_id: &str,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let guard = running.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if guard.contains(model_id) {
        return Err("Ein laufender Download kann nicht verworfen oder gelöscht werden. Brich ihn zuerst ab.".into());
    }
    let result = action();
    drop(guard);
    result
}

/// Removes the partial download of `target`; a missing file counts as success.
fn discard_partial_file(target: &std::path::Path) -> Result<(), String> {
    match fs::remove_file(part_path(target)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Der unfertige Download konnte nicht verworfen werden: {error}")),
    }
}

fn is_bundled(model: &ModelSpec) -> bool {
    model.url.is_empty()
}

fn whisper_models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("whisper-models");
    fs::create_dir_all(&directory).map_err(|e| format!("Transkriptionsordner konnte nicht erstellt werden: {e}"))?;
    Ok(directory)
}

fn whisper_spec(id: &str) -> Result<&'static ModelSpec, String> {
    WHISPER_MODELS
        .iter()
        .find(|model| model.id == id)
        .ok_or_else(|| "Unbekanntes Transkriptionsmodell.".into())
}

pub(crate) fn active_whisper_id(app: &AppHandle) -> String {
    app.path()
        .app_local_data_dir()
        .ok()
        .and_then(|directory| fs::read_to_string(directory.join(ACTIVE_WHISPER_FILE)).ok())
        .map(|value| value.trim().to_string())
        .filter(|value| whisper_spec(value).is_ok())
        .unwrap_or_else(|| BUNDLED_WHISPER_ID.to_string())
}

fn whisper_file_installed(directory: &std::path::Path, model: &ModelSpec) -> bool {
    fs::metadata(directory.join(model.file))
        .map(|meta| meta.len() >= model.min_bytes)
        .unwrap_or(false)
}

pub(crate) fn active_whisper_model_path(app: &AppHandle) -> Result<PathBuf, String> {
    let id = active_whisper_id(app);
    if let Ok(model) = whisper_spec(&id) {
        if !is_bundled(model) {
            let directory = whisper_models_dir(app)?;
            if whisper_file_installed(&directory, model) {
                return Ok(directory.join(model.file));
            }
        }
    }
    bundled_model_path(app)
}

fn whisper_model_list(app: &AppHandle) -> Result<Vec<TextModel>, String> {
    let directory = whisper_models_dir(app)?;
    let active = active_whisper_id(app);
    Ok(WHISPER_MODELS
        .iter()
        .map(|model| {
            let bundled = is_bundled(model);
            let path = if bundled {
                bundled_model_path(app).unwrap_or_default()
            } else {
                directory.join(model.file)
            };
            let installed_bytes = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            let partial_bytes = if bundled {
                0
            } else {
                fs::metadata(part_path(&directory.join(model.file)))
                    .map(|meta| meta.len())
                    .unwrap_or(0)
            };
            TextModel {
                id: model.id.into(),
                name: model.name.into(),
                description: model.description.into(),
                size_mb: model.size_mb,
                installed: installed_bytes >= model.min_bytes,
                active: active == model.id,
                installed_bytes,
                partial_bytes,
            }
        })
        .collect())
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn wifi_devices(hardware_ports: &str) -> Vec<String> {
    let mut is_wifi = false;
    let mut devices = Vec::new();
    for line in hardware_ports.lines() {
        let line = line.trim();
        if let Some(port) = line.strip_prefix("Hardware Port:") {
            is_wifi = matches!(port.trim(), "Wi-Fi" | "AirPort");
        } else if is_wifi {
            if let Some(device) = line.strip_prefix("Device:") {
                devices.push(device.trim().to_string());
                is_wifi = false;
            }
        }
    }
    devices
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn active_network_interface(status: &str) -> bool {
    status.lines().any(|line| line.trim() == "status: active")
        && status.lines().any(|line| line.trim_start().starts_with("inet "))
}

fn on_wifi() -> bool {
    #[cfg(target_os = "macos")]
    {
        let ports = match Command::new("/usr/sbin/networksetup")
            .arg("-listallhardwareports")
            .output()
        {
            Ok(output) => output,
            Err(_) => return false,
        };
        wifi_devices(&String::from_utf8_lossy(&ports.stdout))
            .iter()
            .any(|device| {
                Command::new("/sbin/ifconfig")
                    .arg(device)
                    .output()
                    .map(|output| active_network_interface(&String::from_utf8_lossy(&output.stdout)))
                    .unwrap_or(false)
            })
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

fn format_storage_size(bytes: u64) -> String {
    if bytes >= 1_000_000_000 {
        format!("{:.2} GB", bytes as f64 / 1_000_000_000.0)
    } else {
        format!("{} MB", bytes.div_ceil(1_000_000))
    }
}

fn check_required_disk_space(
    available_bytes: u64,
    expected_total_bytes: u64,
    existing_partial_bytes: u64,
) -> Result<(), String> {
    let remaining = expected_total_bytes.saturating_sub(existing_partial_bytes);
    let required = remaining.saturating_add(DISK_SPACE_SAFETY_MARGIN_BYTES);
    if available_bytes >= required {
        return Ok(());
    }
    Err(format!(
        "Nicht genügend freier Speicherplatz für den Modelldownload. Benötigt werden mindestens {}, verfügbar sind {}.",
        format_storage_size(required),
        format_storage_size(available_bytes),
    ))
}

#[cfg_attr(not(unix), allow(dead_code))]
fn parse_df_available_bytes(output: &str) -> Option<u64> {
    let line = output.lines().skip(1).find(|line| !line.trim().is_empty())?;
    let tokens: Vec<&str> = line.split_whitespace().collect();
    for index in 3..tokens.len() {
        let Some(percent) = tokens[index].strip_suffix('%') else {
            continue;
        };
        if percent.parse::<u32>().is_ok()
            && tokens[index - 3].parse::<u64>().is_ok()
            && tokens[index - 2].parse::<u64>().is_ok()
        {
            if let Ok(available_kb) = tokens[index - 1].parse::<u64>() {
                return available_kb.checked_mul(1024);
            }
        }
    }
    tokens.get(3)?.parse::<u64>().ok()?.checked_mul(1024)
}

#[cfg(unix)]
fn available_disk_space(path: &std::path::Path) -> Option<u64> {
    let output = Command::new("df").args(["-kP"]).arg(path).output().ok()?;
    if !output.status.success() {
        return None;
    }
    parse_df_available_bytes(&String::from_utf8_lossy(&output.stdout))
}

#[cfg(not(unix))]
fn available_disk_space(_path: &std::path::Path) -> Option<u64> {
    None
}

fn finalize_downloaded_model(
    temporary: &std::path::Path,
    target: &std::path::Path,
    expected: &str,
) -> Result<(), String> {
    if !verify_model_file(temporary, expected)? {
        let _ = fs::remove_file(temporary);
        return Err("Die Prüfsumme des Modells stimmt nicht. Die fehlerhafte Datei wurde entfernt.".into());
    }
    fs::rename(temporary, target).map_err(|e| format!("Modell konnte nicht aktiviert werden: {e}"))?;
    write_verification_marker(target, expected)
}

fn download_model_file(
    app: &AppHandle,
    downloads: &DownloadState,
    model: &ModelSpec,
    directory: &std::path::Path,
    wifi_only: bool,
) -> Result<(), String> {
    if is_bundled(model) {
        return Ok(());
    }
    let target = directory.join(model.file);
    let temporary = part_path(&target);
    let model_id = model.id.to_string();
    let _running = RunningDownload::start(&model_id);
    downloads
        .0
        .lock()
        .map_err(|_| "Downloadstatus konnte nicht gesperrt werden.")?
        .remove(&model_id);
    if fs::metadata(&target)
        .map(|meta| meta.len() >= model.min_bytes)
        .unwrap_or(false)
    {
        return Ok(());
    }
    let existing = fs::metadata(&temporary).map(|meta| meta.len()).unwrap_or(0);
    if wifi_only && !on_wifi() {
        return Err("Große Modelldownloads sind auf WLAN beschränkt. Verbinde dich mit einem WLAN oder deaktiviere die Einstellung.".into());
    }
    let expected_total_bytes = model.min_bytes.max(u64::from(model.size_mb) * 1_000_000);
    if let Some(available_bytes) = available_disk_space(directory) {
        check_required_disk_space(available_bytes, expected_total_bytes, existing)?;
    }
    let client = reqwest::blocking::Client::new();
    let mut request = client.get(model.url);
    if let Some(range) = resume_range_header(existing) {
        request = request.header(reqwest::header::RANGE, range);
    }
    let response = request
        .send()
        .map_err(|e| format!("Modelldownload konnte nicht gestartet werden: {e}"))?;
    // `min_bytes` is only a lower bound, so a partial file above it may still be incomplete.
    // The server answers 416 only once the partial file already contains the whole model.
    if existing > 0 && response.status() == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        return finalize_downloaded_model(&temporary, &target, model.sha256);
    }
    let mut response = response
        .error_for_status()
        .map_err(|e| format!("Modelldownload fehlgeschlagen: {e}"))?;
    let resumed = existing > 0 && response.status() == reqwest::StatusCode::PARTIAL_CONTENT;
    let downloaded_start = if resumed { existing } else { 0 };
    let total = response.content_length().map(|length| length + downloaded_start);
    let mut file = if resumed {
        fs::OpenOptions::new().append(true).open(&temporary)
    } else {
        fs::File::create(&temporary)
    }
    .map_err(|e| format!("Modell konnte nicht gespeichert werden: {e}"))?;
    let mut downloaded = downloaded_start;
    let mut last_emitted = 0;
    app.emit(
        "model-download-progress",
        DownloadProgress { model_id: model_id.clone(), downloaded_bytes: downloaded, total_bytes: total },
    )
    .map_err(|e| e.to_string())?;
    let mut buffer = [0u8; 262_144];
    loop {
        if downloads
            .0
            .lock()
            .map_err(|_| "Downloadstatus konnte nicht gesperrt werden.")?
            .contains(&model_id)
        {
            return Err("Modelldownload abgebrochen. Der bisherige Fortschritt bleibt zum Fortsetzen erhalten.".into());
        }
        let read = response
            .read(&mut buffer)
            .map_err(|e| format!("Modelldownload wurde unterbrochen: {e}"))?;
        if read == 0 {
            break;
        }
        file.write_all(&buffer[..read])
            .map_err(|e| format!("Modell konnte nicht gespeichert werden: {e}"))?;
        downloaded += read as u64;
        if downloaded - last_emitted >= 1_048_576 {
            last_emitted = downloaded;
            app.emit(
                "model-download-progress",
                DownloadProgress { model_id: model_id.clone(), downloaded_bytes: downloaded, total_bytes: total },
            )
            .map_err(|e| e.to_string())?;
        }
    }
    app.emit(
        "model-download-progress",
        DownloadProgress { model_id: model_id.clone(), downloaded_bytes: downloaded, total_bytes: total },
    )
    .map_err(|e| e.to_string())?;
    if downloaded < model.min_bytes || total.is_some_and(|total| downloaded < total) {
        return Err("Der Modelldownload ist unvollständig. Du kannst ihn später fortsetzen.".into());
    }
    finalize_downloaded_model(&temporary, &target, model.sha256)
}

pub(crate) fn active_text_model_path(app: &AppHandle) -> Result<PathBuf, String> {
    let id = active_model_id(app).ok_or("Bitte wähle zuerst ein lokales Schreibmodell.")?;
    let model = spec(&id)?;
    let directory = text_models_dir(app)?;
    if !model_is_installed(&directory, model) {
        return Err("Das aktive Schreibmodell ist nicht vollständig installiert.".into());
    }
    Ok(directory.join(model.file))
}

#[tauri::command]
pub(crate) fn list_text_models(app: AppHandle) -> Result<Vec<TextModel>, String> {
    model_list(&app)
}

#[tauri::command]
pub(crate) async fn download_text_model(
    app: AppHandle,
    downloads: State<'_, DownloadState>,
    model_id: String,
    wifi_only: Option<bool>,
) -> Result<Vec<TextModel>, String> {
    let state = downloads.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = DownloadState(state);
        let model = spec(&model_id)?;
        let directory = text_models_dir(&app)?;
        download_model_file(&app, &downloads, model, &directory, wifi_only.unwrap_or(true))?;
        fs::write(
            app.path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join(ACTIVE_MODEL_FILE),
            model.id,
        )
        .map_err(|e| format!("Modellauswahl konnte nicht gespeichert werden: {e}"))?;
        model_list(&app)
    })
    .await
    .map_err(|e| format!("Modelldownload-Task fehlgeschlagen: {e}"))?
}

#[tauri::command]
pub(crate) fn list_whisper_models(app: AppHandle) -> Result<Vec<TextModel>, String> {
    whisper_model_list(&app)
}

#[tauri::command]
pub(crate) async fn download_whisper_model(
    app: AppHandle,
    downloads: State<'_, DownloadState>,
    transcriptions: State<'_, TranscriptionState>,
    model_id: String,
    wifi_only: Option<bool>,
) -> Result<Vec<TextModel>, String> {
    let state = downloads.0.clone();
    let transcriptions = transcriptions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = DownloadState(state);
        let model = whisper_spec(&model_id)?;
        let directory = whisper_models_dir(&app)?;
        download_model_file(&app, &downloads, model, &directory, wifi_only.unwrap_or(true))?;
        fs::write(
            app.path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join(ACTIVE_WHISPER_FILE),
            model.id,
        )
        .map_err(|e| format!("Transkriptionsauswahl konnte nicht gespeichert werden: {e}"))?;
        stop_whisper_worker(&transcriptions);
        whisper_model_list(&app)
    })
    .await
    .map_err(|e| format!("Transkriptionsmodell-Download-Task fehlgeschlagen: {e}"))?
}

fn select_whisper_model_internal(app: AppHandle, model_id: String) -> Result<Vec<TextModel>, String> {
    let model = whisper_spec(&model_id)?;
    if is_bundled(model) {
        bundled_model_path(&app)?;
    } else {
        let directory = whisper_models_dir(&app)?;
        if !whisper_file_installed(&directory, model) {
            return Err("Dieses Transkriptionsmodell muss zuerst vollständig heruntergeladen werden.".into());
        }
        let path = directory.join(model.file);
        if !verify_model_file_once(&path, model.sha256)? {
            return Err(
                "Die Prüfsumme dieses Transkriptionsmodells stimmt nicht. Bitte lösche und lade es erneut herunter."
                    .into(),
            );
        }
    }
    fs::write(
        app.path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join(ACTIVE_WHISPER_FILE),
        model.id,
    )
    .map_err(|e| format!("Transkriptionsauswahl konnte nicht gespeichert werden: {e}"))?;
    whisper_model_list(&app)
}

#[tauri::command]
pub(crate) async fn select_whisper_model(
    app: AppHandle,
    transcriptions: State<'_, TranscriptionState>,
    model_id: String,
) -> Result<Vec<TextModel>, String> {
    let transcriptions = transcriptions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let list = select_whisper_model_internal(app, model_id)?;
        stop_whisper_worker(&transcriptions);
        Ok(list)
    })
    .await
    .map_err(|e| format!("Transkriptionsmodell-Aktivierung fehlgeschlagen: {e}"))?
}

#[tauri::command]
pub(crate) fn delete_whisper_model(
    app: AppHandle,
    downloads: State<DownloadState>,
    transcriptions: State<TranscriptionState>,
    model_id: String,
) -> Result<Vec<TextModel>, String> {
    let model = whisper_spec(&model_id)?;
    if is_bundled(model) {
        return Err("Das mitgelieferte Transkriptionsmodell kann nicht gelöscht werden.".into());
    }
    if active_whisper_id(&app) == model.id {
        return Err("Das aktive Transkriptionsmodell kann nicht gelöscht werden. Wähle zuerst ein anderes Profil.".into());
    }
    if downloads
        .0
        .lock()
        .map_err(|_| "Downloadstatus konnte nicht gesperrt werden.")?
        .contains(model.id)
    {
        return Err("Ein laufender Download kann nicht gelöscht werden. Brich ihn zuerst ab.".into());
    }
    let directory = whisper_models_dir(&app)?;
    let target = directory.join(model.file);
    stop_whisper_worker(transcriptions.inner());
    unless_download_running(&RUNNING_DOWNLOADS, model.id, || {
        let _ = fs::remove_file(&target);
        let _ = fs::remove_file(part_path(&target));
        let _ = fs::remove_file(verification_marker_path(&target));
        Ok(())
    })?;
    whisper_model_list(&app)
}

#[tauri::command]
pub(crate) fn cancel_text_model_download(
    downloads: State<DownloadState>,
    model_id: String,
) -> Result<(), String> {
    downloads
        .0
        .lock()
        .map_err(|_| "Downloadstatus konnte nicht gesperrt werden.")?
        .insert(model_id);
    Ok(())
}

#[tauri::command]
pub(crate) fn delete_text_model(
    app: AppHandle,
    downloads: State<DownloadState>,
    model_id: String,
) -> Result<Vec<TextModel>, String> {
    let model = spec(&model_id)?;
    let directory = text_models_dir(&app)?;
    if active_model_id(&app).as_deref() == Some(model.id) {
        return Err("Das aktive Modell kann nicht gelöscht werden. Aktiviere zuerst ein anderes Modell.".into());
    }
    if downloads
        .0
        .lock()
        .map_err(|_| "Downloadstatus konnte nicht gesperrt werden.")?
        .contains(model.id)
    {
        return Err("Ein laufender Download kann nicht gelöscht werden. Brich ihn zuerst ab.".into());
    }
    let target = directory.join(model.file);
    unless_download_running(&RUNNING_DOWNLOADS, model.id, || {
        let _ = fs::remove_file(&target);
        let _ = fs::remove_file(part_path(&target));
        let _ = fs::remove_file(verification_marker_path(&target));
        Ok(())
    })?;
    model_list(&app)
}

#[tauri::command]
pub(crate) fn discard_text_model_partial(app: AppHandle, model_id: String) -> Result<Vec<TextModel>, String> {
    let model = spec(&model_id)?;
    let target = text_models_dir(&app)?.join(model.file);
    unless_download_running(&RUNNING_DOWNLOADS, model.id, || discard_partial_file(&target))?;
    model_list(&app)
}

#[tauri::command]
pub(crate) fn discard_whisper_model_partial(app: AppHandle, model_id: String) -> Result<Vec<TextModel>, String> {
    let model = whisper_spec(&model_id)?;
    if is_bundled(model) {
        return whisper_model_list(&app);
    }
    let target = whisper_models_dir(&app)?.join(model.file);
    unless_download_running(&RUNNING_DOWNLOADS, model.id, || discard_partial_file(&target))?;
    whisper_model_list(&app)
}

fn select_text_model_internal(app: AppHandle, model_id: String) -> Result<Vec<TextModel>, String> {
    let emit_status = |phase: &'static str, message: &str| {
        let _ = app.emit(
            "model-activation-status",
            ActivationStatus { model_id: model_id.clone(), phase, message: message.into() },
        );
    };
    let result = (|| {
        let model = spec(&model_id)?;
        let directory = text_models_dir(&app)?;
        if !model_is_installed(&directory, model) {
            return Err("Dieses Modell muss zuerst vollständig heruntergeladen werden.".into());
        }
        let path = directory.join(model.file);
        if has_verification_marker(&path, model.sha256) {
            emit_status("activating", "Prüfsumme bereits bestätigt — Modell wird aktiviert …");
        } else {
            emit_status("verifying", "Prüfsumme wird berechnet (einmalig pro Modell) …");
            if !verify_model_file(&path, model.sha256)? {
                return Err("Die Prüfsumme dieses Modells stimmt nicht. Bitte lösche und lade es erneut herunter.".into());
            }
            write_verification_marker(&path, model.sha256)?;
            emit_status("activating", "Prüfsumme bestätigt — Modell wird aktiviert …");
        }
        fs::write(
            app.path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join(ACTIVE_MODEL_FILE),
            model.id,
        )
        .map_err(|e| format!("Modellauswahl konnte nicht gespeichert werden: {e}"))?;
        model_list(&app)
    })();
    match &result {
        Ok(_) => emit_status("activated", "Modell ist aktiv."),
        Err(message) => emit_status("error", message),
    }
    result
}

#[tauri::command]
pub(crate) async fn select_text_model(app: AppHandle, model_id: String) -> Result<Vec<TextModel>, String> {
    tauri::async_runtime::spawn_blocking(move || select_text_model_internal(app, model_id))
        .await
        .map_err(|e| format!("Modellaktivierung fehlgeschlagen: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wifi_hardware_ports_are_parsed_independently_of_default_route() {
        let ports = "Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: 00:00:00:00:00:00\n\nHardware Port: Thunderbolt Ethernet\nDevice: en5";
        assert_eq!(wifi_devices(ports), vec!["en0"]);
        assert!(wifi_devices("Hardware Port: Ethernet\nDevice: en0").is_empty());
        assert!(active_network_interface("inet 192.168.2.177 netmask 0xffffff00\nstatus: active"));
        assert!(!active_network_interface("status: inactive"));
        assert!(!active_network_interface("status: active"));
    }

    #[test]
    fn verification_marker_is_created_and_size_bound() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("test clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("voicely-verification-{unique}"));
        let path = directory.join("model.bin");
        fs::create_dir_all(&directory).expect("create test directory");
        fs::write(&path, b"abc").expect("write test model");
        let checksum = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

        assert!(verify_model_file_once(&path, checksum).expect("verify model"));
        assert!(has_verification_marker(&path, checksum));
        assert!(verify_model_file_once(&path, checksum).expect("reuse marker"));

        fs::write(&path, b"abcd").expect("resize test model");
        assert!(!has_verification_marker(&path, checksum));
        fs::remove_dir_all(&directory).expect("remove test directory");
    }

    #[test]
    fn resume_continues_at_the_partial_size_and_discard_removes_the_part_file() {
        assert_eq!(resume_range_header(0), None);
        assert_eq!(resume_range_header(400), Some("bytes=400-".to_string()));
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("test clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("voicely-discard-{unique}"));
        fs::create_dir_all(&directory).expect("create test directory");
        let target = directory.join("model.bin");
        fs::write(part_path(&target), vec![0u8; 400]).expect("write partial model");
        let running = Mutex::new(HashSet::from(["model".to_string()]));
        assert!(unless_download_running(&running, "model", || discard_partial_file(&target)).is_err());
        assert!(part_path(&target).exists());
        running.lock().unwrap().clear();
        unless_download_running(&running, "model", || discard_partial_file(&target)).expect("discard partial file");
        assert!(!part_path(&target).exists());
        discard_partial_file(&target).expect("discarding twice succeeds");
        fs::remove_dir_all(&directory).expect("remove test directory");
    }

    #[test]
    fn global_running_mark_blocks_discard_and_delete_until_the_download_ends() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("test clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("voicely-running-{unique}"));
        fs::create_dir_all(&directory).expect("create test directory");
        let target = directory.join("model.bin");
        fs::write(part_path(&target), b"partial").expect("write partial model");
        let id = "running-mark-test";
        let running = RunningDownload::start(id);
        assert!(unless_download_running(&RUNNING_DOWNLOADS, id, || discard_partial_file(&target)).is_err());
        assert!(part_path(&target).exists());
        drop(running);
        unless_download_running(&RUNNING_DOWNLOADS, id, || discard_partial_file(&target))
            .expect("discard after the download ended");
        assert!(!part_path(&target).exists());
        fs::remove_dir_all(&directory).expect("remove test directory");
    }

    #[test]
    fn downloaded_model_is_verified_before_finalization() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("test clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("voicely-download-{unique}"));
        let temporary = directory.join("model.bin.part");
        let target = directory.join("model.bin");
        fs::create_dir_all(&directory).expect("create test directory");
        fs::write(&temporary, b"abc").expect("write valid partial model");
        let checksum = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

        finalize_downloaded_model(&temporary, &target, checksum).expect("finalize valid model");
        assert!(target.is_file());
        assert!(has_verification_marker(&target, checksum));

        let invalid_temporary = directory.join("invalid.bin.part");
        let invalid_target = directory.join("invalid.bin");
        fs::write(&invalid_temporary, b"invalid").expect("write invalid partial model");
        assert!(finalize_downloaded_model(&invalid_temporary, &invalid_target, checksum).is_err());
        assert!(!invalid_temporary.exists());
        assert!(!invalid_target.exists());
        fs::remove_dir_all(&directory).expect("remove test directory");
    }

    #[test]
    fn disk_space_check_enforces_remaining_bytes_plus_safety_margin() {
        let total = 2_000_000_000;
        let required = total + DISK_SPACE_SAFETY_MARGIN_BYTES;

        assert!(check_required_disk_space(required, total, 0).is_ok());
        let error = check_required_disk_space(required - 1, total, 0)
            .expect_err("reject when available bytes are below remaining + margin");
        assert!(error.contains("Nicht genügend freier Speicherplatz"));
        assert!(error.contains("GB"));

        // Existing .part bytes reduce the remaining space needed.
        let partial = 1_500_000_000;
        let resumed_required = (total - partial) + DISK_SPACE_SAFETY_MARGIN_BYTES;
        assert!(check_required_disk_space(resumed_required, total, partial).is_ok());
        assert!(check_required_disk_space(resumed_required - 1, total, partial).is_err());

        // Partial file larger than or equal to expected total still requires the safety margin.
        assert!(check_required_disk_space(DISK_SPACE_SAFETY_MARGIN_BYTES, total, total + 100).is_ok());
        assert!(check_required_disk_space(DISK_SPACE_SAFETY_MARGIN_BYTES - 1, total, total + 100).is_err());
    }

    #[test]
    fn parse_df_available_bytes_handles_posix_linux_and_macos_output() {
        let linux = "Filesystem     1024-blocks    Used Available Capacity Mounted on\noverlay          102626232 8902012  88464956      10% /\n";
        assert_eq!(parse_df_available_bytes(linux), Some(88_464_956 * 1024));

        let macos_with_spaces = "Filesystem 1024-blocks Used Available Capacity Mounted on\n//user@nas/My Share 100000 20000 80000 20% /Volumes/My Share\n";
        assert_eq!(parse_df_available_bytes(macos_with_spaces), Some(80_000 * 1024));

        assert_eq!(parse_df_available_bytes("Filesystem 1024-blocks Used Available Capacity Mounted on\n"), None);
        assert_eq!(parse_df_available_bytes(""), None);
    }

    #[test]
    fn whisper_models_have_unique_ids_valid_checksums_and_sensible_size_bounds() {
        let mut ids = HashSet::new();
        let mut files = HashSet::new();
        let mut bundled_ids = Vec::new();

        for model in WHISPER_MODELS {
            assert!(ids.insert(model.id), "duplicate whisper model id: {}", model.id);
            assert!(files.insert(model.file), "duplicate whisper model file: {}", model.file);
            assert_eq!(
                model.sha256.len(),
                64,
                "invalid SHA-256 length for {}",
                model.id
            );
            assert!(
                model
                    .sha256
                    .bytes()
                    .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')),
                "non-lowercase-hex SHA-256 for {}",
                model.id
            );
            assert!(model.size_mb > 0, "size_mb must be positive for {}", model.id);
            assert!(model.min_bytes > 0, "min_bytes must be positive for {}", model.id);
            assert!(
                model.min_bytes <= u64::from(model.size_mb) * 1_000_000,
                "min_bytes exceeds size_mb for {}",
                model.id
            );
            if is_bundled(model) {
                bundled_ids.push(model.id);
            } else {
                assert!(
                    model.url.starts_with("https://"),
                    "downloadable model {} must use https URL",
                    model.id
                );
            }
        }

        assert_eq!(bundled_ids, vec![BUNDLED_WHISPER_ID]);
    }

    #[test]
    fn whisper_large_v3_turbo_q5_is_registered_as_optional_download() {
        let turbo = whisper_spec("whisper-large-v3-turbo-q5")
            .expect("whisper-large-v3-turbo-q5 should be registered");
        assert!(!is_bundled(turbo));
        assert_eq!(turbo.file, "ggml-large-v3-turbo-q5_0.bin");
        assert_eq!(turbo.size_mb, 574);
        assert_eq!(turbo.min_bytes, 570_000_000);
        assert_eq!(
            turbo.url,
            "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin"
        );
        assert_eq!(
            turbo.sha256,
            "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2"
        );
    }
}
