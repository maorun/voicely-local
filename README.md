# Voicely Local

A privacy-first, local desktop voice-writing assistant for macOS. Speak naturally, let Voicely transcribe locally, clean up dictated text, apply local writing transformations, and paste the result into the app you are already using.

## Highlights

- **Local transcription:** bundled Whisper Small model; dictated audio is processed on-device.
- **Local writing assistant:** optional Qwen GGUF models run through a local Metal-accelerated worker.
- **System-wide dictation:** configurable global shortcut with toggle and push-to-talk modes.
- **Smart dictation cleanup:** punctuation, filler words, French and Spanish spoken punctuation and fillers (other languages get only the whitespace cleanup), repetitions, spoken self-corrections, known Whisper hallucination phrases at the transcript end, spoken German and English numbers from 13 as digits ("zwölf Uhr dreißig" becomes "12:30 Uhr", "twenty three dollars" becomes "23 dollars"), spoken German and English bullet lists ("Stichpunkt … nächster Punkt …", "bullet point … next bullet …"), and a personal dictionary with a validated table editor and live preview.
- **Profiles per application:** a local list of profiles. Each profile holds an app name, a tone, a processing level, a language and an optional automatic-paste switch (global setting, always or never). A profile with "never" keeps the text in the editor. The app reads the frontmost app when a dictation starts, and applies the matching profile. An app without a profile uses the default settings.
- **Recognition vocabulary:** the written side of the personal dictionary and approved terms from Hindsight suggestions bias Whisper as a length-limited initial prompt, so names and technical terms come out right. The prompt stays on the device and goes to the worker through stdin. Hindsight terms need your approval first.
- **Automatic paste:** optionally paste the completed dictation into the active macOS app, or into a target app that you pick from your custom app commands (Settings > Sprachbefehle). The app activates and receives the focus before the paste. A missing target app shows an error and keeps the text in the editor.
- **Insert at the cursor:** the optional setting "Diktat an Cursor einfügen" (off by default) puts a new dictation at the cursor of the editor, or over the selection, with one space between the words. The earlier text stays. With the setting off, a new dictation replaces the editor text. A rewrite or a history entry resets the stored cursor, so the next dictation goes to the end.
- **Microphone test in the onboarding:** after the permission step, the onboarding shows the selected input device and a live level meter. It shows a hint when the level stays below the speech threshold for 5 seconds. The test stores nothing, and it stops the stream when the step ends.
- **Light and dark appearance:** the main window, the onboarding and the dictation overlay follow the macOS appearance by default, or use an explicit Light (`Hell`) or Dark (`Dunkel`) override from settings. Each text color keeps a contrast ratio of 4.5:1 or more.
- **Multi-monitor overlay:** the floating dictation bar follows the focused window, with a safe screen-center fallback.
- **Text model idle time:** the text model worker stays in memory for 1, 5 (default) or 15 minutes without a request. The button "Textmodell entladen" in the model settings ends an idle worker at once. The app never ends a worker during a running rewrite.
- **Menu-bar item:** a macOS tray icon shows idle, recording and processing/rewriting, and its menu starts or stops a dictation, pastes the last dictation again ("Letztes Diktat einfügen", enabled with a history entry and the Accessibility permission, through the clipboard restore — also available as a local voice command via "letztes Diktat einfügen", "wiederhole letztes Diktat", "paste last dictation" or "repeat last dictation"; built-in voice commands also toggle auto-paste via "Auto-Paste an/aus" or "auto paste on/off" and clear the editor via "Editor leeren", "Text leeren" or "clear editor") and opens the main window. The icon state carries no text.
- **Configurable audio:** input device, noise suppression, echo cancellation, gain control, and a long silence timeout. An optional pre-roll buffer (off by default) keeps the last second of microphone audio in memory only while the app is idle, so the first word survives the start delay. It keeps the macOS microphone indicator on, and the buffer is discarded when a recording stops. When the microphone disconnects during a recording, for example an unplugged headset, the app stops the recording, transcribes the audio from before the loss and shows "Mikrofon getrennt".
- **Maximum recording length:** a toggle recording stops and transcribes itself after a configurable length (5 to 60 minutes, 10 minutes by default), independent of the silence timeout. The dictation overlay shows a warning 30 seconds before the automatic stop, so a forgotten recording never grows without end.
- **Recording sound:** a short local tone marks the recording start and the recording stop (on by default for new installs, switch it off in the settings; an existing install with the pre-roll on keeps the sound off). The start tone ends before the capture begins and the stop tone plays after the capture closed, so the tone never enters the recording. With the sound on, the app does not open the pre-roll buffer, and the settings disable the pre-roll option. A stuck audio output never blocks a recording.
- **Own rewrite actions:** a local list of personal writing actions, each with a name and an instruction (for example "write a short bug report"). Each action adds a button next to the built-in rewrite actions and runs through the same local text model with streamed output. Delete an action in the settings and its button disappears at once. The list stays on the device.
- **Undo a rewrite:** after one or more completed rewrites, the button "Rückgängig" (or `⇧⌘Z`) steps back through up to 5 chained rewrites until the original text. The undo stack clears at the next manual edit or dictation. The previous texts stay in memory only. The app writes them to neither the history nor `localStorage`.
- **Cancel with Escape:** Escape discards a recording, stops a running transcription and stops a rewrite. The editor text stays unchanged and no history entry is written. Escape works while the Voicely window or the dictation overlay has the focus; the overlay button works at any time. A transcription also stops on its own after a deadline of 30 seconds plus 3 times the recording length. The app then ends the Whisper worker and shows an error, and the editor text stays unchanged.
- **Local history and stats:** text-only history, word counts, dictation WPM, and a per-day view with word count, dictation count and median WPM. Audio is never stored. Settings limit the history by entry count (default 100) and by age in days (default off); Voicely deletes each entry over a limit on load and on write. A pin button keeps an entry: pinned entries ignore both limits and do not count against the entry limit. "Alle löschen" removes pinned entries too. The history view exports the shown entries as Markdown or JSON to a file that you select. The export holds text and metadata only (the JSON export includes the `pinned` flag), never audio.
- **Settings export and import:** the settings view writes your preferences, dictionary, vocabulary, voice commands, app profiles, rewrite actions and shortcuts to a JSON file that you select, and reads such a file back with a schema check. An unknown or invalid field keeps its default value. An imported shortcut goes through the atomic registration; when the accelerator is unavailable, the active shortcut stays and a message appears. The file never holds dictations, the microphone, the correction memory or the history limits.
- **Safe model management:** optional text models are explicitly downloaded, resumable, cancellable, and SHA-256 validated. Interrupted downloads stay listed in the settings with their size and offer a resume and a discard action.
- **Update check on request:** the button "Nach Updates suchen" in the system status reads the latest release tag of the project repository from GitHub and compares it with the installed version. The app shows "up to date", or a link to the release page for a higher version. The check runs only after a click. The request carries no identifier, no version and no cookie, and the app starts no automatic check.

## Privacy

Voicely is designed to keep sensitive content on the device:

- No dictated audio is uploaded.
- No transcripts or writing-model prompts are sent to a cloud API.
- Audio is not stored in history.
- Optional text models are downloaded only after a user action.
- The only request without a download is the update check. It runs only after a click on "Nach Updates suchen" and sends no identifier.
- Diagnostics are local, capped in size, can be cleared from the app, and can be saved as a redacted local `.txt` diagnostic bundle (with home-directory usernames stripped).
- "Alle lokalen Daten löschen" in the settings removes the history, the settings, the diagnostics log, each downloaded model, each unfinished download and each verification marker after a confirmation. The bundled Whisper Small model stays, and the onboarding starts again. The correction memory and the login-start preference stay; change them separately in the settings.

## Requirements

- macOS on Apple Silicon (the current release target is `aarch64-apple-darwin`)
- Node.js 24+
- Rust/Cargo
- Xcode Command Line Tools and CMake

```bash
xcode-select --install
brew install cmake
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

## Development

Install JavaScript dependencies:

```bash
npm ci
```

Prepare the bundled Whisper Small model. The 465 MB model is deliberately not committed to Git; the script downloads it only if necessary and verifies its pinned SHA-256 checksum.

```bash
npm run prepare:models
```

Start the app in development mode:

```bash
npm run tauri dev
```

Useful checks:

```bash
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo check --manifest-path src-tauri/Cargo.toml --features whisper-worker --bin whisper-worker
cargo check --manifest-path src-tauri/Cargo.toml --features llm-worker --bin llm-worker
git diff --check
```

## Build and install

Build the full desktop app. This validates Whisper Small, builds both worker binaries, then creates the Tauri macOS bundle.

```bash
npm run build:desktop
```

Create the user-scoped DMG:

```bash
npm run dmg:user
```

The DMG is written to:

```text
src-tauri/target/release/bundle/dmg/Voicely Local_0.1.0_aarch64.dmg
```

Open the DMG and run **Install Voicely Local**. It installs the app for the current user at:

```text
~/Applications/Voicely Local.app
```

No administrator access is required.

## macOS permissions

Voicely requests the following permissions only when their related feature is used:

| Permission | Used for |
| --- | --- |
| Microphone | Recording local dictation |
| Accessibility / Bedienungshilfen | Automatic paste into the active app and focused-window overlay placement |

Accessibility can be enabled in **System Settings → Privacy & Security → Accessibility**.

## Architecture

```text
React + TypeScript + Vite
        │
        ├── Web Audio API: capture PCM, WAV encoding, level, silence detection
        │
Tauri 2 / Rust main process
        │
        ├── whisper-worker: isolated local Whisper inference
        ├── llm-worker: persistent local llama.cpp / Metal GGUF inference
        └── macOS integrations: global shortcuts, overlay, accessibility paste
```

Whisper and llama.cpp run in isolated workers to avoid duplicate `ggml` symbol conflicts and to isolate native inference failures from the UI process.

## CI

GitHub Actions runs on macOS for pushes to `master` and pull requests. It caches npm, Cargo build artifacts, and the verified Whisper Small model, then runs the Vitest suite, the format check, the frontend build, the native worker checks, the Rust unit tests and the whitespace check. The log of the Rust test step reports the test count.

## License and model notices

Before public distribution, include the licenses and notices for Tauri, whisper.cpp / whisper-rs, llama.cpp / llama-cpp-2, Qwen models, and bundled Whisper model assets. Public macOS distribution additionally requires Developer ID signing and Apple notarization.
