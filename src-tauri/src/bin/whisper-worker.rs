use serde::Serialize;
use std::{env, fs};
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

/// Reads the optional fourth argument as the path of the prompt file and returns its trimmed text. A blank file means no prompt.
fn initial_prompt(path: Option<String>) -> Result<Option<String>, String> {
    let Some(path) = path else { return Ok(None) };
    let text = fs::read_to_string(&path).map_err(|e| format!("Wörterbuch-Hinweis konnte nicht gelesen werden: {e}"))?;
    Ok(Some(text.trim().to_string()).filter(|value| !value.is_empty()))
}

fn main() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let model = args.next().ok_or("Modellpfad fehlt.")?; let input = args.next().ok_or("Audiopfad fehlt.")?; let language = args.next().unwrap_or_else(|| "auto".into()); let prompt = initial_prompt(args.next())?;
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
    use super::initial_prompt;

    #[test]
    fn the_worker_reads_the_dictionary_prompt_from_the_request_file() {
        let path = std::env::temp_dir().join(format!("voicely-worker-prompt-{}.txt", std::process::id()));
        let argument = path.to_string_lossy().into_owned();
        std::fs::write(&path, " Kubernetes, Voicely \n").expect("write prompt");
        assert_eq!(initial_prompt(Some(argument.clone())).expect("read").as_deref(), Some("Kubernetes, Voicely"));
        std::fs::write(&path, "  \n").expect("write blank prompt");
        assert_eq!(initial_prompt(Some(argument.clone())).expect("read"), None);
        let _ = std::fs::remove_file(&path);
        assert!(initial_prompt(Some(argument)).is_err());
        assert_eq!(initial_prompt(None).expect("none"), None);
    }
}
