use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{collections::{HashMap, HashSet}, fs, io::{BufRead, BufReader, Read, Write}, path::PathBuf, process::{Command, Stdio}, sync::{mpsc::Sender, Arc, Mutex}, thread, time::{Duration, Instant}};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

mod correction_memory;
mod llm;
mod models;
mod overlay;
mod paste;
mod release_check;
mod tray;
mod whisper_prompt;

use correction_memory::MemoryConfig;
use llm::{llm_worker_path, spawn_worker, terminate_worker, unload_now, BenchmarkGuard, LlmWorkerState, WorkerEvent};
use models::{active_model_id, active_text_model_path, active_whisper_id, active_whisper_model_path, bundled_model_path, DownloadState, ACTIVE_MODEL_FILE, ACTIVE_WHISPER_FILE, LEGACY_BUNDLE_ID, RUNNING_DOWNLOADS};

#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
struct TranscriptionRequest { wav_base64: String, language: Option<String>, request_id: Option<String>, prompt: Option<String> }

/// One running Whisper worker. `cancelled` tells the waiting thread that the exit came from a user cancel.
struct RunningTranscription { child: Mutex<std::process::Child>, cancelled: std::sync::atomic::AtomicBool }

const WHISPER_IDLE_DEFAULT_MINUTES: u64 = 5;
const WHISPER_IDLE_CHOICES_MINUTES: [u64; 3] = [1, 5, 15];
const WHISPER_IDLE_TIMEOUT_SECS: u64 = WHISPER_IDLE_DEFAULT_MINUTES * 60;
static NEXT_WHISPER_REQUEST_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Returns the idle time for a user choice. Only the listed minute values are valid.
fn whisper_idle_timeout(minutes: u64) -> Option<Duration> {
    WHISPER_IDLE_CHOICES_MINUTES
        .contains(&minutes)
        .then(|| Duration::from_secs(minutes * 60))
}

fn apply_whisper_idle_minutes(state: &TranscriptionState, minutes: u64) -> Result<(), String> {
    let timeout = whisper_idle_timeout(minutes)
        .ok_or("Ungültige Leerlaufzeit für das Whisper-Modell.")?;
    state
        .idle_secs
        .store(timeout.as_secs(), std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

enum WhisperWorkerEvent {
    Result(TranscriptionResult),
    Error(String),
}

struct WhisperWorkerHandle {
    child: Mutex<std::process::Child>,
    stdin: Mutex<std::process::ChildStdin>,
    model_path: PathBuf,
    worker_path: PathBuf,
    last_used: Mutex<Instant>,
}

struct ActiveWhisperRequest {
    request_id: String,
    handle: Arc<WhisperWorkerHandle>,
    cancelled: Arc<std::sync::atomic::AtomicBool>,
    sender: Sender<WhisperWorkerEvent>,
}

/// Registry of running Whisper workers and the persistent Whisper worker session.
#[derive(Clone)]
pub(crate) struct TranscriptionState {
    running: Arc<Mutex<HashMap<String, Arc<RunningTranscription>>>>,
    cancelled_early: Arc<Mutex<std::collections::VecDeque<String>>>,
    worker: Arc<Mutex<Option<Arc<WhisperWorkerHandle>>>>,
    request_lock: Arc<Mutex<()>>,
    active_request: Arc<Mutex<Option<ActiveWhisperRequest>>>,
    idle_secs: Arc<std::sync::atomic::AtomicU64>,
}

impl Default for TranscriptionState {
    fn default() -> Self {
        Self {
            running: Default::default(),
            cancelled_early: Default::default(),
            worker: Default::default(),
            request_lock: Default::default(),
            active_request: Default::default(),
            idle_secs: Arc::new(std::sync::atomic::AtomicU64::new(WHISPER_IDLE_TIMEOUT_SECS)),
        }
    }
}

impl TranscriptionState {
    fn idle_timeout(&self) -> Duration {
        Duration::from_secs(self.idle_secs.load(std::sync::atomic::Ordering::SeqCst))
    }
}

/// A cancel can arrive while the request is still in flight to the worker start. Keep only a few such IDs; the oldest ID leaves first.
const MAX_EARLY_CANCELS: usize = 16;

const TRANSCRIPTION_CANCELLED: &str = "Transkription abgebrochen.";
const TRANSCRIPTION_TIMEOUT: &str = "Transkription überschritt das Zeitlimit. Der Whisper-Worker wurde beendet. Der Text bleibt unverändert.";
/// Fixed part of the transcription deadline, in seconds. It covers the model load and the worker start.
const TRANSCRIPTION_BASE_SECS: u64 = 30;
/// Audio rate that the WAV encoder of the app writes: 16 kHz, mono, 16 bit. Used when a header is unreadable.
const DEFAULT_WAV_BYTES_PER_SEC: u64 = 32_000;
/// Bounds for the byte rate from the WAV header. They keep a wrong header from giving a huge or a too short deadline.
const WAV_BYTES_PER_SEC_RANGE: std::ops::RangeInclusive<u64> = 8_000..=384_000;

/// Gives a transcription a deadline of 30 seconds plus 3 times the recording length.
/// The length comes from the WAV byte rate, with a fallback to the app's own encoding.
fn transcription_deadline(wav: &[u8]) -> Duration {
    let byte_rate = wav.get(28..32).and_then(|bytes| bytes.try_into().ok()).map(u32::from_le_bytes).filter(|rate| *rate > 0).map_or(DEFAULT_WAV_BYTES_PER_SEC, u64::from).clamp(*WAV_BYTES_PER_SEC_RANGE.start(), *WAV_BYTES_PER_SEC_RANGE.end());
    let audio_secs = (wav.len() as u64).saturating_sub(44) / byte_rate;
    Duration::from_secs(TRANSCRIPTION_BASE_SECS.saturating_add(audio_secs.saturating_mul(3)))
}

fn terminate_whisper_handle(handle: &Arc<WhisperWorkerHandle>) {
    let mut child = handle.child.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let _ = child.kill();
    let _ = child.wait();
}

fn clear_and_terminate_whisper_worker(state: &TranscriptionState, handle: &Arc<WhisperWorkerHandle>) {
    if let Ok(mut worker) = state.worker.lock() {
        if worker.as_ref().map(|current| Arc::ptr_eq(current, handle)).unwrap_or(false) {
            *worker = None;
        }
    }
    terminate_whisper_handle(handle);
}

/// Kills and reaps any active persistent Whisper worker so the next dictation spawns a fresh one.
pub(crate) fn stop_whisper_worker(state: &TranscriptionState) {
    let old = state.worker.lock().ok().and_then(|mut worker| worker.take());
    if let Some(handle) = old {
        terminate_whisper_handle(&handle);
    }
}

/// Ends the persistent Whisper worker when it stays idle for `timeout` and no request is active.
fn unload_whisper_if_idle(state: &TranscriptionState, handle: &Arc<WhisperWorkerHandle>, timeout: Duration) -> bool {
    let Ok(mut worker) = state.worker.lock() else { return false };
    if !worker.as_ref().map(|current| Arc::ptr_eq(current, handle)).unwrap_or(false) { return false; }
    let Ok(active_request) = state.active_request.lock() else { return false };
    if active_request.is_some() { return false; }
    let idle = handle.last_used.lock().map(|instant| instant.elapsed()).unwrap_or_default();
    if idle < timeout { return false; }
    *worker = None;
    drop(active_request);
    drop(worker);
    terminate_whisper_handle(handle);
    true
}

/// Ends the persistent Whisper worker immediately when it is idle.
/// Returns `Ok(true)` if an idle worker was unloaded, `Ok(false)` if no worker was loaded,
/// or `Err(...)` while a transcription is actively running.
fn unload_whisper_now(state: &TranscriptionState) -> Result<bool, String> {
    let running = state
        .running
        .lock()
        .map_err(|_| "Whisper-Status konnte nicht gesperrt werden.".to_string())?;
    if !running.is_empty() {
        return Err("Das Whisper-Modell arbeitet gerade und bleibt geladen.".into());
    }
    let mut worker = state
        .worker
        .lock()
        .map_err(|_| "Whisper-Status konnte nicht gesperrt werden.".to_string())?;
    let active_request = state
        .active_request
        .lock()
        .map_err(|_| "Whisper-Status konnte nicht gesperrt werden.".to_string())?;
    if active_request.is_some() {
        return Err("Das Whisper-Modell arbeitet gerade und bleibt geladen.".into());
    }
    let Some(handle) = worker.take() else {
        return Ok(false);
    };
    drop(active_request);
    drop(worker);
    drop(running);
    terminate_whisper_handle(&handle);
    Ok(true)
}

fn is_whisper_worker_loaded(state: &TranscriptionState) -> bool {
    state
        .worker
        .lock()
        .map(|worker| worker.is_some())
        .unwrap_or(false)
}

fn dispatch_whisper_line(active_request: &Mutex<Option<ActiveWhisperRequest>>, line: &str) {
    let value: serde_json::Value = match serde_json::from_str(line) { Ok(value) => value, Err(_) => return };
    let kind = value.get("type").and_then(|v| v.as_str()).unwrap_or("");
    if kind == "ready" { return; }
    let id = value.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let event = match kind {
        "result" => {
            let text = value.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let language = value.get("language").and_then(|v| v.as_str()).unwrap_or("de").to_string();
            WhisperWorkerEvent::Result(TranscriptionResult { text, language })
        }
        "error" => {
            let message = value.get("message").and_then(|v| v.as_str()).unwrap_or("Lokale Transkription fehlgeschlagen.").to_string();
            WhisperWorkerEvent::Error(message)
        }
        _ => return,
    };
    if let Ok(guard) = active_request.lock() {
        if let Some(active) = guard.as_ref() {
            if id.is_empty() || active.request_id == id {
                let _ = active.sender.send(event);
            }
        }
    }
}

struct ActiveWhisperRequestGuard<'a> {
    state: &'a TranscriptionState,
    request_id: String,
}

impl Drop for ActiveWhisperRequestGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.state.active_request.lock() {
            if active.as_ref().map(|entry| entry.request_id == self.request_id).unwrap_or(false) {
                *active = None;
            }
        }
    }
}

/// Runs a transcription against the persistent Whisper worker, spawning it on demand and reusing it across dictations.
/// Serializes requests one at a time, drains stderr concurrently from process start, and kills/reaps the worker on
/// cancel, timeout, or unexpected exit.
#[allow(clippy::too_many_arguments)]
fn transcribe_with_persistent_worker(
    state: &TranscriptionState,
    worker_path: &std::path::Path,
    model_path: &std::path::Path,
    audio_path: &std::path::Path,
    language: &str,
    prompt: Option<&str>,
    request_id: Option<&str>,
    deadline: Duration,
    on_stderr: impl Fn(&str) + Send + 'static,
    on_worker_loaded: impl Fn(bool) + Send + Sync + 'static,
) -> Result<TranscriptionResult, String> {
    let _request_guard = state.request_lock.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
    let started = Instant::now();
    let req_id = request_id
        .map(str::to_string)
        .unwrap_or_else(|| format!("whisper-req-{}", NEXT_WHISPER_REQUEST_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let (resp_tx, resp_rx) = std::sync::mpsc::channel();
    let mut resp_tx = Some(resp_tx);
    let cancelled = Arc::new(std::sync::atomic::AtomicBool::new(false));

    // Lock order: `cancelled_early` -> `worker` -> `active_request`.
    let (reused_handle, stale_worker) = {
        let mut early = state.cancelled_early.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
        if request_id.is_some() {
            let before = early.len();
            early.retain(|id| id != &req_id);
            if early.len() != before { return Err(TRANSCRIPTION_CANCELLED.into()); }
        }
        let mut worker_guard = state.worker.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
        let reused = if let Some(existing) = worker_guard.as_ref() {
            if existing.model_path == model_path && existing.worker_path == worker_path {
                let alive = existing.child.lock().map(|mut child| matches!(child.try_wait(), Ok(None))).unwrap_or(false);
                if alive { Some(existing.clone()) } else { None }
            } else {
                None
            }
        } else {
            None
        };
        let stale = if reused.is_none() { worker_guard.take() } else { None };
        if let Some(handle) = &reused {
            let mut active_guard = state.active_request.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
            *active_guard = Some(ActiveWhisperRequest {
                request_id: req_id.clone(),
                handle: handle.clone(),
                cancelled: cancelled.clone(),
                sender: resp_tx.take().expect("whisper response sender"),
            });
            if let Ok(mut last_used) = handle.last_used.lock() { *last_used = Instant::now(); }
        }
        (reused, stale)
    };

    if let Some(old) = stale_worker {
        terminate_whisper_handle(&old);
    }

    let _active_guard = ActiveWhisperRequestGuard { state, request_id: req_id.clone() };

    let handle = if let Some(existing) = reused_handle {
        existing
    } else {
        let model_str = model_path.to_str().ok_or("Ungültiger Modellpfad")?;
        let mut child = Command::new(worker_path)
            .args([model_str, "--serve"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Integrierter Whisper-Worker konnte nicht gestartet werden: {e}"))?;
        let stdin = child.stdin.take().ok_or("Whisper-Worker-Eingabe konnte nicht geöffnet werden.")?;
        let stdout = child.stdout.take().ok_or("Whisper-Worker-Ausgabe konnte nicht geöffnet werden.")?;
        let stderr = child.stderr.take().ok_or("Whisper-Worker-Fehlerausgabe konnte nicht geöffnet werden.")?;

        // Drain stderr concurrently from process start so native diagnostics never deadlock the pipe.
        let stderr_buffer = Arc::new(Mutex::new(String::new()));
        let stderr_thread = {
            let stderr_buffer = stderr_buffer.clone();
            let mut stderr = stderr;
            thread::spawn(move || {
                let mut buffer = String::new();
                let _ = stderr.read_to_string(&mut buffer);
                if let Ok(mut shared) = stderr_buffer.lock() { *shared = buffer.clone(); }
                if !buffer.trim().is_empty() { on_stderr(&buffer); }
            })
        };

        let handle = Arc::new(WhisperWorkerHandle {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            model_path: model_path.to_path_buf(),
            worker_path: worker_path.to_path_buf(),
            last_used: Mutex::new(Instant::now()),
        });

        // Register `active_request` under `cancelled_early` -> `active_request` so a cancel during model load kills immediately.
        {
            let mut early = state.cancelled_early.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
            if request_id.is_some() {
                let before = early.len();
                early.retain(|id| id != &req_id);
                if early.len() != before {
                    drop(early);
                    terminate_whisper_handle(&handle);
                    return Err(TRANSCRIPTION_CANCELLED.into());
                }
            }
            let mut active_guard = state.active_request.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
            *active_guard = Some(ActiveWhisperRequest {
                request_id: req_id.clone(),
                handle: handle.clone(),
                cancelled: cancelled.clone(),
                sender: resp_tx.take().expect("whisper response sender"),
            });
        }

        let on_worker_loaded = Arc::new(on_worker_loaded);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
        {
            let active_request = state.active_request.clone();
            let worker = state.worker.clone();
            let handle = handle.clone();
            let on_worker_loaded = on_worker_loaded.clone();
            thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = String::new();
                let mut ready_tx = Some(ready_tx);
                loop {
                    line.clear();
                    let read = match reader.read_line(&mut line) { Ok(read) => read, Err(_) => break };
                    if read == 0 { break; }
                    let trimmed = line.trim();
                    if trimmed.is_empty() { continue; }
                    if let Some(tx) = ready_tx.take() {
                        if let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) {
                            match value.get("type").and_then(|v| v.as_str()).unwrap_or("") {
                                "ready" => { let _ = tx.send(Ok(())); continue; }
                                "error" => {
                                    let message = value.get("message").and_then(|v| v.as_str()).unwrap_or("Der lokale Whisper-Worker konnte nicht initialisiert werden.").to_string();
                                    let _ = tx.send(Err(message));
                                    break;
                                }
                                _ => {
                                    // Put tx back if a non-protocol line appeared before ready.
                                    ready_tx = Some(tx);
                                    continue;
                                }
                            }
                        } else {
                            ready_tx = Some(tx);
                            continue;
                        }
                    }
                    dispatch_whisper_line(&active_request, trimmed);
                }
                if let Ok(guard) = active_request.lock() {
                    if let Some(active) = guard.as_ref() {
                        if Arc::ptr_eq(&active.handle, &handle) {
                            let _ = active.sender.send(WhisperWorkerEvent::Error("Der lokale Whisper-Worker wurde unerwartet beendet.".into()));
                        }
                    }
                }
                let is_empty = if let Ok(mut guard) = worker.lock() {
                    if guard.as_ref().map(|current| Arc::ptr_eq(current, &handle)).unwrap_or(false) {
                        *guard = None;
                    }
                    guard.is_none()
                } else {
                    false
                };
                if is_empty {
                    on_worker_loaded(false);
                }
            });
        }

        let ready_wait = deadline.saturating_sub(started.elapsed());
        match ready_rx.recv_timeout(ready_wait) {
            Ok(Ok(())) => {}
            Ok(Err(message)) => {
                terminate_whisper_handle(&handle);
                if cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
                return Err(message);
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                terminate_whisper_handle(&handle);
                if cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
                return Err(TRANSCRIPTION_TIMEOUT.into());
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                terminate_whisper_handle(&handle);
                let _ = stderr_thread.join();
                if cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
                let error = stderr_buffer.lock().map(|value| value.clone()).unwrap_or_default();
                return Err(if error.trim().is_empty() {
                    "Der lokale Whisper-Worker konnte nicht initialisiert werden.".into()
                } else {
                    error.trim().into()
                });
            }
        }

        if cancelled.load(std::sync::atomic::Ordering::SeqCst) {
            terminate_whisper_handle(&handle);
            return Err(TRANSCRIPTION_CANCELLED.into());
        }

        if let Ok(mut worker_guard) = state.worker.lock() {
            *worker_guard = Some(handle.clone());
        }
        on_worker_loaded(true);
        {
            let state = state.clone();
            let handle = handle.clone();
            let on_worker_loaded = on_worker_loaded.clone();
            thread::spawn(move || loop {
                let timeout = state.idle_timeout();
                let sleep_for = timeout.min(Duration::from_secs(30)).max(Duration::from_millis(25));
                thread::sleep(sleep_for);
                let still_active = state.worker.lock()
                    .map(|guard| guard.as_ref().map(|current| Arc::ptr_eq(current, &handle)).unwrap_or(false))
                    .unwrap_or(false);
                if !still_active { break; }
                if unload_whisper_if_idle(&state, &handle, state.idle_timeout()) {
                    on_worker_loaded(false);
                    break;
                }
            });
        }
        handle
    };

    if cancelled.load(std::sync::atomic::Ordering::SeqCst) {
        clear_and_terminate_whisper_worker(state, &handle);
        return Err(TRANSCRIPTION_CANCELLED.into());
    }

    let audio_str = audio_path.to_str().ok_or("Ungültiger Audiopfad")?;
    let cleaned_prompt = whisper_prompt::sanitize(prompt);
    let payload = serde_json::json!({
        "type": "transcribe",
        "id": req_id,
        "audio_path": audio_str,
        "language": language,
        "prompt": cleaned_prompt,
    });
    let sent = handle.stdin.lock()
        .map_err(|_| "Whisper-Worker-Eingabe konnte nicht gesperrt werden.".to_string())
        .and_then(|mut stdin| {
            writeln!(stdin, "{payload}")
                .and_then(|_| stdin.flush())
                .map_err(|e| format!("Anfrage an den lokalen Whisper-Worker fehlgeschlagen: {e}"))
        });
    if let Err(error) = sent {
        clear_and_terminate_whisper_worker(state, &handle);
        if cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
        return Err(error);
    }

    let remaining = deadline.saturating_sub(started.elapsed());
    match resp_rx.recv_timeout(remaining) {
        Ok(WhisperWorkerEvent::Result(result)) => {
            if cancelled.load(std::sync::atomic::Ordering::SeqCst) {
                clear_and_terminate_whisper_worker(state, &handle);
                return Err(TRANSCRIPTION_CANCELLED.into());
            }
            if let Ok(mut last_used) = handle.last_used.lock() { *last_used = Instant::now(); }
            if result.text.trim().is_empty() { return Err("Whisper hat keinen Text erkannt.".into()); }
            Ok(result)
        }
        Ok(WhisperWorkerEvent::Error(message)) => {
            if cancelled.load(std::sync::atomic::Ordering::SeqCst) {
                clear_and_terminate_whisper_worker(state, &handle);
                return Err(TRANSCRIPTION_CANCELLED.into());
            }
            let exited = handle.child.lock().map(|mut child| !matches!(child.try_wait(), Ok(None))).unwrap_or(true);
            if exited {
                clear_and_terminate_whisper_worker(state, &handle);
            } else if let Ok(mut last_used) = handle.last_used.lock() {
                *last_used = Instant::now();
            }
            Err(message)
        }
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
            clear_and_terminate_whisper_worker(state, &handle);
            if cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
            Err(TRANSCRIPTION_TIMEOUT.into())
        }
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
            clear_and_terminate_whisper_worker(state, &handle);
            if cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
            Err("Verbindung zum lokalen Whisper-Worker wurde unterbrochen.".into())
        }
    }
}

/// Kills the Whisper worker of one request. Returns false when no such worker runs, for example after it finished.
fn kill_transcription(state: &TranscriptionState, request_id: &str) -> Result<bool, String> {
    // Lock order: `cancelled_early` first, then `running`, then `active_request`.
    let mut early = state.cancelled_early.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
    let entry = state.running.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?.get(request_id).cloned();
    if let Some(entry) = entry {
        drop(early);
        entry.cancelled.store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = entry.child.lock().map_err(|_| "Whisper-Worker konnte nicht gesperrt werden.")?.kill();
        return Ok(true);
    }
    let persistent = state.active_request.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?
        .as_ref()
        .filter(|active| active.request_id == request_id)
        .map(|active| (active.handle.clone(), active.cancelled.clone()));
    if let Some((handle, cancelled)) = persistent {
        drop(early);
        cancelled.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Ok(mut worker) = state.worker.lock() {
            if worker.as_ref().map(|current| Arc::ptr_eq(current, &handle)).unwrap_or(false) {
                *worker = None;
            }
        }
        let _ = handle.child.lock().map_err(|_| "Whisper-Worker konnte nicht gesperrt werden.")?.kill();
        return Ok(true);
    }
    // Remember the cancel, so `run_cancellable` or persistent worker start stops the worker of this request as soon as it exists.
    if early.len() >= MAX_EARLY_CANCELS { early.pop_front(); }
    early.push_back(request_id.to_string());
    Ok(false)
}

/// Registers a started worker. A cancel that arrived between the worker start and this registration kills the worker now.
#[cfg(test)]
fn register_running(state: &TranscriptionState, request_id: &str, entry: &Arc<RunningTranscription>) -> Result<(), String> {
    match state.running.lock() {
        Ok(mut running) => { running.insert(request_id.to_string(), entry.clone()); }
        Err(_) => { if let Ok(mut child) = entry.child.lock() { let _ = child.kill(); let _ = child.wait(); } return Err("Whisper-Status konnte nicht gesperrt werden.".into()); }
    }
    if take_early_cancel(state, request_id).unwrap_or(false) {
        entry.cancelled.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Ok(mut child) = entry.child.lock() { let _ = child.kill(); }
    }
    Ok(())
}

/// Removes and reports a cancel that arrived before the request had a running worker.
#[cfg(test)]
fn take_early_cancel(state: &TranscriptionState, request_id: &str) -> Result<bool, String> {
    let mut early = state.cancelled_early.lock().map_err(|_| "Whisper-Status konnte nicht gesperrt werden.")?;
    let before = early.len();
    early.retain(|id| id != request_id);
    Ok(early.len() != before)
}

/// Runs a worker process and returns its output. stdout and stderr drain concurrently from the start, so a chatty
/// worker cannot block on a full pipe. A request ID makes the run cancellable through `kill_transcription`.
/// The worker is killed and reaped when `deadline` passes, so a hung worker cannot keep the dictation in processing state.
/// The optional vocabulary prompt comes from private data, so it goes through the worker's stdin and never through its arguments.
#[cfg(test)]
fn run_cancellable(state: &TranscriptionState, request_id: Option<&str>, prompt: Option<&str>, deadline: Duration, mut command: Command) -> Result<std::process::Output, String> {
    // A cancel that arrived before the worker started prevents the start.
    if let Some(id) = request_id { if take_early_cancel(state, id)? { return Err(TRANSCRIPTION_CANCELLED.into()); } }
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|e| format!("Integrierter Whisper-Worker konnte nicht gestartet werden: {e}"))?;
    // Write and close stdin right away, so the worker reads to the end of its input. A failed write means the worker
    // already exited; its exit status reports that. A prompt of at most 1000 characters never fills the pipe buffer.
    if let Some(mut stdin) = child.stdin.take() {
        if let Some(prompt) = whisper_prompt::sanitize(prompt) { let _ = stdin.write_all(prompt.as_bytes()); }
    }
    let (mut out, mut err) = (child.stdout.take(), child.stderr.take());
    let out_thread = thread::spawn(move || { let mut buffer = Vec::new(); if let Some(pipe) = out.as_mut() { let _ = pipe.read_to_end(&mut buffer); } buffer });
    let err_thread = thread::spawn(move || { let mut buffer = Vec::new(); if let Some(pipe) = err.as_mut() { let _ = pipe.read_to_end(&mut buffer); } buffer });
    let entry = Arc::new(RunningTranscription { child: Mutex::new(child), cancelled: std::sync::atomic::AtomicBool::new(false) });
    if let Some(id) = request_id { register_running(state, id, &entry)?; }
    let started = Instant::now();
    let status = loop {
        // Leave the loop on every error, so the registry entry and the output threads are always cleaned up.
        match entry.child.lock() {
            Ok(mut child) => match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Ok(None) => {}
                Err(error) => break Err(format!("Whisper-Worker konnte nicht überwacht werden: {error}")),
            },
            Err(_) => break Err("Whisper-Worker konnte nicht gesperrt werden.".to_string()),
        }
        if started.elapsed() >= deadline { break Err(TRANSCRIPTION_TIMEOUT.to_string()); }
        thread::sleep(Duration::from_millis(25));
    };
    // After a wait error or a timeout the worker can still run. Kill and reap it, so the reader threads below reach end of file.
    if status.is_err() { let mut child = entry.child.lock().unwrap_or_else(|poisoned| poisoned.into_inner()); let _ = child.kill(); let _ = child.wait(); }
    // Always unregister, including after a cancel or a wait error.
    if let Some(id) = request_id { if let Ok(mut running) = state.running.lock() { running.remove(id); } }
    let (stdout, stderr) = (out_thread.join().unwrap_or_default(), err_thread.join().unwrap_or_default());
    if entry.cancelled.load(std::sync::atomic::Ordering::SeqCst) { return Err(TRANSCRIPTION_CANCELLED.into()); }
    Ok(std::process::Output { status: status?, stdout, stderr })
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)] #[serde(rename_all = "camelCase")]
struct TranscriptionResult { text: String, language: String }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
struct EngineStatus { ready: bool, message: String }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
struct SystemStatus { whisper_ready: bool, whisper_worker_ready: bool, llm_worker_ready: bool, active_model_ready: bool, accessibility_granted: bool }
#[derive(Clone, Serialize)]
struct NativeShortcutEvent { shortcut: String, state: &'static str }

pub(crate) fn append_diagnostic_log(app: &AppHandle, message: &str) {
    if message.trim().is_empty() { return; }
    if let Ok(cache) = app.path().app_cache_dir() { let _ = fs::create_dir_all(&cache); let path = cache.join("diagnostics.log"); if fs::metadata(&path).map(|meta| meta.len() > 1_048_576).unwrap_or(false) { let _ = fs::write(&path, "[Log rotiert: vorherige Einträge wurden aus Datenschutzgründen entfernt]\n"); } let _ = fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut file| writeln!(file, "{}\n{}", chrono::Local::now().format("[%Y-%m-%d %H:%M:%S]"), message.trim())); }
}
#[tauri::command]
fn read_diagnostic_log(app: AppHandle) -> String { app.path().app_cache_dir().ok().and_then(|cache| fs::read_to_string(cache.join("diagnostics.log")).ok()).unwrap_or_else(|| "Noch keine lokalen Diagnoseeinträge.".into()) }
#[tauri::command]
fn log_diagnostic(app: AppHandle, message: String) { append_diagnostic_log(&app, &message); }
fn is_path_boundary(c: char) -> bool {
    c == '/' || c.is_whitespace() || matches!(c, '"' | '\'' | ')' | ']' | '}' | ',' | ';' | ':')
}
fn redact_exact_prefix(input: &str, prefix: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(pos) = rest.find(prefix) {
        result.push_str(&rest[..pos]);
        let after = &rest[pos + prefix.len()..];
        if after.chars().next().is_none_or(is_path_boundary) {
            result.push('~');
        } else {
            result.push_str(prefix);
        }
        rest = after;
    }
    result.push_str(rest);
    result
}
fn redact_user_prefix(input: &str, prefix: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(pos) = rest.find(prefix) {
        result.push_str(&rest[..pos]);
        let after = &rest[pos + prefix.len()..];
        let user_len = after.find(is_path_boundary).unwrap_or(after.len());
        if user_len == 0 {
            result.push_str(prefix);
            rest = after;
        } else {
            result.push('~');
            rest = &after[user_len..];
        }
    }
    result.push_str(rest);
    result
}
// Strips home-directory paths and `/Users/<name>/` or `/home/<name>/` segments so exported diagnostics omit local usernames.
fn redact_diagnostic_paths(text: &str, home_dir: Option<&str>) -> String {
    let mut out = text.to_string();
    if let Some(home) = home_dir {
        let trimmed = home.trim_end_matches('/');
        if !trimmed.is_empty() {
            out = redact_exact_prefix(&out, trimmed);
        }
    }
    out = redact_user_prefix(&out, "/Users/");
    redact_user_prefix(&out, "/home/")
}
// Combines non-sensitive environment metadata with the redacted diagnostic log. Never includes transcripts or home usernames.
fn format_diagnostic_bundle(
    app_version: &str,
    active_whisper: &str,
    active_text_model: Option<&str>,
    readiness: &[(&str, bool)],
    log_text: &str,
    home_dir: Option<&str>,
) -> String {
    let mut out = format!(
        "Voicely Local Diagnosepaket\nApp-Version: {app_version}\nArchitektur: {}\nAktives Whisper-Modell: {active_whisper}\nAktives Schreibmodell: {}\n\nSystemstatus:\n",
        std::env::consts::ARCH,
        active_text_model.unwrap_or("keines"),
    );
    for (label, ready) in readiness {
        out.push_str(&format!("- {label}: {ready}\n"));
    }
    out.push_str("\nDiagnoseprotokoll (Pfade anonymisiert):\n");
    out.push_str(&redact_diagnostic_paths(log_text, home_dir));
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out
}
// Builds a redacted local diagnostic bundle and saves it to a user-selected `.txt` file via native dialog.
// Returns false when the user cancels.
#[tauri::command]
async fn export_diagnostic_bundle(app: AppHandle) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let app_version = app.package_info().version.to_string();
        let active_whisper = active_whisper_id(&app);
        let active_text_model = active_model_id(&app);
        let status = get_system_status(app.clone());
        let readiness = [
            ("whisper_ready", status.whisper_ready),
            ("whisper_worker_ready", status.whisper_worker_ready),
            ("llm_worker_ready", status.llm_worker_ready),
            ("active_model_ready", status.active_model_ready),
            ("accessibility_granted", status.accessibility_granted),
        ];
        let log_text = read_diagnostic_log(app.clone());
        let home_dir = std::env::var("HOME").ok();
        let content = format_diagnostic_bundle(
            &app_version,
            &active_whisper,
            active_text_model.as_deref(),
            &readiness,
            &log_text,
            home_dir.as_deref(),
        );
        let picked = app.dialog().file()
            .set_file_name("voicely-diagnose.txt")
            .add_filter("Text", &["txt"])
            .blocking_save_file();
        let Some(path) = picked else { return Ok(false) };
        let target = history_export_target(path.into_path().map_err(|e| e.to_string())?, "txt");
        write_export_atomically(&target, &content)?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}
// Check the export format and the size. The format selects the file extension.
fn history_export_extension(format: &str, content_len: usize) -> Result<&'static str, String> {
    if content_len > 10 * 1024 * 1024 { return Err("Der Export ist zu groß.".into()); }
    match format { "markdown" => Ok("md"), "json" => Ok("json"), _ => Err("Unbekanntes Exportformat.".into()) }
}
// Add the format extension only when the picked name has no extension, so the dialog confirmation covers the written file.
fn history_export_target(mut picked: std::path::PathBuf, extension: &str) -> std::path::PathBuf {
    if picked.extension().is_none() { picked.as_mut_os_string().push(format!(".{extension}")); }
    picked
}
// Write through a new temporary file in the same directory, so a failed write never truncates an existing file.
fn write_export_atomically(target: &std::path::Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    if fs::symlink_metadata(target).map(|m| m.file_type().is_symlink()).unwrap_or(false) { return Err("Der Export schreibt nicht in einen Symlink.".into()); }
    let mut temp = target.as_os_str().to_owned();
    temp.push(".part");
    let temp = std::path::PathBuf::from(temp);
    let _ = fs::remove_file(&temp);
    let result = fs::OpenOptions::new().write(true).create_new(true).open(&temp)
        .and_then(|mut file| { file.write_all(content.as_bytes())?; file.sync_all() })
        .and_then(|_| fs::rename(&temp, target));
    if result.is_err() { let _ = fs::remove_file(&temp); }
    result.map_err(|e| e.to_string())
}
// The save dialog runs in Rust, so the WebView never chooses the target path. Returns false when the user cancels.
#[tauri::command]
async fn export_history_file(app: AppHandle, content: String, format: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let extension = history_export_extension(&format, content.len())?;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file()
            .set_file_name(format!("voicely-verlauf.{extension}"))
            .add_filter(if extension == "json" { "JSON" } else { "Markdown" }, &[extension])
            .blocking_save_file();
        let Some(path) = picked else { return Ok(false) };
        let target = history_export_target(path.into_path().map_err(|e| e.to_string())?, extension);
        write_export_atomically(&target, &content)?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}
// The settings export reuses the atomic write. Rust opens the dialog, so the WebView never chooses the path.
#[tauri::command]
async fn export_settings_file(app: AppHandle, content: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let extension = history_export_extension("json", content.len())?;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file()
            .set_file_name("voicely-einstellungen.json")
            .add_filter("JSON", &[extension])
            .blocking_save_file();
        let Some(path) = picked else { return Ok(false) };
        let target = history_export_target(path.into_path().map_err(|e| e.to_string())?, extension);
        write_export_atomically(&target, &content)?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}
// Read a picked settings file. The size cap applies before the read, so a large file never fills the memory.
fn read_settings_import(path: &std::path::Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() { return Err("Die Auswahl ist keine Datei.".into()); }
    if meta.len() > 1024 * 1024 { return Err("Die Datei ist zu groß.".into()); }
    // The read stops at the cap even when the file grows after the size check.
    use std::io::Read;
    let mut text = String::new();
    fs::File::open(path).map_err(|e| e.to_string())?.take(1024 * 1024 + 1).read_to_string(&mut text)
        .map_err(|_| "Die Datei ist kein lesbarer Text.".to_string())?;
    if text.len() > 1024 * 1024 { return Err("Die Datei ist zu groß.".into()); }
    Ok(text)
}
// Returns None when the user cancels the dialog. The frontend validates the content with a schema check.
#[tauri::command]
async fn import_settings_file(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file().add_filter("JSON", &["json"]).blocking_pick_file();
        let Some(path) = picked else { return Ok(None) };
        read_settings_import(&path.into_path().map_err(|e| e.to_string())?).map(Some)
    }).await.map_err(|e| e.to_string())?
}
// The dictionary export reuses the atomic write. Rust opens the dialog, so the WebView never chooses the path.
#[tauri::command]
async fn export_dictionary_file(app: AppHandle, content: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    if content.len() > 1024 * 1024 { return Err("Der Export ist zu groß.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file()
            .set_file_name("voicely-woerterbuch.txt")
            .add_filter("Text", &["txt"])
            .blocking_save_file();
        let Some(path) = picked else { return Ok(false) };
        let target = history_export_target(path.into_path().map_err(|e| e.to_string())?, "txt");
        write_export_atomically(&target, &content)?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}
// Returns None when the user cancels the dialog. The frontend validates and merges the imported lines.
#[tauri::command]
async fn import_dictionary_file(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file().add_filter("Text", &["txt"]).blocking_pick_file();
        let Some(path) = picked else { return Ok(None) };
        read_settings_import(&path.into_path().map_err(|e| e.to_string())?).map(Some)
    }).await.map_err(|e| e.to_string())?
}

/// Maximum WAV file size accepted for local file transcription (100 MB).
const MAX_WAV_FILE_BYTES: usize = 100 * 1024 * 1024;
const TARGET_WAV_SAMPLE_RATE: u32 = 16_000;
const MIN_WAV_SAMPLE_RATE: u32 = 8_000;
const MAX_WAV_SAMPLE_RATE: u32 = 48_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedWavFile {
    wav_base64: String,
    duration_seconds: f64,
    file_name: String,
}

struct ParsedWav<'a> {
    channels: u16,
    sample_rate: u32,
    pcm_bytes: &'a [u8],
}

impl ParsedWav<'_> {
    fn frame_count(&self) -> usize {
        self.pcm_bytes.len() / (usize::from(self.channels) * 2)
    }

    fn duration_seconds(&self) -> f64 {
        self.frame_count() as f64 / f64::from(self.sample_rate)
    }
}

/// Validates a 16-bit PCM WAV buffer (mono or stereo, 8 kHz to 48 kHz) against `max_bytes`
/// and returns its parsed format and raw PCM slice.
fn parse_wav_bytes<'a>(data: &'a [u8], max_bytes: usize) -> Result<ParsedWav<'a>, String> {
    if data.len() > max_bytes {
        if max_bytes >= 1024 * 1024 {
            return Err(format!("Die WAV-Datei ist zu groß (maximal {} MB).", max_bytes / (1024 * 1024)));
        }
        return Err("Die WAV-Datei ist zu groß.".into());
    }
    if data.len() < 44 || &data[0..4] != b"RIFF" || &data[8..12] != b"WAVE" {
        return Err("Die Datei ist keine gültige WAV-Datei.".into());
    }
    let mut index = 12_usize;
    let mut format = None;
    let mut pcm_bytes = None;
    while index + 8 <= data.len() {
        let id = &data[index..index + 4];
        let length = u32::from_le_bytes(data[index + 4..index + 8].try_into().unwrap()) as usize;
        index += 8;
        let Some(chunk_end) = index.checked_add(length) else {
            return Err("Beschädigte WAV-Datei.".into());
        };
        if chunk_end > data.len() {
            return Err("Beschädigte WAV-Datei.".into());
        }
        if id == b"fmt " && length >= 16 {
            let encoding = u16::from_le_bytes(data[index..index + 2].try_into().unwrap());
            let channels = u16::from_le_bytes(data[index + 2..index + 4].try_into().unwrap());
            let sample_rate = u32::from_le_bytes(data[index + 4..index + 8].try_into().unwrap());
            let bits_per_sample = u16::from_le_bytes(data[index + 14..index + 16].try_into().unwrap());
            format = Some((encoding, channels, sample_rate, bits_per_sample));
        }
        if id == b"data" {
            pcm_bytes = Some(&data[index..chunk_end]);
        }
        let Some(next) = chunk_end.checked_add(length % 2) else {
            return Err("Beschädigte WAV-Datei.".into());
        };
        index = next;
    }
    let (encoding, channels, sample_rate, bits_per_sample) = format.ok_or("WAV-Formatinformationen fehlen.")?;
    if encoding != 1 || bits_per_sample != 16 {
        return Err("Erwartet wird eine 16-Bit-PCM-WAV-Datei.".into());
    }
    if channels != 1 && channels != 2 {
        return Err("Erwartet wird eine Mono- oder Stereo-WAV-Datei (1 oder 2 Kanäle).".into());
    }
    if !(MIN_WAV_SAMPLE_RATE..=MAX_WAV_SAMPLE_RATE).contains(&sample_rate) {
        return Err("Unterstützt werden Abtastraten zwischen 8 kHz und 48 kHz.".into());
    }
    let pcm_bytes = pcm_bytes.ok_or("WAV-Audiodaten fehlen.")?;
    let frame_size = usize::from(channels) * 2;
    if pcm_bytes.len() < frame_size {
        return Err("Die WAV-Datei enthält keine Audiodaten.".into());
    }
    Ok(ParsedWav { channels, sample_rate, pcm_bytes })
}

/// Validates a 16-bit PCM WAV buffer (mono or stereo, 8 kHz to 48 kHz) against `max_bytes`
/// and returns its audio duration in seconds.
#[cfg(test)]
fn validate_wav_bytes(data: &[u8], max_bytes: usize) -> Result<f64, String> {
    parse_wav_bytes(data, max_bytes).map(|parsed| parsed.duration_seconds())
}

/// Decodes 16-bit LE PCM samples into mono, averaging stereo channels per frame.
fn decode_pcm16_to_mono(pcm_bytes: &[u8], channels: u16) -> Vec<i16> {
    if channels == 2 {
        pcm_bytes
            .chunks_exact(4)
            .map(|frame| {
                let left = i16::from_le_bytes([frame[0], frame[1]]);
                let right = i16::from_le_bytes([frame[2], frame[3]]);
                ((i32::from(left) + i32::from(right)) / 2) as i16
            })
            .collect()
    } else {
        pcm_bytes
            .chunks_exact(2)
            .map(|frame| i16::from_le_bytes([frame[0], frame[1]]))
            .collect()
    }
}

/// Linearly resamples mono 16-bit PCM audio from `src_rate` to `dst_rate`.
fn resample_mono_linear(samples: &[i16], src_rate: u32, dst_rate: u32) -> Vec<i16> {
    if samples.is_empty() || src_rate == dst_rate {
        return samples.to_vec();
    }
    let out_len = ((samples.len() as f64) * f64::from(dst_rate) / f64::from(src_rate))
        .round()
        .max(1.0) as usize;
    let ratio = f64::from(src_rate) / f64::from(dst_rate);
    let last_index = samples.len() - 1;
    let mut output = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src_pos = (i as f64) * ratio;
        let left_idx = (src_pos.floor() as usize).min(last_index);
        let right_idx = (left_idx + 1).min(last_index);
        let frac = (src_pos - left_idx as f64).clamp(0.0, 1.0);
        let s0 = f64::from(samples[left_idx]);
        let s1 = f64::from(samples[right_idx]);
        let interpolated = (s0 + (s1 - s0) * frac)
            .round()
            .clamp(f64::from(i16::MIN), f64::from(i16::MAX)) as i16;
        output.push(interpolated);
    }
    output
}

/// Encodes mono 16-bit PCM samples as a clean 16 kHz mono WAV buffer.
fn encode_mono_16khz_wav(samples: &[i16]) -> Result<Vec<u8>, String> {
    let data_len = u32::try_from(samples.len().saturating_mul(2))
        .map_err(|_| "Die konvertierte WAV-Datei ist zu groß.".to_string())?;
    let riff_size = data_len
        .checked_add(36)
        .ok_or_else(|| "Die konvertierte WAV-Datei ist zu groß.".to_string())?;
    let byte_rate = TARGET_WAV_SAMPLE_RATE * 2;
    let block_align: u16 = 2;
    let mut bytes = Vec::with_capacity(44 + data_len as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&riff_size.to_le_bytes());
    bytes.extend_from_slice(b"WAVE");
    bytes.extend_from_slice(b"fmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&TARGET_WAV_SAMPLE_RATE.to_le_bytes());
    bytes.extend_from_slice(&byte_rate.to_le_bytes());
    bytes.extend_from_slice(&block_align.to_le_bytes());
    bytes.extend_from_slice(&16_u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_len.to_le_bytes());
    for sample in samples {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }
    Ok(bytes)
}

/// Validates and converts any supported 16-bit PCM WAV buffer (mono or stereo, 8-48 kHz)
/// to 16 kHz mono 16-bit PCM WAV, returning the ready WAV bytes and duration in seconds.
/// Input that is already 16 kHz mono 16-bit PCM is returned unchanged without resampling.
fn normalize_wav_bytes<'a>(data: &'a [u8], max_bytes: usize) -> Result<(std::borrow::Cow<'a, [u8]>, f64), String> {
    let parsed = parse_wav_bytes(data, max_bytes)?;
    if parsed.channels == 1 && parsed.sample_rate == TARGET_WAV_SAMPLE_RATE {
        return Ok((std::borrow::Cow::Borrowed(data), parsed.duration_seconds()));
    }
    let mono = decode_pcm16_to_mono(parsed.pcm_bytes, parsed.channels);
    let resampled = if parsed.sample_rate == TARGET_WAV_SAMPLE_RATE {
        mono
    } else {
        resample_mono_linear(&mono, parsed.sample_rate, TARGET_WAV_SAMPLE_RATE)
    };
    let duration_seconds = resampled.len() as f64 / f64::from(TARGET_WAV_SAMPLE_RATE);
    let encoded = encode_mono_16khz_wav(&resampled)?;
    Ok((std::borrow::Cow::Owned(encoded), duration_seconds))
}

fn read_wav_file(path: &std::path::Path, max_bytes: usize) -> Result<PickedWavFile, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Die Auswahl ist keine Datei.".into());
    }
    if meta.len() > max_bytes as u64 {
        if max_bytes >= 1024 * 1024 {
            return Err(format!("Die WAV-Datei ist zu groß (maximal {} MB).", max_bytes / (1024 * 1024)));
        }
        return Err("Die WAV-Datei ist zu groß.".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take((max_bytes as u64).saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Die WAV-Datei konnte nicht gelesen werden: {e}"))?;
    let (normalized_wav, duration_seconds) = normalize_wav_bytes(&bytes, max_bytes)?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("audio.wav")
        .to_string();
    Ok(PickedWavFile {
        wav_base64: STANDARD.encode(normalized_wav.as_ref()),
        duration_seconds,
        file_name,
    })
}

/// Opens a native `.wav` file picker, validates and normalizes the 16-bit PCM WAV file (mono or stereo, 8-48 kHz)
/// to 16 kHz mono 16-bit PCM and returns its base64 payload.
/// Returns `None` when the user cancels the dialog.
#[tauri::command]
async fn pick_wav_file(app: AppHandle) -> Result<Option<PickedWavFile>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app.dialog().file().add_filter("WAV-Audio", &["wav"]).blocking_pick_file();
        let Some(path) = picked else { return Ok(None) };
        read_wav_file(&path.into_path().map_err(|e| e.to_string())?, MAX_WAV_FILE_BYTES).map(Some)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn clear_diagnostic_log(app: AppHandle) { if let Ok(cache) = app.path().app_cache_dir() { let _ = fs::remove_file(cache.join("diagnostics.log")); } }

/// Removes `path` and everything below it. A missing path counts as success.
fn remove_dir_if_present(path: &std::path::Path) -> Result<(), String> {
    match fs::remove_dir_all(path) { Ok(()) => Ok(()), Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()), Err(error) => Err(format!("Lokale Daten konnten nicht gelöscht werden: {error}")) }
}
/// Removes `path`. A missing file counts as success.
fn remove_file_if_present(path: &std::path::Path) -> Result<(), String> {
    match fs::remove_file(path) { Ok(()) => Ok(()), Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()), Err(error) => Err(format!("Lokale Daten konnten nicht gelöscht werden: {error}")) }
}
/// Removes the downloaded text models, the downloaded Whisper models, each `.part` file, each verification marker,
/// both active-model files, the diagnostics log and each leftover `dictation-*.wav` file of the cache.
/// It also removes the legacy text models, because `text_models_dir` would move them back into the empty store.
/// The bundled Whisper Small model lives in the app resources and stays.
fn wipe_local_data(data_dir: &std::path::Path, cache_dir: &std::path::Path, legacy_root: Option<&std::path::Path>) -> Result<(), String> {
    // Run each step even after an error, so one locked file does not leave the other data in place.
    let mut errors: Vec<String> = Vec::new();
    let mut step = |result: Result<(), String>| { if let Err(error) = result { errors.push(error); } };
    step(remove_dir_if_present(&data_dir.join("text-models")));
    step(remove_dir_if_present(&data_dir.join("whisper-models")));
    step(remove_file_if_present(&data_dir.join(ACTIVE_MODEL_FILE)));
    step(remove_file_if_present(&data_dir.join(ACTIVE_WHISPER_FILE)));
    if let Some(legacy) = legacy_root { step(remove_dir_if_present(&legacy.join("text-models"))); step(remove_file_if_present(&legacy.join(ACTIVE_MODEL_FILE))); }
    step(remove_file_if_present(&cache_dir.join("diagnostics.log")));
    if let Ok(entries) = fs::read_dir(cache_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("dictation-") && name.ends_with(".wav") { step(remove_file_if_present(&entry.path())); }
        }
    }
    if errors.is_empty() { Ok(()) } else { Err(errors.join(" ")) }
}
/// Ends the text model worker, then wipes the local data. Refuses while a download, a transcription or a text request runs.
/// Holds the `running` lock during the wipe, so no download starts and writes a file after it.
fn delete_all_data_now(running: &Mutex<HashSet<String>>, workers: &LlmWorkerState, transcriptions: &TranscriptionState, data_dir: &std::path::Path, cache_dir: &std::path::Path, legacy_root: Option<&std::path::Path>) -> Result<(), String> {
    let guard = running.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if !guard.is_empty() { return Err("Ein Download läuft. Brich ihn zuerst ab.".into()); }
    // The text model worker holds a model file open. End it before the deletion.
    if unload_now(workers)? == "busy" { return Err("Das Schreibmodell arbeitet noch. Warte auf das Ende oder brich es ab.".into()); }
    // Hold the `active` lock during the wipe: a rewrite cannot start a new worker, and a started worker cannot open a model file, until the wipe ends.
    let active = workers.active.lock().map_err(|_| "LLM-Workerstatus konnte nicht gesperrt werden.".to_string())?;
    // A benchmark or a rewrite that prepares its request has no worker yet. `unload_now` reports "none" for it, so check the busy state again.
    if active.is_some() || workers.is_busy() { return Err("Das Schreibmodell arbeitet noch. Warte auf das Ende oder brich es ab.".into()); }
    // A running transcription reads a `dictation-*.wav` file of the cache.
    // Hold these locks during the wipe too, so no transcription registers itself in between.
    let transcribing = transcriptions.running.lock().map_err(|_| "Transkriptionsstatus konnte nicht gesperrt werden.".to_string())?;
    if !transcribing.is_empty() { return Err("Eine Transkription läuft noch. Warte auf das Ende oder brich sie ab.".into()); }
    let mut whisper_worker = transcriptions.worker.lock().map_err(|_| "Transkriptionsstatus konnte nicht gesperrt werden.".to_string())?;
    let whisper_active = transcriptions.active_request.lock().map_err(|_| "Transkriptionsstatus konnte nicht gesperrt werden.".to_string())?;
    if whisper_active.is_some() { return Err("Eine Transkription läuft noch. Warte auf das Ende oder brich sie ab.".into()); }
    if let Some(old) = whisper_worker.take() { terminate_whisper_handle(&old); }
    let result = wipe_local_data(data_dir, cache_dir, legacy_root);
    drop(whisper_active); drop(whisper_worker); drop(transcribing); drop(active); drop(guard); result
}
/// Deletes the local model files, the diagnostics log and leftover audio files. The frontend clears the history and the settings afterwards.
#[tauri::command]
async fn delete_all_local_data(app: AppHandle, workers: State<'_, LlmWorkerState>, transcriptions: State<'_, TranscriptionState>) -> Result<(), String> {
    let workers = workers.inner().clone(); let transcriptions = transcriptions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
        let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let legacy_root = data_dir.parent().map(|parent| parent.join(LEGACY_BUNDLE_ID));
        delete_all_data_now(&RUNNING_DOWNLOADS, &workers, &transcriptions, &data_dir, &cache_dir, legacy_root.as_deref())
    }).await.map_err(|e| format!("Löschen fehlgeschlagen: {e}"))?
}

#[tauri::command]
async fn retain_correction_memory(memory: MemoryConfig, document_id: String, polished: String, edited: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || correction_memory::retain_correction(&memory, &document_id, &polished, &edited)).await.map_err(|e| format!("Korrektur konnte nicht gespeichert werden: {e}"))?
}
#[tauri::command]
async fn delete_correction_memory(memory: MemoryConfig) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || correction_memory::delete_bank(&memory)).await.map_err(|e| format!("Gedächtnis konnte nicht gelöscht werden: {e}"))?
}
#[tauri::command]
async fn learned_correction_rules(memory: Option<MemoryConfig>, text: String) -> Result<Vec<correction_memory::LearnedRule>, String> {
    if memory.is_none() { return Ok(Vec::new()); }
    tauri::async_runtime::spawn_blocking(move || correction_memory::learned_rules(memory.as_ref(), &text)).await.map_err(|e| format!("Gelernte Korrekturen konnten nicht geladen werden: {e}"))
}
#[tauri::command]
async fn learned_vocabulary(memory: Option<MemoryConfig>) -> Result<Vec<String>, String> {
    if memory.is_none() { return Ok(Vec::new()); }
    tauri::async_runtime::spawn_blocking(move || correction_memory::learned_vocabulary(memory.as_ref())).await.map_err(|e| format!("Vorschläge konnten nicht geladen werden: {e}"))
}
#[tauri::command]
async fn check_latest_release(current_version: String) -> Result<release_check::ReleaseCheck, String> {
    // Runs only when the user clicks "Nach Updates suchen".
    tauri::async_runtime::spawn_blocking(move || release_check::check(&current_version)).await.map_err(|e| format!("Update-Prüfung fehlgeschlagen: {e}"))?
}
#[tauri::command]
fn validate_correction_memory_url(url: String) -> Result<String, String> { correction_memory::validate_loopback_url(&url) }

/// Fixed benchmark prompt. It is a constant, never dictated text, and it never reaches the diagnostics log.
const BENCHMARK_PROMPT: &str = "<|im_start|>system\nYou are a local writing assistant. Reply with the final text only.<|im_end|>\n<|im_start|>user\nTEXT:\nThe quick brown fox jumps over the lazy dog near the quiet river bank. Rewrite this text as a short professional note.\n/no_think<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n";
const BENCHMARK_MAX_TOKENS: u32 = 64;
const BENCHMARK_WHISPER_TIMEOUT: Duration = Duration::from_secs(120);
#[derive(Serialize, Clone, Debug, PartialEq)] #[serde(rename_all = "camelCase")]
struct WhisperBenchmark { model: String, load_ms: u64, run_ms: u64, threads: u64, total_ms: u64 }
#[derive(Serialize, Clone, Debug, PartialEq)] #[serde(rename_all = "camelCase")]
struct LlmBenchmark { model: String, load_ms: u64, generate_ms: u64, tokens: u32, tokens_per_second: f64, total_ms: u64 }
#[derive(Serialize, Clone, Debug, PartialEq)] #[serde(rename_all = "camelCase")]
struct BenchmarkReport { whisper: WhisperBenchmark, llm: Option<LlmBenchmark>, llm_error: Option<String>, total_ms: u64 }
fn tokens_per_second(tokens: u32, generate_ms: u64) -> f64 { if generate_ms == 0 { 0.0 } else { ((tokens as f64) * 1000.0 / generate_ms as f64 * 10.0).round() / 10.0 } }
/// One diagnostics line with model IDs, counts and durations only. It never includes sample text or model output.
fn benchmark_log_line(report: &BenchmarkReport) -> String {
    let llm = match &report.llm {
        Some(llm) => format!("llm={} load_ms={} generate_ms={} tokens={} tokens_per_s={:.1} total_ms={}", llm.model, llm.load_ms, llm.generate_ms, llm.tokens, llm.tokens_per_second, llm.total_ms),
        None if report.llm_error.is_some() => "llm=failed".into(),
        None => "llm=none".into(),
    };
    format!("[benchmark] whisper={} threads={} load_ms={} run_ms={} total_ms={} | {} | total_ms={}", report.whisper.model, report.whisper.threads, report.whisper.load_ms, report.whisper.run_ms, report.whisper.total_ms, llm, report.total_ms)
}
fn benchmark_whisper(app: &AppHandle) -> Result<WhisperBenchmark, String> {
    let model_path = active_whisper_model_path(app)?;
    let model = model_path.file_name().and_then(|name| name.to_str()).unwrap_or("whisper").to_string();
    let started = Instant::now();
    let mut child = Command::new(whisper_worker_path(app)?).args([model_path.to_str().ok_or("Ungültiger Modellpfad")?, "--benchmark"]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Integrierter Whisper-Worker konnte nicht gestartet werden: {e}"))?;
    // Drain both pipes from process start, so native diagnostics cannot block the child.
    let mut stdout = child.stdout.take().ok_or("Whisper-Worker-Ausgabe konnte nicht geöffnet werden.")?; let mut stderr = child.stderr.take().ok_or("Whisper-Worker-Fehlerausgabe konnte nicht geöffnet werden.")?;
    let stdout_reader = thread::spawn(move || { let mut buffer = Vec::new(); let _ = stdout.read_to_end(&mut buffer); buffer });
    let stderr_reader = thread::spawn(move || { let mut buffer = Vec::new(); let _ = stderr.read_to_end(&mut buffer); buffer });
    let deadline = Instant::now() + BENCHMARK_WHISPER_TIMEOUT;
    let status = loop {
        match child.try_wait().map_err(|e| format!("Whisper-Benchmark konnte nicht überwacht werden: {e}"))? {
            Some(status) => break status,
            None if Instant::now() >= deadline => { let _ = child.kill(); let _ = child.wait(); return Err("Der Whisper-Benchmark hat nach 120 Sekunden keine Antwort geliefert und wurde beendet.".into()); }
            None => thread::sleep(Duration::from_millis(50)),
        }
    };
    let (stdout, stderr) = (stdout_reader.join().unwrap_or_default(), stderr_reader.join().unwrap_or_default());
    let total_ms = started.elapsed().as_millis() as u64;
    if !status.success() { return Err(format!("Whisper-Benchmark fehlgeschlagen: {}", String::from_utf8_lossy(&stderr).trim())); }
    parse_whisper_benchmark(model, &stdout, total_ms)
}
/// Reads the worker measurement. A missing or non-numeric field, for example `threads` from an old worker, is an error.
fn parse_whisper_benchmark(model: String, stdout: &[u8], total_ms: u64) -> Result<WhisperBenchmark, String> {
    let value: serde_json::Value = serde_json::from_slice(stdout).map_err(|_| "Whisper-Benchmark lieferte keine gültige Messung.".to_string())?;
    let field = |name: &str| value.get(name).and_then(|v| v.as_u64()).ok_or_else(|| "Whisper-Benchmark lieferte keine gültige Messung.".to_string());
    Ok(WhisperBenchmark { model, load_ms: field("loadMs")?, run_ms: field("runMs")?, threads: field("threads")?, total_ms })
}
fn benchmark_llm(app: &AppHandle, workers: &LlmWorkerState, model_path: PathBuf) -> Result<LlmBenchmark, String> {
    let busy = workers.pending.lock().map_err(|_| "LLM-Workerstatus konnte nicht gesperrt werden.")?.len() + workers.preparing.lock().map_err(|_| "LLM-Workerstatus konnte nicht gesperrt werden.")?.len();
    if busy > 0 { return Err("Das Schreibmodell ist gerade beschäftigt. Starte den Benchmark nach der laufenden Textaktion erneut.".into()); }
    let model = model_path.file_name().and_then(|name| name.to_str()).unwrap_or("llm").to_string();
    // Stop a warm worker first so the load time is a real cold load. Hard-kill only, see `spawn_worker`.
    if let Some(old) = workers.active.lock().map_err(|_| "LLM-Workerstatus konnte nicht gesperrt werden.")?.take() { let _ = old.child.lock().map(|mut child| child.kill()); }
    let started = Instant::now();
    let handle = spawn_worker(app, workers, model_path)?;
    let load_ms = started.elapsed().as_millis() as u64;
    let request_id = format!("benchmark-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default());
    let (sender, receiver) = std::sync::mpsc::channel();
    workers.pending.lock().map_err(|_| "LLM-Workerstatus konnte nicht gesperrt werden.")?.insert(request_id.clone(), sender);
    let request = serde_json::json!({ "type": "generate", "id": request_id, "prompt": BENCHMARK_PROMPT, "max_tokens": BENCHMARK_MAX_TOKENS });
    let sent = handle.stdin.lock().map_err(|_| "LLM-Worker-Eingabe konnte nicht gesperrt werden.".to_string()).and_then(|mut stdin| writeln!(stdin, "{request}").map_err(|e| format!("Anfrage an den lokalen Schreib-Worker fehlgeschlagen: {e}")));
    if let Err(error) = sent { if let Ok(mut pending) = workers.pending.lock() { pending.remove(&request_id); } return Err(error); }
    let generate_started = Instant::now(); let mut tokens = 0_u32;
    // Count events only; the generated text is dropped immediately and never stored or logged.
    let result: Result<(), String> = loop {
        match receiver.recv_timeout(Duration::from_secs(90)) {
            Ok(WorkerEvent::Token(_)) => tokens += 1,
            Ok(WorkerEvent::Done) => break Ok(()),
            Ok(WorkerEvent::Error(message)) => break Err(message),
            Ok(WorkerEvent::Cancelled) => break Err("Der Benchmark wurde abgebrochen.".into()),
            Err(_) => { terminate_worker(workers, &handle); break Err("Der Benchmark des Schreibmodells hat nach 90 Sekunden keine Antwort geliefert und wurde beendet.".into()) }
        }
    };
    if let Ok(mut pending) = workers.pending.lock() { pending.remove(&request_id); }
    result?;
    *handle.last_used.lock().map_err(|_| "LLM-Workerstatus konnte nicht gesperrt werden.")? = Instant::now();
    let generate_ms = generate_started.elapsed().as_millis() as u64;
    Ok(LlmBenchmark { model, load_ms, generate_ms, tokens, tokens_per_second: tokens_per_second(tokens, generate_ms), total_ms: started.elapsed().as_millis() as u64 })
}
#[tauri::command]
async fn benchmark_models(app: AppHandle, workers: State<'_, LlmWorkerState>) -> Result<BenchmarkReport, String> {
    let workers = workers.inner().clone();
    // Claim before the busy check, so a rewrite either sees the flag or the benchmark sees its `preparing` entry.
    let guard = BenchmarkGuard::claim(&workers)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard; let started = Instant::now();
        let whisper = benchmark_whisper(&app)?;
        // Only a missing model selection skips the stage. Any other model error is reported with the finished Whisper result.
        let (llm, llm_error) = if active_model_id(&app).is_none() { (None, None) } else {
            match active_text_model_path(&app).and_then(|path| benchmark_llm(&app, &workers, path)) { Ok(llm) => (Some(llm), None), Err(error) => (None, Some(error)) }
        };
        let report = BenchmarkReport { whisper, llm, llm_error, total_ms: started.elapsed().as_millis() as u64 };
        append_diagnostic_log(&app, &benchmark_log_line(&report));
        Ok(report)
    }).await.map_err(|e| format!("Benchmark fehlgeschlagen: {e}"))?
}

fn whisper_worker_path(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        return std::env::current_exe().map_err(|e| e.to_string())?.parent().ok_or("Debug-Ordner konnte nicht ermittelt werden.".into()).map(|directory| directory.join("whisper-worker"));
    }
    let path = app.path().resource_dir().map_err(|e| e.to_string())?.join("binaries/whisper-worker-aarch64-apple-darwin");
    if !path.is_file() { return Err("Der integrierte Whisper-Worker fehlt. Bitte die App erneut installieren.".into()); }
    Ok(path)
}

#[tauri::command]
fn get_system_status(app: AppHandle) -> SystemStatus {
    let whisper_ready = active_whisper_model_path(&app).is_ok(); let whisper_worker_ready = whisper_worker_path(&app).map(|path| path.is_file()).unwrap_or(false); let llm_worker_ready = llm_worker_path(&app).map(|path| path.is_file()).unwrap_or(false);
    // Integrity is validated on download and explicit activation. Do not hash a
    // multi-gigabyte model during startup, because that blocks initial readiness.
    let active_model_ready = active_text_model_path(&app).is_ok();
    // Check trust status WITHOUT the prompt flag so the automatic startup status
    // check can never trigger or block on the macOS consent dialog. Requesting the
    // permission itself happens only via the explicit `request_accessibility_permission`
    // command, invoked by a deliberate user action (matches microphone handling).
    #[cfg(target_os = "macos")]
    let accessibility_granted = macos_accessibility_client::accessibility::application_is_trusted();
    #[cfg(not(target_os = "macos"))]
    let accessibility_granted = false;
    SystemStatus { whisper_ready, whisper_worker_ready, llm_worker_ready, active_model_ready, accessibility_granted }
}
#[tauri::command] fn initialize_local_engine(app: AppHandle) -> Result<EngineStatus, String> { let path = bundled_model_path(&app)?; Ok(EngineStatus { ready: true, message: format!("Integrierte Sprach-Engine bereit ({})", path.file_name().unwrap_or_default().to_string_lossy()) }) }
#[tauri::command]
async fn request_accessibility_permission() -> bool {
    // Showing the system consent dialog can block for a while on the calling
    // thread, so run it off the async runtime's main thread like other
    // permission-sensitive or slow native calls in this app.
    #[cfg(target_os = "macos")]
    { tauri::async_runtime::spawn_blocking(macos_accessibility_client::accessibility::application_is_trusted_with_prompt).await.unwrap_or(false) }
    #[cfg(not(target_os = "macos"))]
    { false }
}

// Synchronous Tauri commands run on the main thread; `async` keeps Whisper and osascript calls off the UI thread.
#[tauri::command(async)]
fn transcribe_local(app: AppHandle, state: State<TranscriptionState>, request: TranscriptionRequest) -> Result<TranscriptionResult, String> {
    let audio = STANDARD.decode(request.wav_base64).map_err(|_| "Ungültige Audiodaten")?;
    let deadline = transcription_deadline(&audio);
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?; fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let timestamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis();
    let (input, mut file) = (0_u64..).find_map(|attempt| {
        let path = cache.join(format!("dictation-{timestamp}-{attempt}.wav"));
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => Some(Ok((path, file))),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => None,
            Err(error) => Some(Err(error)),
        }
    }).ok_or_else(|| "Kein eindeutiger Audiopfad konnte angelegt werden.".to_string())?.map_err(|e| format!("Audio konnte nicht an Whisper übergeben werden: {e}"))?;
    if let Err(error) = file.write_all(&audio) { let _ = fs::remove_file(&input); return Err(format!("Audio konnte nicht an Whisper übergeben werden: {error}")); }
    drop(file);
    let transcription = (|| {
        let worker_path = whisper_worker_path(&app)?;
        let model_path = active_whisper_model_path(&app)?;
        let app_for_log = app.clone();
        let app_for_state = app.clone();
        transcribe_with_persistent_worker(
            state.inner(),
            &worker_path,
            &model_path,
            &input,
            request.language.as_deref().unwrap_or("auto"),
            request.prompt.as_deref(),
            request.request_id.as_deref(),
            deadline,
            move |stderr| append_diagnostic_log(&app_for_log, stderr),
            move |loaded| {
                let event = if loaded { "whisper-model-loaded" } else { "whisper-model-unloaded" };
                let _ = app_for_state.emit(event, ());
            },
        )
    })();
    let _ = fs::remove_file(&input);
    transcription
}

/// Stops the Whisper worker of a running transcription. A finished or unknown request is ignored.
#[tauri::command]
fn cancel_local_transcription(state: State<TranscriptionState>, request_id: String) -> Result<(), String> {
    kill_transcription(state.inner(), &request_id).map(|_| ())
}

/// Sets the idle time of the persistent Whisper worker. Accepts 1, 5 or 15 minutes.
#[tauri::command]
fn set_whisper_idle_minutes(state: State<TranscriptionState>, minutes: u64) -> Result<(), String> {
    apply_whisper_idle_minutes(state.inner(), minutes)
}

/// Ends the idle persistent Whisper worker so its memory is free.
/// Runs in a blocking task so the UI thread never waits for worker cleanup.
#[tauri::command]
async fn unload_whisper_model(
    app: AppHandle,
    state: State<'_, TranscriptionState>,
) -> Result<bool, String> {
    let state = state.inner().clone();
    let unloaded = tauri::async_runtime::spawn_blocking(move || unload_whisper_now(&state))
        .await
        .map_err(|e| format!("Entladen fehlgeschlagen: {e}"))??;
    if unloaded {
        let _ = app.emit("whisper-model-unloaded", ());
    }
    Ok(unloaded)
}

/// Returns whether the persistent Whisper worker is currently loaded in memory.
#[tauri::command]
fn whisper_worker_loaded(state: State<TranscriptionState>) -> bool {
    is_whisper_worker_loaded(state.inner())
}

fn migrate_legacy_macos_data() {
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        let root = PathBuf::from(home).join("Library/Application Support");
        let legacy = root.join("com.example.voicelylocal"); let current = root.join("com.voicely.local");
        // Rename is atomic on the same volume and preserves downloaded models.
        if legacy.is_dir() && !current.exists() { let _ = fs::rename(legacy, current); }
    }
}

/// Mirrors the dictation state in the menu-bar icon. The payload is one of `idle`, `recording` or `rewriting`.
#[tauri::command]
fn set_tray_state(app: AppHandle, state: String) -> Result<(), String> {
    let state = tray::TrayState::parse(&state).ok_or("Unbekannter Menüleisten-Status.")?;
    tray::apply_state(&app, state)
}

/// Enables or disables the menu-bar entry "Letztes Diktat einfügen".
#[tauri::command]
fn set_tray_paste_last_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    tray::set_paste_last_enabled(&app, enabled)
}

/// Updates the "Mikrofon" submenu in the menu bar. Device names remain local only.
#[tauri::command]
fn set_tray_microphones(
    app: AppHandle,
    devices: Vec<tray::TrayMicrophoneOption>,
    selected_id: String,
    enabled: bool,
) -> Result<(), String> {
    tray::update_microphones(&app, &devices, &selected_id, enabled)
}

/// Updates the "Sprache" submenu and "Automatisch einfügen" toggle in the menu bar.
#[tauri::command]
fn set_tray_quick_settings(
    app: AppHandle,
    language: String,
    auto_paste_enabled: bool,
    language_enabled: bool,
    auto_paste_toggle_enabled: bool,
) -> Result<(), String> {
    tray::update_quick_settings(
        &app,
        &language,
        auto_paste_enabled,
        language_enabled,
        auto_paste_toggle_enabled,
    )
}

pub fn run() {
    migrate_legacy_macos_data();
    tauri::Builder::default().manage(DownloadState::default()).manage(LlmWorkerState::default()).manage(TranscriptionState::default()).setup(|app| {
        WebviewWindowBuilder::new(app, "dictation", WebviewUrl::App("index.html?overlay=1".into()))
            .title("Voicely Diktat").inner_size(370.0, 96.0).center().decorations(false)
            .always_on_top(true).skip_taskbar(true).resizable(false).visible(false).build()?;
        tray::setup(app.handle())?;
        Ok(())
    }).plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_clipboard_manager::init()).plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, shortcut, event| {
        let state = match event.state {
            tauri_plugin_global_shortcut::ShortcutState::Pressed => "Pressed",
            tauri_plugin_global_shortcut::ShortcutState::Released => "Released",
        };
        let _ = app.emit("global-shortcut", NativeShortcutEvent { shortcut: shortcut.to_string(), state });
    }).build()).plugin(tauri_plugin_opener::init()).plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
      .invoke_handler(tauri::generate_handler![cancel_local_transcription, set_whisper_idle_minutes, unload_whisper_model, whisper_worker_loaded, initialize_local_engine, get_system_status, request_accessibility_permission, read_diagnostic_log, log_diagnostic, clear_diagnostic_log, export_diagnostic_bundle, delete_all_local_data, export_history_file, export_settings_file, import_settings_file, export_dictionary_file, import_dictionary_file, pick_wav_file, models::list_text_models, models::download_text_model, models::cancel_text_model_download, models::delete_text_model, models::discard_text_model_partial, models::discard_whisper_model_partial, models::select_text_model, models::list_whisper_models, models::download_whisper_model, models::select_whisper_model, models::delete_whisper_model, llm::rewrite_local, llm::cancel_local_rewrite, llm::unload_text_model, llm::set_text_model_idle_minutes, llm::warm_up_text_model, benchmark_models, overlay::show_dictation_overlay, overlay::hide_dictation_overlay, paste::execute_voice_command, paste::frontmost_application_name, paste::list_running_applications, paste::paste_into_active_app, transcribe_local, retain_correction_memory, delete_correction_memory, validate_correction_memory_url, learned_correction_rules, set_tray_state, set_tray_paste_last_enabled, set_tray_microphones, set_tray_quick_settings, learned_vocabulary, check_latest_release])
      .build(tauri::generate_context!()).expect("Fehler beim Starten von Voicely Local")
      .run(|_app, _event| {
          // A Dock click must restore the main window that a close request only hides.
          #[cfg(target_os = "macos")]
          if let tauri::RunEvent::Reopen { .. } = _event { tray::show_main_window(_app); }
      });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn cancel_kills_only_the_matching_transcription_worker() {
        let state = TranscriptionState::default();
        let runner = { let state = state.clone(); thread::spawn(move || { let mut command = Command::new("sleep"); command.arg("30"); run_cancellable(&state, Some("t1"), None, Duration::from_secs(30), command) }) };
        let started = Instant::now();
        while state.running.lock().expect("lock").is_empty() { assert!(started.elapsed() < Duration::from_secs(5), "worker did not register"); thread::sleep(Duration::from_millis(10)); }
        assert!(!kill_transcription(&state, "other").expect("kill other"));
        assert!(state.running.lock().expect("lock").contains_key("t1"));
        assert!(kill_transcription(&state, "t1").expect("kill t1"));
        assert_eq!(runner.join().expect("join").expect_err("cancelled"), TRANSCRIPTION_CANCELLED);
        assert!(state.running.lock().expect("lock").is_empty());
        assert!(!kill_transcription(&state, "t1").expect("kill finished"));
    }

    #[cfg(unix)]
    #[test]
    fn cancel_before_worker_start_prevents_the_worker() {
        let state = TranscriptionState::default();
        assert!(!kill_transcription(&state, "t3").expect("early cancel"));
        let mut command = Command::new("echo"); command.arg("never");
        assert_eq!(run_cancellable(&state, Some("t3"), None, Duration::from_secs(30), command).expect_err("cancelled"), TRANSCRIPTION_CANCELLED);
        assert!(state.cancelled_early.lock().expect("lock").is_empty());
        let mut command = Command::new("echo"); command.arg("again");
        assert!(run_cancellable(&state, Some("t3"), None, Duration::from_secs(30), command).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn cancel_between_worker_start_and_registration_kills_the_worker() {
        let state = TranscriptionState::default();
        let child = Command::new("sleep").arg("30").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().expect("spawn");
        let entry = Arc::new(RunningTranscription { child: Mutex::new(child), cancelled: std::sync::atomic::AtomicBool::new(false) });
        // The cancel arrives after the spawn and before the registration, so it finds no registry entry.
        assert!(!kill_transcription(&state, "t5").expect("early cancel"));
        register_running(&state, "t5", &entry).expect("register");
        assert!(entry.cancelled.load(std::sync::atomic::Ordering::SeqCst));
        let status = entry.child.lock().expect("lock").wait().expect("wait");
        assert!(!status.success());
        assert!(state.cancelled_early.lock().expect("lock").is_empty());
    }

    #[test]
    fn early_cancel_set_stays_bounded_and_drops_the_oldest_id() {
        let state = TranscriptionState::default();
        for index in 0..100 { let _ = kill_transcription(&state, &format!("t{index}")); }
        let early = state.cancelled_early.lock().expect("lock");
        assert_eq!(early.len(), MAX_EARLY_CANCELS);
        assert_eq!(early.front().map(String::as_str), Some("t84"));
        assert_eq!(early.back().map(String::as_str), Some("t99"));
    }

    #[cfg(unix)]
    #[test]
    fn hung_transcription_worker_stops_at_the_deadline_and_is_reaped() {
        let state = TranscriptionState::default();
        let pid_file = std::env::temp_dir().join(format!("voicely-timeout-test-{}.pid", std::process::id()));
        let _ = fs::remove_file(&pid_file);
        let mut command = Command::new("sh");
        command.arg("-c").arg("echo $$ > \"$1\"; exec sleep 30").arg("sh").arg(&pid_file);
        let started = Instant::now();
        let error = run_cancellable(&state, Some("t6"), None, Duration::from_secs(2), command).expect_err("timeout");
        assert_eq!(error, TRANSCRIPTION_TIMEOUT);
        assert!(started.elapsed() < Duration::from_secs(10), "deadline did not stop the worker");
        assert!(state.running.lock().expect("lock").is_empty());
        let pid = fs::read_to_string(&pid_file).expect("pid file").trim().to_string();
        let _ = fs::remove_file(&pid_file);
        // A reaped child leaves no process entry. A zombie would still show a state here.
        let listing = Command::new("ps").args(["-o", "stat=", "-p", &pid]).output().expect("ps");
        assert!(String::from_utf8_lossy(&listing.stdout).trim().is_empty(), "worker was not reaped");
    }

    #[test]
    fn transcription_deadline_grows_with_the_audio_length() {
        let wav = |seconds: usize| { let mut bytes = vec![0_u8; 44 + seconds * 32_000]; bytes[28..32].copy_from_slice(&32_000_u32.to_le_bytes()); bytes };
        assert_eq!(transcription_deadline(&wav(0)), Duration::from_secs(30));
        assert_eq!(transcription_deadline(&wav(10)), Duration::from_secs(60));
        // An unreadable header falls back to the default byte rate and never panics.
        assert_eq!(transcription_deadline(&[]), Duration::from_secs(30));
        assert_eq!(transcription_deadline(&vec![0_u8; 44 + 64_000]), Duration::from_secs(36));
        // A wrong byte rate in the header stays inside the bounds: rate 0 uses the default, rate 1 and a huge rate are clamped.
        let with_rate = |rate: u32, bytes: usize| { let mut data = vec![0_u8; bytes]; data[28..32].copy_from_slice(&rate.to_le_bytes()); data };
        assert_eq!(transcription_deadline(&with_rate(0, 44 + 64_000)), Duration::from_secs(36));
        assert_eq!(transcription_deadline(&with_rate(1, 44 + 80_000)), Duration::from_secs(60));
        assert_eq!(transcription_deadline(&with_rate(u32::MAX, 44 + 384_000 * 10)), Duration::from_secs(60));
    }

    #[cfg(unix)]
    #[test]
    fn finished_transcription_worker_returns_its_output_and_unregisters() {
        let state = TranscriptionState::default();
        let mut command = Command::new("echo"); command.arg("hallo");
        let output = run_cancellable(&state, Some("t2"), None, Duration::from_secs(30), command).expect("output");
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "hallo");
        assert!(state.running.lock().expect("lock").is_empty());
    }

    #[cfg(unix)]
    fn write_mock_whisper_worker(name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos();
        let dir = std::env::temp_dir().join(format!("voicely-whisper-mock-{name}-{}-{unique}", std::process::id()));
        fs::create_dir_all(&dir).expect("create mock dir");
        let path = dir.join("mock-whisper-worker.sh");
        fs::write(&path, body).expect("write mock worker");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("chmod mock worker");
        path
    }

    #[cfg(unix)]
    #[test]
    fn persistent_whisper_worker_serves_two_requests_without_reloading_model() {
        let count_file = std::env::temp_dir().join(format!(
            "voicely-whisper-starts-{}-{}.txt",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        let script = format!(
            "#!/bin/sh\necho start >> \"{}\"\necho '{{\"type\":\"ready\"}}'\nwhile IFS= read -r line; do\n  id=$(printf '%s' \"$line\" | sed -n 's/.*\"id\":\"\\([^\"]*\\)\".*/\\1/p')\n  lang=$(printf '%s' \"$line\" | sed -n 's/.*\"language\":\"\\([^\"]*\\)\".*/\\1/p')\n  printf '{{\"type\":\"result\",\"id\":\"%s\",\"text\":\"ok-%s\",\"language\":\"%s\"}}\\n' \"$id\" \"$id\" \"$lang\"\ndone\n",
            count_file.display()
        );
        let worker = write_mock_whisper_worker("reuse", &script);
        let state = TranscriptionState::default();
        let model = PathBuf::from("/tmp/mock-whisper-small.bin");
        let audio = PathBuf::from("/tmp/mock-audio.wav");

        let first = transcribe_with_persistent_worker(&state, &worker, &model, &audio, "de", Some("Voicely"), Some("p1"), Duration::from_secs(10), |_| {}, |_| {}).expect("first");
        let second = transcribe_with_persistent_worker(&state, &worker, &model, &audio, "en", None, Some("p2"), Duration::from_secs(10), |_| {}, |_| {}).expect("second");

        assert_eq!(first, TranscriptionResult { text: "ok-p1".into(), language: "de".into() });
        assert_eq!(second, TranscriptionResult { text: "ok-p2".into(), language: "en".into() });
        let starts = fs::read_to_string(&count_file).expect("count file");
        assert_eq!(starts.lines().count(), 1, "worker should load model only once across two requests");
        assert!(state.worker.lock().expect("lock").is_some());

        stop_whisper_worker(&state);
        assert!(state.worker.lock().expect("lock").is_none());
        let _ = fs::remove_file(&count_file);
        let _ = fs::remove_dir_all(worker.parent().expect("parent"));
    }

    #[cfg(unix)]
    #[test]
    fn persistent_whisper_worker_cancel_terminates_and_cleans_up() {
        let pid_file = std::env::temp_dir().join(format!(
            "voicely-whisper-cancel-{}-{}.pid",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        let script = format!(
            "#!/bin/sh\necho $$ > \"{}\"\necho '{{\"type\":\"ready\"}}'\nIFS= read -r _line\nexec sleep 30\n",
            pid_file.display()
        );
        let worker = write_mock_whisper_worker("cancel", &script);
        let state = TranscriptionState::default();
        let model = PathBuf::from("/tmp/mock-whisper-cancel.bin");
        let audio = PathBuf::from("/tmp/mock-audio.wav");

        let runner = {
            let state = state.clone();
            let worker = worker.clone();
            thread::spawn(move || {
                transcribe_with_persistent_worker(&state, &worker, &model, &audio, "de", None, Some("pc1"), Duration::from_secs(30), |_| {}, |_| {})
            })
        };

        let started = Instant::now();
        while state.active_request.lock().expect("lock").is_none()
            || !fs::read_to_string(&pid_file).map(|text| !text.trim().is_empty()).unwrap_or(false)
        {
            assert!(started.elapsed() < Duration::from_secs(5), "persistent worker did not start");
            thread::sleep(Duration::from_millis(10));
        }
        assert!(kill_transcription(&state, "pc1").expect("cancel"));
        assert_eq!(runner.join().expect("join").expect_err("cancelled"), TRANSCRIPTION_CANCELLED);
        assert!(state.active_request.lock().expect("lock").is_none());
        assert!(state.worker.lock().expect("lock").is_none());

        let pid = fs::read_to_string(&pid_file).expect("pid file").trim().to_string();
        let listing = Command::new("ps").args(["-o", "stat=", "-p", &pid]).output().expect("ps");
        assert!(String::from_utf8_lossy(&listing.stdout).trim().is_empty(), "cancelled persistent worker was not reaped");

        let _ = fs::remove_file(&pid_file);
        let _ = fs::remove_dir_all(worker.parent().expect("parent"));
    }

    #[cfg(unix)]
    #[test]
    fn persistent_whisper_worker_deadline_timeout_terminates_and_reaps() {
        let pid_file = std::env::temp_dir().join(format!(
            "voicely-whisper-timeout-{}-{}.pid",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("clock").as_nanos()
        ));
        let script = format!(
            "#!/bin/sh\necho $$ > \"{}\"\necho '{{\"type\":\"ready\"}}'\nIFS= read -r _line\nexec sleep 30\n",
            pid_file.display()
        );
        let worker = write_mock_whisper_worker("timeout", &script);
        let state = TranscriptionState::default();
        let model = PathBuf::from("/tmp/mock-whisper-timeout.bin");
        let audio = PathBuf::from("/tmp/mock-audio.wav");

        let started = Instant::now();
        let error = transcribe_with_persistent_worker(&state, &worker, &model, &audio, "de", None, Some("pt1"), Duration::from_secs(2), |_| {}, |_| {}).expect_err("timeout");
        assert_eq!(error, TRANSCRIPTION_TIMEOUT);
        assert!(started.elapsed() < Duration::from_secs(10), "deadline did not stop persistent worker");
        assert!(state.active_request.lock().expect("lock").is_none());
        assert!(state.worker.lock().expect("lock").is_none());

        let pid = fs::read_to_string(&pid_file).expect("pid file").trim().to_string();
        let listing = Command::new("ps").args(["-o", "stat=", "-p", &pid]).output().expect("ps");
        assert!(String::from_utf8_lossy(&listing.stdout).trim().is_empty(), "timed-out persistent worker was not reaped");

        let _ = fs::remove_file(&pid_file);
        let _ = fs::remove_dir_all(worker.parent().expect("parent"));
    }

    #[test]
    fn whisper_idle_minutes_validates_choices_and_updates_timeout() {
        let state = TranscriptionState::default();
        assert_eq!(state.idle_timeout(), Duration::from_secs(5 * 60));

        apply_whisper_idle_minutes(&state, 1).expect("1 minute");
        assert_eq!(state.idle_timeout(), Duration::from_secs(60));

        apply_whisper_idle_minutes(&state, 15).expect("15 minutes");
        assert_eq!(state.idle_timeout(), Duration::from_secs(15 * 60));

        apply_whisper_idle_minutes(&state, 5).expect("5 minutes");
        assert_eq!(state.idle_timeout(), Duration::from_secs(5 * 60));

        for invalid in [0, 2, 7, 30] {
            assert!(apply_whisper_idle_minutes(&state, invalid).is_err());
            assert_eq!(state.idle_timeout(), Duration::from_secs(5 * 60));
        }
    }

    #[cfg(unix)]
    #[test]
    fn unload_whisper_now_clears_idle_worker_and_leaves_busy_worker_untouched() {
        let state = TranscriptionState::default();
        assert!(!is_whisper_worker_loaded(&state));
        assert_eq!(unload_whisper_now(&state), Ok(false));

        let mut child = Command::new("cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn cat");
        let stdin = child.stdin.take().expect("stdin");
        let handle = Arc::new(WhisperWorkerHandle {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            model_path: PathBuf::from("/tmp/mock-whisper.bin"),
            worker_path: PathBuf::from("/tmp/mock-worker"),
            last_used: Mutex::new(Instant::now()),
        });
        *state.worker.lock().expect("lock") = Some(handle.clone());
        assert!(is_whisper_worker_loaded(&state));

        // Busy via `state.running`: must refuse and keep the worker loaded and alive.
        let running_child = Command::new("sleep").arg("30").spawn().expect("spawn sleep");
        let running_entry = Arc::new(RunningTranscription {
            child: Mutex::new(running_child),
            cancelled: std::sync::atomic::AtomicBool::new(false),
        });
        state.running.lock().expect("lock").insert("r1".into(), running_entry.clone());
        assert!(unload_whisper_now(&state).is_err());
        assert!(is_whisper_worker_loaded(&state));
        assert!(matches!(handle.child.lock().expect("lock").try_wait(), Ok(None)));
        state.running.lock().expect("lock").clear();
        let _ = running_entry.child.lock().expect("lock").kill();
        let _ = running_entry.child.lock().expect("lock").wait();

        // Busy via `state.active_request`: must refuse and keep the worker loaded and alive.
        let (tx, _rx) = std::sync::mpsc::channel();
        *state.active_request.lock().expect("lock") = Some(ActiveWhisperRequest {
            request_id: "p1".into(),
            handle: handle.clone(),
            cancelled: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            sender: tx,
        });
        assert!(unload_whisper_now(&state).is_err());
        assert!(is_whisper_worker_loaded(&state));
        assert!(matches!(handle.child.lock().expect("lock").try_wait(), Ok(None)));
        *state.active_request.lock().expect("lock") = None;

        // Idle: unloads and clears the worker.
        assert_eq!(unload_whisper_now(&state), Ok(true));
        assert!(!is_whisper_worker_loaded(&state));
        assert_eq!(unload_whisper_now(&state), Ok(false));
    }

    #[test]
    fn benchmark_log_line_holds_timings_only_and_omits_the_fixed_sample_words() {
        let report = BenchmarkReport {
            whisper: WhisperBenchmark { model: "ggml-small.bin".into(), load_ms: 800, run_ms: 1200, threads: 8, total_ms: 2100 },
            llm: Some(LlmBenchmark { model: "qwen3.gguf".into(), load_ms: 3000, generate_ms: 2000, tokens: 40, tokens_per_second: tokens_per_second(40, 2000), total_ms: 5000 }),
            llm_error: None,
            total_ms: 7200,
        };
        let line = benchmark_log_line(&report);
        assert_eq!(line, "[benchmark] whisper=ggml-small.bin threads=8 load_ms=800 run_ms=1200 total_ms=2100 | llm=qwen3.gguf load_ms=3000 generate_ms=2000 tokens=40 tokens_per_s=20.0 total_ms=5000 | total_ms=7200");
        // No word of the fixed sample may reach the log.
        for word in ["quick", "brown", "fox", "lazy", "river", "professional", "Rewrite"] { assert!(!line.contains(word), "{word}"); }
        assert!(!benchmark_log_line(&BenchmarkReport { llm: None, ..report.clone() }).contains("llm=qwen3"));
    }

    #[test]
    fn whisper_benchmark_output_needs_a_numeric_thread_count() {
        let ok = parse_whisper_benchmark("m".into(), br#"{"loadMs":1,"runMs":2,"threads":8}"#, 3).expect("valid");
        assert_eq!((ok.load_ms, ok.run_ms, ok.threads, ok.total_ms), (1, 2, 8, 3));
        for bad in [&br#"{"loadMs":1,"runMs":2}"#[..], br#"{"loadMs":1,"runMs":2,"threads":"8"}"#, b"nope"] {
            assert!(parse_whisper_benchmark("m".into(), bad, 3).is_err());
        }
    }

    #[test]
    fn failed_llm_stage_keeps_the_whisper_result_and_logs_no_error_text() {
        let report = BenchmarkReport { whisper: WhisperBenchmark { model: "w.bin".into(), load_ms: 1, run_ms: 2, threads: 4, total_ms: 3 }, llm: None, llm_error: Some("Pfad /Users/x/geheim.gguf fehlt".into()), total_ms: 4 };
        let line = benchmark_log_line(&report);
        assert_eq!(line, "[benchmark] whisper=w.bin threads=4 load_ms=1 run_ms=2 total_ms=3 | llm=failed | total_ms=4");
        assert_eq!(serde_json::to_value(&report).expect("json")["llmError"], "Pfad /Users/x/geheim.gguf fehlt");
    }

    #[test]
    fn tokens_per_second_rounds_and_handles_zero_duration() {
        assert_eq!(tokens_per_second(0, 0), 0.0);
        assert_eq!(tokens_per_second(10, 0), 0.0);
        assert_eq!(tokens_per_second(64, 3200), 20.0);
        assert_eq!(tokens_per_second(7, 3000), 2.3);
    }

    #[test]
    fn benchmark_report_serializes_a_duration_for_each_stage() {
        let report = BenchmarkReport { whisper: WhisperBenchmark { model: "m".into(), load_ms: 1, run_ms: 2, threads: 4, total_ms: 3 }, llm: Some(LlmBenchmark { model: "l".into(), load_ms: 4, generate_ms: 5, tokens: 6, tokens_per_second: 1200.0, total_ms: 9 }), llm_error: None, total_ms: 12 };
        let json = serde_json::to_value(&report).expect("json");
        assert_eq!(json["whisper"]["loadMs"], 1); assert_eq!(json["whisper"]["runMs"], 2); assert_eq!(json["whisper"]["threads"], 4); assert_eq!(json["whisper"]["totalMs"], 3);
        assert_eq!(json["llm"]["loadMs"], 4); assert_eq!(json["llm"]["tokensPerSecond"], 1200.0); assert_eq!(json["llm"]["totalMs"], 9); assert_eq!(json["totalMs"], 12);
    }

    #[test]
    fn wipe_local_data_removes_models_part_files_markers_and_logs() {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("test clock").as_nanos();
        let root = std::env::temp_dir().join(format!("voicely-wipe-{unique}"));
        let (data, cache, legacy) = (root.join("data"), root.join("cache"), root.join("legacy"));
        let (text, whisper, legacy_text) = (data.join("text-models"), data.join("whisper-models"), legacy.join("text-models"));
        for directory in [&text, &whisper, &legacy_text, &cache] { fs::create_dir_all(directory).expect("create test directory"); }
        let model = text.join("model.gguf"); let other = whisper.join("model.bin");
        for file in [model.clone(), models::part_path(&model), models::verification_marker_path(&model), other.clone(), models::part_path(&other), models::verification_marker_path(&other), legacy_text.join("old.gguf"), data.join(ACTIVE_MODEL_FILE), data.join(ACTIVE_WHISPER_FILE), legacy.join(ACTIVE_MODEL_FILE), cache.join("diagnostics.log"), cache.join("dictation-1-0.wav")] { fs::write(&file, b"x").expect("write test file"); }
        let unrelated = data.join("keep.txt"); fs::write(&unrelated, b"x").expect("write unrelated file");
        let other_cache = cache.join("other.wav"); fs::write(&other_cache, b"x").expect("write unrelated cache file");

        wipe_local_data(&data, &cache, Some(&legacy)).expect("wipe");
        assert!(!text.exists() && !whisper.exists() && !legacy_text.exists());
        for path in [&model, &other] { assert!(!path.exists() && !models::part_path(path).exists() && !models::verification_marker_path(path).exists()); }
        assert!(!data.join(ACTIVE_MODEL_FILE).exists() && !data.join(ACTIVE_WHISPER_FILE).exists() && !legacy.join(ACTIVE_MODEL_FILE).exists());
        assert!(!cache.join("diagnostics.log").exists() && !cache.join("dictation-1-0.wav").exists());
        assert!(unrelated.exists() && other_cache.exists());
        wipe_local_data(&data, &cache, Some(&legacy)).expect("a second wipe of an empty store succeeds");
        fs::remove_dir_all(&root).expect("remove test directory");
    }

    #[test]
    fn wipe_local_data_continues_after_an_error_and_reports_it() {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("test clock").as_nanos();
        let root = std::env::temp_dir().join(format!("voicely-wipe-error-{unique}"));
        let (data, cache) = (root.join("data"), root.join("cache"));
        fs::create_dir_all(data.join("whisper-models")).expect("create whisper dir"); fs::create_dir_all(&cache).expect("create cache dir");
        // A file in place of the directory makes the first removal fail.
        fs::write(data.join("text-models"), b"x").expect("write blocking file");
        fs::write(cache.join("diagnostics.log"), b"x").expect("write log");

        let result = wipe_local_data(&data, &cache, None);
        assert!(result.expect_err("wipe error").contains("Lokale Daten konnten nicht gelöscht werden"));
        assert!(!data.join("whisper-models").exists() && !cache.join("diagnostics.log").exists());
        fs::remove_dir_all(&root).expect("remove test directory");
    }

    #[test]
    fn delete_all_data_refuses_during_a_download_a_request_or_a_transcription_and_keeps_the_files() {
        let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("test clock").as_nanos();
        let root = std::env::temp_dir().join(format!("voicely-wipe-guard-{unique}"));
        let (data, cache) = (root.join("data"), root.join("cache"));
        fs::create_dir_all(data.join("text-models")).expect("create test directory"); fs::create_dir_all(&cache).expect("create cache directory");
        let model = data.join("text-models").join("model.gguf"); fs::write(&model, b"x").expect("write test model");
        let workers = LlmWorkerState::default(); let transcriptions = TranscriptionState::default();
        let idle = Mutex::new(HashSet::new());

        let running = Mutex::new(HashSet::from(["model".to_string()]));
        assert!(delete_all_data_now(&running, &workers, &transcriptions, &data, &cache, None).is_err());
        assert!(model.exists());

        // A benchmark or a preparing rewrite has no worker handle yet.
        workers.benchmarking.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(delete_all_data_now(&idle, &workers, &transcriptions, &data, &cache, None).is_err());
        workers.benchmarking.store(false, std::sync::atomic::Ordering::SeqCst);
        workers.preparing.lock().unwrap().insert("r0".into());
        assert!(delete_all_data_now(&idle, &workers, &transcriptions, &data, &cache, None).is_err());
        workers.preparing.lock().unwrap().clear();
        assert!(model.exists());

        let child = Command::new("sleep").arg("30").spawn().expect("spawn sleep");
        let entry = Arc::new(RunningTranscription { child: Mutex::new(child), cancelled: std::sync::atomic::AtomicBool::new(false) });
        transcriptions.running.lock().unwrap().insert("t1".into(), entry.clone());
        assert!(delete_all_data_now(&idle, &workers, &transcriptions, &data, &cache, None).is_err());
        assert!(model.exists());
        let _ = entry.child.lock().unwrap().kill(); let _ = entry.child.lock().unwrap().wait();
        transcriptions.running.lock().unwrap().clear();

        *workers.active.lock().unwrap() = Some(llm::test_handle(Duration::ZERO));
        let (sender, _receiver) = std::sync::mpsc::channel();
        workers.pending.lock().unwrap().insert("r1".into(), sender);
        assert!(delete_all_data_now(&idle, &workers, &transcriptions, &data, &cache, None).is_err());
        assert!(model.exists());
        workers.pending.lock().unwrap().clear();

        delete_all_data_now(&idle, &workers, &transcriptions, &data, &cache, None).expect("delete when idle");
        assert!(!model.exists());
        fs::remove_dir_all(&root).expect("remove test directory");
    }

    #[test]
    fn history_export_extension_follows_the_format_and_caps_the_size() {
        assert_eq!(history_export_extension("markdown", 10), Ok("md"));
        assert_eq!(history_export_extension("json", 10), Ok("json"));
        assert!(history_export_extension("html", 10).is_err());
        assert!(history_export_extension("json", 10 * 1024 * 1024 + 1).is_err());
    }

    #[test]
    fn history_export_target_adds_an_extension_only_when_missing() {
        let target = |name: &str| history_export_target(std::path::PathBuf::from(name), "md");
        assert_eq!(target("/tmp/a"), std::path::PathBuf::from("/tmp/a.md"));
        assert_eq!(target("/tmp/a.md"), std::path::PathBuf::from("/tmp/a.md"));
        assert_eq!(target("/tmp/a.MD"), std::path::PathBuf::from("/tmp/a.MD"));
        assert_eq!(target("/tmp/a.txt"), std::path::PathBuf::from("/tmp/a.txt"));
    }

    #[test]
    fn export_write_replaces_the_file_and_refuses_a_symlink() {
        let dir = std::env::temp_dir().join(format!("voicely-export-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("verlauf.md");
        write_export_atomically(&target, "eins").unwrap();
        write_export_atomically(&target, "zwei").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "zwei");
        assert!(!dir.join("verlauf.md.part").exists());
        let link = dir.join("link.md");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(write_export_atomically(&link, "drei").is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "zwei");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_import_reads_a_small_file_and_refuses_a_large_file_and_a_directory() {
        let dir = std::env::temp_dir().join(format!("voicely-import-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let small = dir.join("small.json");
        fs::write(&small, "{}").unwrap();
        assert_eq!(read_settings_import(&small), Ok("{}".to_string()));
        let large = dir.join("large.json");
        fs::write(&large, vec![b'a'; 1024 * 1024 + 1]).unwrap();
        assert!(read_settings_import(&large).is_err());
        assert!(read_settings_import(&dir).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn redact_diagnostic_paths_strips_home_directory_and_user_paths() {
        let log = "Failed to load /Users/alice/Library/Application Support/com.voicely.local/model.gguf\n\
                   Fallback path: /Users/bob.smith/models/test.bin\n\
                   Custom home: /Volumes/Work/carol/cache and /Volumes/Work/carol";
        let redacted = redact_diagnostic_paths(log, Some("/Volumes/Work/carol/"));
        assert!(!redacted.contains("alice"));
        assert!(!redacted.contains("bob.smith"));
        assert!(!redacted.contains("carol"));
        assert!(redacted.contains("~/Library/Application Support/com.voicely.local/model.gguf"));
        assert!(redacted.contains("~/models/test.bin"));
        assert!(redacted.contains("~/cache and ~"));
    }

    #[test]
    fn format_diagnostic_bundle_includes_version_readiness_and_redacted_log() {
        let bundle = format_diagnostic_bundle(
            "0.1.45",
            "whisper-small",
            Some("qwen3-1.7b"),
            &[
                ("whisper_ready", true),
                ("llm_worker_ready", false),
                ("accessibility_granted", true),
            ],
            "[2026-01-01 12:00:00]\nworker failed at /Users/marco/Library/Caches/com.voicely.local/diagnostics.log",
            Some("/Users/marco"),
        );
        assert!(bundle.contains("App-Version: 0.1.45"));
        assert!(bundle.contains(&format!("Architektur: {}", std::env::consts::ARCH)));
        assert!(bundle.contains("Aktives Whisper-Modell: whisper-small"));
        assert!(bundle.contains("Aktives Schreibmodell: qwen3-1.7b"));
        assert!(bundle.contains("- whisper_ready: true"));
        assert!(bundle.contains("- llm_worker_ready: false"));
        assert!(bundle.contains("- accessibility_granted: true"));
        assert!(bundle.contains("~/Library/Caches/com.voicely.local/diagnostics.log"));
        assert!(!bundle.contains("/Users/marco"));
        assert!(!bundle.contains("marco"));
    }

    fn build_test_wav(encoding: u16, channels: u16, sample_rate: u32, bits_per_sample: u16, samples: &[i16]) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let byte_rate = sample_rate * u32::from(channels) * u32::from(bits_per_sample) / 8;
        let block_align = channels * bits_per_sample / 8;
        let mut bytes = Vec::with_capacity(44 + data_len as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVE");
        bytes.extend_from_slice(b"fmt ");
        bytes.extend_from_slice(&16_u32.to_le_bytes());
        bytes.extend_from_slice(&encoding.to_le_bytes());
        bytes.extend_from_slice(&channels.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&byte_rate.to_le_bytes());
        bytes.extend_from_slice(&block_align.to_le_bytes());
        bytes.extend_from_slice(&bits_per_sample.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn validate_wav_bytes_rejects_non_wav_and_oversized_files() {
        let err = validate_wav_bytes(b"not a wav file", MAX_WAV_FILE_BYTES).unwrap_err();
        assert!(err.contains("keine gültige WAV-Datei"), "unexpected error: {err}");

        let valid = build_test_wav(1, 1, 16_000, 16, &[0_i16; 1_600]);
        let err = validate_wav_bytes(&valid, 64).unwrap_err();
        assert!(err.contains("zu groß"), "unexpected error: {err}");
    }

    #[test]
    fn validate_wav_bytes_rejects_unsupported_formats_and_empty_audio() {
        let three_channels = build_test_wav(1, 3, 16_000, 16, &[0_i16; 1_800]);
        let err = normalize_wav_bytes(&three_channels, MAX_WAV_FILE_BYTES).unwrap_err();
        assert!(err.contains("Mono- oder Stereo"), "unexpected error: {err}");

        let too_high_rate = build_test_wav(1, 1, 96_000, 16, &[0_i16; 1_600]);
        let err = normalize_wav_bytes(&too_high_rate, MAX_WAV_FILE_BYTES).unwrap_err();
        assert!(err.contains("8 kHz und 48 kHz"), "unexpected error: {err}");

        let too_low_rate = build_test_wav(1, 1, 4_000, 16, &[0_i16; 1_600]);
        assert!(normalize_wav_bytes(&too_low_rate, MAX_WAV_FILE_BYTES).is_err());

        let float_pcm = build_test_wav(3, 1, 16_000, 16, &[0_i16; 1_600]);
        assert!(normalize_wav_bytes(&float_pcm, MAX_WAV_FILE_BYTES).is_err());

        let eight_bit = build_test_wav(1, 1, 16_000, 8, &[0_i16; 1_600]);
        assert!(normalize_wav_bytes(&eight_bit, MAX_WAV_FILE_BYTES).is_err());

        let empty = build_test_wav(1, 1, 16_000, 16, &[]);
        assert!(normalize_wav_bytes(&empty, MAX_WAV_FILE_BYTES).is_err());
    }

    #[test]
    fn normalize_wav_bytes_passes_through_16khz_mono_without_resampling() {
        // 24_000 samples at 16 kHz = 1.5 seconds.
        let valid = build_test_wav(1, 1, 16_000, 16, &[100_i16; 24_000]);
        let duration = validate_wav_bytes(&valid, MAX_WAV_FILE_BYTES).expect("valid wav");
        assert!((duration - 1.5).abs() < 1e-6, "expected 1.5s, got {duration}");

        let (normalized, norm_duration) = normalize_wav_bytes(&valid, MAX_WAV_FILE_BYTES).expect("passthrough");
        assert!(matches!(normalized, std::borrow::Cow::Borrowed(_)), "already 16 kHz mono should not be re-encoded");
        assert_eq!(normalized.as_ref(), valid.as_slice());
        assert!((norm_duration - 1.5).abs() < 1e-6, "expected 1.5s, got {norm_duration}");
    }

    #[test]
    fn normalize_wav_bytes_converts_48khz_stereo_to_16khz_mono() {
        // 48_000 stereo frames at 48 kHz = 1.0 second; left = 1000, right = 3000 -> downmixed mono = 2000.
        let mut stereo_samples = Vec::with_capacity(48_000 * 2);
        for _ in 0..48_000 {
            stereo_samples.push(1_000_i16);
            stereo_samples.push(3_000_i16);
        }
        let wav = build_test_wav(1, 2, 48_000, 16, &stereo_samples);
        let (converted, duration) = normalize_wav_bytes(&wav, MAX_WAV_FILE_BYTES).expect("48 kHz stereo conversion");
        assert!((duration - 1.0).abs() < 1e-6, "expected 1.0s, got {duration}");

        let parsed = parse_wav_bytes(converted.as_ref(), MAX_WAV_FILE_BYTES).expect("converted wav must parse");
        assert_eq!(parsed.channels, 1);
        assert_eq!(parsed.sample_rate, 16_000);
        assert_eq!(parsed.frame_count(), 16_000);

        let decoded = decode_pcm16_to_mono(parsed.pcm_bytes, parsed.channels);
        assert_eq!(decoded.len(), 16_000);
        assert!(decoded.iter().all(|&s| s == 2_000), "expected all downmixed samples to equal 2000");
    }

    #[test]
    fn normalize_wav_bytes_resamples_44100hz_mono_to_16khz_mono() {
        // 44_100 mono samples at 44.1 kHz = 1.0 second.
        let samples: Vec<i16> = (0..44_100)
            .map(|i| ((i as f64 / 44_100.0) * 10_000.0).round() as i16)
            .collect();
        let wav = build_test_wav(1, 1, 44_100, 16, &samples);
        let (converted, duration) = normalize_wav_bytes(&wav, MAX_WAV_FILE_BYTES).expect("44.1 kHz mono conversion");
        assert!((duration - 1.0).abs() < 1e-6, "expected 1.0s, got {duration}");

        let parsed = parse_wav_bytes(converted.as_ref(), MAX_WAV_FILE_BYTES).expect("converted wav must parse");
        assert_eq!(parsed.channels, 1);
        assert_eq!(parsed.sample_rate, 16_000);
        assert_eq!(parsed.frame_count(), 16_000);

        let decoded = decode_pcm16_to_mono(parsed.pcm_bytes, parsed.channels);
        assert_eq!(decoded.first().copied(), Some(0));
        assert!((decoded[8_000] - 5_000).abs() <= 2, "midpoint sample should be ~5000, got {}", decoded[8_000]);
    }

    #[test]
    fn decode_pcm16_to_mono_averages_extreme_stereo_values_without_overflow() {
        let wav = build_test_wav(1, 2, 16_000, 16, &[i16::MAX, i16::MAX, i16::MIN, i16::MIN, -100, 100]);
        let (converted, duration) = normalize_wav_bytes(&wav, MAX_WAV_FILE_BYTES).expect("16 kHz stereo downmix");
        assert!((duration - (3.0 / 16_000.0)).abs() < 1e-9);
        let parsed = parse_wav_bytes(converted.as_ref(), MAX_WAV_FILE_BYTES).expect("converted wav must parse");
        assert_eq!(parsed.channels, 1);
        assert_eq!(parsed.sample_rate, 16_000);
        assert_eq!(decode_pcm16_to_mono(parsed.pcm_bytes, 1), vec![i16::MAX, i16::MIN, 0]);
    }
}
