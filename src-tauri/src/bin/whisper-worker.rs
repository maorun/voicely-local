use serde::Serialize;
use std::{env, fs, io::{self, IsTerminal, Read}, time::Instant};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

#[derive(Serialize)]
struct WorkerResult<'a> {
    text: &'a str,
    language: &'a str,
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

/// Reads the Whisper initial prompt from `reader`. It comes through stdin, not through the arguments, because other
/// local processes can read arguments with `ps`. Blank or unreadable input means no prompt.
fn initial_prompt(reader: impl Read) -> Option<String> {
    let mut bytes = Vec::new();
    reader.take(MAX_PROMPT_BYTES).read_to_end(&mut bytes).ok()?;
    // The size limit can split a multi-byte character. Lossy decoding then ends with U+FFFD, which Whisper would read as text.
    let text = String::from_utf8_lossy(&bytes).trim().trim_end_matches('\u{FFFD}').trim().to_string();
    (!text.is_empty()).then_some(text)
}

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
    let load_start = Instant::now();
    let context = WhisperContext::new_with_params(model, WhisperContextParameters::default()).map_err(|e| e.to_string())?;
    let mut state = context.create_state().map_err(|e| e.to_string())?;
    let load_ms = load_start.elapsed().as_millis() as u64;
    let mut parameters = FullParams::new(SamplingStrategy::Greedy { best_of: 1 }); parameters.set_n_threads(4); parameters.set_translate(false); parameters.set_temperature(0.0); parameters.set_suppress_blank(true); parameters.set_suppress_nst(true); parameters.set_language(None); parameters.set_detect_language(true);
    let run_start = Instant::now();
    state.full(parameters, &benchmark_samples()).map_err(|e| format!("Benchmark der Transkription fehlgeschlagen: {e}"))?;
    let run_ms = run_start.elapsed().as_millis() as u64;
    print!("{}", serde_json::json!({ "loadMs": load_ms, "runMs": run_ms })); Ok(())
}

fn main() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let model = args.next().ok_or("Modellpfad fehlt.")?;
    let input = args.next().ok_or("Audiopfad fehlt.")?;
    if input == "--benchmark" { return benchmark(&model); }
    let language = args.next().unwrap_or_else(|| "auto".into());
    // The main process always closes stdin after the prompt. A terminal means a manual start, so the worker must not wait for input.
    let prompt = if io::stdin().is_terminal() { None } else { initial_prompt(io::stdin()) };
    let audio = fs::read(input).map_err(|e| format!("Audio konnte nicht gelesen werden: {e}"))?;
    let context = WhisperContext::new_with_params(&model, WhisperContextParameters::default()).map_err(|e| e.to_string())?;
    let mut state = context.create_state().map_err(|e| e.to_string())?;
    let mut parameters = FullParams::new(SamplingStrategy::Greedy { best_of: 1 }); parameters.set_n_threads(4); parameters.set_translate(false); parameters.set_temperature(0.0); parameters.set_suppress_blank(true); parameters.set_suppress_nst(true);
    if language == "auto" {
        parameters.set_language(None);
        parameters.set_detect_language(true);
    } else {
        parameters.set_language(Some(&language));
    }
    if let Some(prompt) = prompt.as_deref() { parameters.set_initial_prompt(prompt); }
    let samples = wav_to_samples(&audio)?;
    if samples.is_empty() { return Err("Die Aufnahme enthielt keine Audiodaten. Bitte sprich etwas länger.".into()); }
    state.full(parameters, &samples).map_err(|e| format!("Lokale Transkription fehlgeschlagen: {e}"))?;
    let text = state.as_iter().filter_map(|segment| segment.to_str().ok()).collect::<Vec<_>>().join("");
    if text.trim().is_empty() { return Err("Whisper hat keinen Text erkannt.".into()); }
    let detected_language = if language != "auto" {
        language.as_str()
    } else {
        let lang_id = state.full_lang_id_from_state();
        whisper_rs::get_lang_str(lang_id).unwrap_or("de")
    };
    let output = WorkerResult {
        text: text.trim(),
        language: detected_language,
    };
    let json = serde_json::to_string(&output).map_err(|e| format!("Ergebnis konnte nicht formatiert werden: {e}"))?;
    print!("{}", json); Ok(())
}

#[cfg(test)]
mod tests {
    use super::{initial_prompt, MAX_PROMPT_BYTES};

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
    }

    #[test]
    fn the_worker_limits_the_prompt_size() {
        let long = "a".repeat(10_000);
        assert_eq!(initial_prompt(long.as_bytes()).map(|prompt| prompt.len()), Some(MAX_PROMPT_BYTES as usize));
    }
}
