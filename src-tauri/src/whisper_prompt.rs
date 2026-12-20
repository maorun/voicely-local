//! Initial prompt for the Whisper worker.
//!
//! The prompt lists personal terms (dictionary entries and approved terms learned from corrections), so that Whisper
//! writes names and technical words correctly. It comes from private data. It therefore travels through the worker's
//! stdin and never through its arguments, which other local processes can read with `ps`.
//! `run_cancellable` in `lib.rs` starts the worker and writes the cleaned prompt to its stdin.

/// Hard safety cap in characters. The frontend (`buildWhisperPrompt`) applies the real, smaller budget;
/// this cap only protects the worker from an oversized request.
pub const HARD_CAP_CHARS: usize = 1_000;

/// Cleans the prompt: control characters and whitespace runs become one space, and an oversized prompt is cut at a word
/// boundary. An empty result means no prompt.
pub fn sanitize(prompt: Option<&str>) -> Option<String> {
    let cleaned: String = prompt?.chars().map(|character| if character.is_control() { ' ' } else { character }).collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= HARD_CAP_CHARS { return (!collapsed.is_empty()).then_some(collapsed); }
    let cut: String = collapsed.chars().take(HARD_CAP_CHARS).collect();
    // The last word is complete when a space follows the cut. Only a word that the cut splits is dropped.
    let word_is_complete = collapsed.chars().nth(HARD_CAP_CHARS) == Some(' ');
    let kept = if word_is_complete { cut.as_str() } else { cut.rsplit_once(' ').map(|(head, _)| head).unwrap_or(&cut) };
    let trimmed = kept.trim_end_matches(',').trim().to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prompt_is_cleaned_before_it_reaches_the_worker() {
        assert_eq!(sanitize(Some("Kubernetes,  Voicely\nLocal\t\u{7}Typeless")).as_deref(), Some("Kubernetes, Voicely Local Typeless"));
        assert_eq!(sanitize(Some("  \n \t")), None);
        assert_eq!(sanitize(None), None);
    }

    #[test]
    fn an_oversized_prompt_is_cut_at_a_word_boundary() {
        let long = (0..400).map(|index| format!("Begriff{index}")).collect::<Vec<_>>().join(", ");
        let prompt = sanitize(Some(&long)).expect("prompt");
        assert!(prompt.chars().count() <= HARD_CAP_CHARS);
        assert!(long.starts_with(&prompt));
        assert!(long[prompt.len()..].starts_with(',') || long[prompt.len()..].starts_with(' '));
    }

    #[test]
    fn a_cut_on_a_word_boundary_keeps_the_last_word() {
        // 995 filler characters, a space and two short words: the first 1000 characters end exactly after the word `bbbb`.
        let exact = format!("{} {}", "a".repeat(HARD_CAP_CHARS - 5), "bbbb cccc");
        assert_eq!(exact.chars().nth(HARD_CAP_CHARS), Some(' '));
        let prompt = sanitize(Some(&exact)).expect("prompt");
        assert!(prompt.ends_with("bbbb"), "{prompt}");
        // A cut inside a word still drops the split word.
        let inside = format!("{} {}", "a".repeat(HARD_CAP_CHARS - 5), "bbbbbbbb");
        assert_eq!(sanitize(Some(&inside)).expect("prompt"), "a".repeat(HARD_CAP_CHARS - 5));
    }

    /// Fake worker: prints the argument count and the three arguments, then the content of stdin.
    #[cfg(unix)]
    fn fake_worker() -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let directory = std::env::temp_dir().join(format!("voicely-whisper-prompt-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("time").as_nanos()));
        std::fs::create_dir_all(&directory).expect("directory");
        let path = directory.join("fake-worker.sh");
        std::fs::write(&path, "#!/bin/sh\nprintf '%s|%s|%s|%s|' \"$#\" \"$1\" \"$2\" \"$3\"\ncat\n").expect("script");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).expect("permissions");
        path
    }

    #[cfg(unix)]
    #[test]
    fn the_worker_receives_the_prompt_on_stdin_and_never_in_its_arguments() {
        use std::process::Command;
        let worker = fake_worker();
        let run = |language: &str, prompt: Option<&str>| {
            let mut command = Command::new(&worker);
            command.args(["model.bin", "audio.wav", language]);
            let output = crate::run_cancellable(&crate::TranscriptionState::default(), None, prompt, std::time::Duration::from_secs(30), command).expect("run");
            String::from_utf8_lossy(&output.stdout).to_string()
        };
        // Exactly three arguments, and the cleaned prompt text arrives after them through stdin.
        assert_eq!(run("de", Some("Kubernetes,  Voicely")), "3|model.bin|audio.wav|de|Kubernetes, Voicely");
        // Without a prompt, stdin is closed at once, so the worker reads an empty input and does not wait.
        assert_eq!(run("auto", None), "3|model.bin|audio.wav|auto|");
        assert_eq!(run("auto", Some("  \n ")), "3|model.bin|audio.wav|auto|");
        let _ = std::fs::remove_dir_all(worker.parent().expect("parent"));
    }
}
