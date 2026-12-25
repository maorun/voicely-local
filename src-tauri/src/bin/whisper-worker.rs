use serde::{Deserialize, Serialize};
use std::{env, fs, io::{self, BufRead, IsTerminal, Read, Write}, process::Command, time::Instant};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

#[derive(Serialize)]
struct WorkerResult<'a> {
    text: &'a str,
    language: &'a str,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ServeRequest {
    Transcribe {
        id: String,
        audio_path: String,
        #[serde(default)]
        language: Option<String>,
        #[serde(default)]
        prompt: Option<String>,
    },
    Shutdown,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ServeResponse<'a> {
    Ready,
    Result { id: &'a str, text: &'a str, language: &'a str },
    Error { id: &'a str, message: String },
}

fn emit(response: ServeResponse<'_>) {
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "{}", serde_json::to_string(&response).unwrap());
    let _ = stdout.flush();
}

fn wav_to_samples(data: &[u8]) -> Result<Vec<f32>, String> {
    if data.len() < 44 || &data[0..4] != b"RIFF" || &data[8..12] != b"WAVE" { return Err("Ungültiges WAV-Audioformat.".into()); }
    let mut index = 12; let mut format = None; let mut samples = None;
    while index + 8 <= data.len() {
        let id = &data[index..index + 4]; let length = u32::from_le_bytes(data[index + 4..index + 8].try_into().unwrap()) as usize; index += 8;
        if index + length > data.len() { return Err("Beschädigte WAV-Datei.".into()); }
        if id == b"fmt " && length >= 16 { format = Some((u16::from_le_bytes(data[index..index+2].try_into().unwrap()), u16::from_le_bytes(data[index+2..index+4].try_into().unwrap()), u16::from_le_bytes(data[index+14..index+16].try_into().unwrap()))); }
        if id == b"data" { samples = Some(&data[index..index + length]); } index += length + length % 2;
    }
    let (encoding, channels, bit_depth) = format.ok_or("WAV-Formatinformationen fehlen.")?;
    if encoding != 1 || channels != 1 || bit_depth != 16 { return Err("Erwartet wird Mono-PCM mit 16 Bit.".into()); }
    Ok(samples.ok_or("WAV-Audiodaten fehlen.")?.chunks_exact(2).map(|chunk| i16::from_le_bytes([chunk[0], chunk[1]]) as f32 / i16::MAX as f32).collect())
}

/// Upper bound for the prompt that the worker reads from stdin. The main process limits the prompt as well.
const MAX_PROMPT_BYTES: u64 = 4 * 1024;

/// Bounds and trims a prompt string. A size cut can split a multi-byte character; strip any trailing U+FFFD.
fn clean_prompt(prompt: Option<&str>) -> Option<String> {
    let bytes = prompt?.as_bytes();
    let bounded = if bytes.len() > MAX_PROMPT_BYTES as usize { &bytes[..MAX_PROMPT_BYTES as usize] } else { bytes };
    let text = String::from_utf8_lossy(bounded).trim().trim_end_matches('\u{FFFD}').trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// Reads the Whisper initial prompt from `reader`. It comes through stdin, not through the arguments, because other
/// local processes can read arguments with `ps`. Blank or unreadable input means no prompt.
fn initial_prompt(reader: impl Read) -> Option<String> {
    let mut bytes = Vec::new();
    reader.take(MAX_PROMPT_BYTES).read_to_end(&mut bytes).ok()?;
    // The size limit can split a multi-byte character. Lossy decoding then ends with U+FFFD, which Whisper would read as text.
    let text = String::from_utf8_lossy(&bytes).trim().trim_end_matches('\u{FFFD}').trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// Thread count when the performance core count is unknown.
const DEFAULT_THREADS: i32 = 4;
const MIN_THREADS: u32 = 2;
const MAX_THREADS: u32 = 8;

/// Maps the performance core count to the Whisper thread count: 2 to 8, and 4 when the value is missing or zero.
fn threads_for(performance_cores: Option<u32>) -> i32 {
    match performance_cores {
        Some(cores) if cores > 0 => cores.clamp(MIN_THREADS, MAX_THREADS) as i32,
        _ => DEFAULT_THREADS,
    }
}

/// Reads the performance core count with `sysctl hw.perflevel0.physicalcpu`. Intel Macs and failures return `None`.
fn performance_cores() -> Option<u32> {
    let output = Command::new("/usr/sbin/sysctl").args(["-n", "hw.perflevel0.physicalcpu"]).output().ok()?;
    if !output.status.success() { return None; }
    parse_performance_cores(&String::from_utf8_lossy(&output.stdout))
}

/// Parses the `sysctl -n` output. Empty, negative or non-numeric text means an unknown core count.
fn parse_performance_cores(text: &str) -> Option<u32> { text.trim().parse().ok() }

fn whisper_threads() -> i32 { threads_for(performance_cores()) }

/// Fixed synthetic sample (5 s, 16 kHz): a quiet tone plus deterministic noise. It contains no speech and no user audio.
fn benchmark_samples() -> Vec<f32> {
    let mut seed = 0x2545_F491_u32;
    (0..16_000 * 5).map(|index| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let noise = (seed >> 16) as f32 / 65_535.0 - 0.5;
        0.05 * (index as f32 * 220.0 * std::f32::consts::TAU / 16_000.0).sin() + 0.02 * noise
    }).collect()
}

/// Benchmark mode: load the model and decode the fixed sample. The output holds timings only, never recognized text.
fn benchmark(model: &str) -> Result<(), String> {
    let threads = whisper_threads();
    let load_start = Instant::now();
    let context = WhisperContext::new_with_params(model, WhisperContextParameters::default()).map_err(|e| e.to_string())?;
    let mut state = context.create_state().map_err(|e| e.to_string())?;
    let load_ms = load_start.elapsed().as_millis() as u64;
    let mut parameters = FullParams::new(SamplingStrategy::Greedy { best_of: 1 }); parameters.set_n_threads(threads); parameters.set_translate(false); parameters.set_temperature(0.0); parameters.set_suppress_blank(true); parameters.set_suppress_nst(true); parameters.set_language(None); parameters.set_detect_language(true);
    let run_start = Instant::now();
    state.full(parameters, &benchmark_samples()).map_err(|e| format!("Benchmark der Transkription fehlgeschlagen: {e}"))?;
    let run_ms = run_start.elapsed().as_millis() as u64;
    print!("{}", serde_json::json!({ "loadMs": load_ms, "runMs": run_ms, "threads": threads })); Ok(())
}

/// Transcribes a single WAV file using an already loaded `WhisperContext`.
fn transcribe_audio(context: &WhisperContext, audio_path: &str, language: &str, prompt: Option<&str>, threads: i32) -> Result<(String, String), String> {
    let audio = fs::read(audio_path).map_err(|e| format!("Audio konnte nicht gelesen werden: {e}"))?;
    let samples = wav_to_samples(&audio)?;
    if samples.is_empty() { return Err("Die Aufnahme enthielt keine Audiodaten. Bitte sprich etwas länger.".into()); }
    let mut state = context.create_state().map_err(|e| e.to_string())?;
    let mut parameters = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    parameters.set_n_threads(threads);
    parameters.set_translate(false);
    parameters.set_temperature(0.0);
    parameters.set_suppress_blank(true);
    parameters.set_suppress_nst(true);
    if language == "auto" {
        parameters.set_language(None);
        parameters.set_detect_language(true);
    } else {
        parameters.set_language(Some(language));
    }
    if let Some(prompt) = prompt { parameters.set_initial_prompt(prompt); }
    state.full(parameters, &samples).map_err(|e| format!("Lokale Transkription fehlgeschlagen: {e}"))?;
    let text = state.as_iter().filter_map(|segment| segment.to_str().ok()).collect::<Vec<_>>().join("");
    let trimmed = text.trim();
    if trimmed.is_empty() { return Err("Whisper hat keinen Text erkannt.".into()); }
    let detected_language = if language != "auto" {
        language.to_string()
    } else {
        let lang_id = state.full_lang_id_from_state();
        whisper_rs::get_lang_str(lang_id).unwrap_or("de").to_string()
    };
    Ok((trimmed.to_string(), detected_language))
}

/// Persistent worker mode: loads `WhisperContext` once, signals readiness, and serves JSON-line requests from stdin.
fn serve(model: &str) -> Result<(), String> {
    let threads = whisper_threads();
    let context = WhisperContext::new_with_params(model, WhisperContextParameters::default()).map_err(|e| e.to_string())?;
    emit(ServeResponse::Ready);
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut line = String::new();
    loop {
        line.clear();
        let read = reader.read_line(&mut line).map_err(|e| e.to_string())?;
        if read == 0 { break; }
        let trimmed = line.trim();
        if trimmed.is_empty() { continue; }
        let request: ServeRequest = match serde_json::from_str(trimmed) {
            Ok(request) => request,
            Err(error) => {
                emit(ServeResponse::Error { id: "", message: format!("Ungültige Anfrage: {error}") });
                continue;
            }
        };
        match request {
            ServeRequest::Shutdown => break,
            ServeRequest::Transcribe { id, audio_path, language, prompt } => {
                let lang = language.as_deref().map(str::trim).filter(|value| !value.is_empty()).unwrap_or("auto");
                let cleaned_prompt = clean_prompt(prompt.as_deref());
                match transcribe_audio(&context, &audio_path, lang, cleaned_prompt.as_deref(), threads) {
                    Ok((text, detected_language)) => emit(ServeResponse::Result { id: &id, text: &text, language: &detected_language }),
                    Err(message) => emit(ServeResponse::Error { id: &id, message }),
                }
            }
        }
    }
    Ok(())
}

fn main() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let model = args.next().ok_or("Modellpfad fehlt.")?;
    let input = args.next().ok_or("Audiopfad fehlt.")?;
    if input == "--benchmark" { return benchmark(&model); }
    if input == "--serve" { return serve(&model); }
    let language = args.next().unwrap_or_else(|| "auto".into());
    // The main process always closes stdin after the prompt. A terminal means a manual start, so the worker must not wait for input.
    let prompt = if io::stdin().is_terminal() { None } else { initial_prompt(io::stdin()) };
    let context = WhisperContext::new_with_params(&model, WhisperContextParameters::default()).map_err(|e| e.to_string())?;
    let (text, detected_language) = transcribe_audio(&context, &input, &language, prompt.as_deref(), whisper_threads())?;
    let output = WorkerResult {
        text: &text,
        language: &detected_language,
    };
    let json = serde_json::to_string(&output).map_err(|e| format!("Ergebnis konnte nicht formatiert werden: {e}"))?;
    print!("{}", json); Ok(())
}

#[cfg(test)]
mod tests {
    use super::{clean_prompt, initial_prompt, parse_performance_cores, threads_for, ServeRequest, ServeResponse, MAX_PROMPT_BYTES};

    #[test]
    fn the_thread_count_follows_the_performance_cores_inside_2_to_8() {
        assert_eq!(threads_for(None), 4);
        assert_eq!(threads_for(Some(0)), 4);
        assert_eq!(threads_for(Some(1)), 2);
        assert_eq!(threads_for(Some(6)), 6);
        assert_eq!(threads_for(Some(12)), 8);
    }

    #[test]
    fn garbled_sysctl_output_gives_an_unknown_core_count() {
        assert_eq!(parse_performance_cores("12\n"), Some(12));
        for text in ["", "\n", "abc", "-4", "4 cores"] { assert_eq!(parse_performance_cores(text), None, "{text:?}"); }
        assert_eq!(threads_for(parse_performance_cores("")), 4);
    }

    #[test]
    fn the_worker_reads_the_vocabulary_prompt_from_stdin() {
        assert_eq!(initial_prompt(" Kubernetes, Voicely \n".as_bytes()).as_deref(), Some("Kubernetes, Voicely"));
        assert_eq!(initial_prompt("  \n".as_bytes()), None);
        assert_eq!(initial_prompt("".as_bytes()), None);
    }

    #[test]
    fn a_size_cut_inside_a_character_leaves_no_replacement_character() {
        // The 2-byte character `ä` starts at byte 4095, so the 4096-byte limit keeps only its first byte.
        let input = format!("{}ä", "a".repeat(MAX_PROMPT_BYTES as usize - 1));
        assert_eq!(initial_prompt(input.as_bytes()), Some("a".repeat(MAX_PROMPT_BYTES as usize - 1)));
        assert_eq!(clean_prompt(Some(&input)), Some("a".repeat(MAX_PROMPT_BYTES as usize - 1)));
    }

    #[test]
    fn the_worker_limits_the_prompt_size() {
        let long = "a".repeat(10_000);
        assert_eq!(initial_prompt(long.as_bytes()).map(|prompt| prompt.len()), Some(MAX_PROMPT_BYTES as usize));
        assert_eq!(clean_prompt(Some(&long)).map(|prompt| prompt.len()), Some(MAX_PROMPT_BYTES as usize));
    }

    #[test]
    fn serve_protocol_serializes_and_parses_requests_and_responses() {
        let req: ServeRequest = serde_json::from_str(r#"{"type":"transcribe","id":"r1","audio_path":"/tmp/a.wav","language":"de","prompt":"Voicely"}"#).expect("transcribe");
        match req {
            ServeRequest::Transcribe { id, audio_path, language, prompt } => {
                assert_eq!(id, "r1");
                assert_eq!(audio_path, "/tmp/a.wav");
                assert_eq!(language.as_deref(), Some("de"));
                assert_eq!(prompt.as_deref(), Some("Voicely"));
            }
            ServeRequest::Shutdown => panic!("expected transcribe"),
        }
        let req_null: ServeRequest = serde_json::from_str(r#"{"type":"transcribe","id":"r2","audio_path":"/tmp/b.wav","language":"auto","prompt":null}"#).expect("transcribe null prompt");
        assert!(matches!(req_null, ServeRequest::Transcribe { prompt: None, .. }));
        let shutdown: ServeRequest = serde_json::from_str(r#"{"type":"shutdown"}"#).expect("shutdown");
        assert!(matches!(shutdown, ServeRequest::Shutdown));

        assert_eq!(serde_json::to_string(&ServeResponse::Ready).unwrap(), r#"{"type":"ready"}"#);
        assert_eq!(
            serde_json::to_string(&ServeResponse::Result { id: "r1", text: "Hallo", language: "de" }).unwrap(),
            r#"{"type":"result","id":"r1","text":"Hallo","language":"de"}"#
        );
        assert_eq!(
            serde_json::to_string(&ServeResponse::Error { id: "r1", message: "Fehler".into() }).unwrap(),
            r#"{"type":"error","id":"r1","message":"Fehler"}"#
        );
    }
}
