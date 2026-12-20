# Roadmap

This file lists the open work for Voicely Local, the local desktop voice-writing assistant with a Tauri 2 backend and a React frontend.
The list uses priorities. Priority 1 is the highest priority.
Do the work in priority order, unless the maintainer gives a different order.

Rules for this file:

- Write in ASD-STE100 Simplified Technical English.
- Add one entry for each open item. Do not give an entry a status. Each entry in this file is open.
- Do not number the entries. Numbering forces renumbering when an entry changes place.
- Remove an entry in the pull request that completes it. Update `README.md` when the documented behavior changes.
- Each entry names the code location, the problem, the goal and the acceptance test.
- Each entry has an `Area` line with its tags. Write each tag in lowercase, and use a hyphen inside a tag, for example `tech-debt`. Separate the tags with a comma. Give each entry 2 to 4 tags. Write this line also for each new entry that you add or generate.
- Use a tag that another entry in this file already uses. Add a new tag only for a subject that no tag covers. The Roadmap panel reads this line and filters the list by tag.
- Each entry has a `Rank` line with the model, the total score, the four single scores and the effort size. See "Rules for ranking".
- Put each entry in the priority that matches its total score. Order the entries inside a priority by total score, highest first. For equal scores, put the smaller effort first. Put a dependency above the entry that needs it.
- Priority 1 is the exception. It holds faults that break dictation, break the paste path or leak local data. It has no score band.
- Keep `No open entry.` in a priority section that has no open item, so Markdown section validation passes.
- Keep each entry inside the privacy rules of `AGENTS.md`. No entry adds a cloud upload, telemetry or an external text API.
- Do not record review findings in this file. Name them in the final report and in the pull request description.

## Priority 1: Faults that break dictation, paste or local privacy

No open entry.

## Priority 2

### Remove known Whisper hallucination phrases from the transcript

- **Rank:** Feature model. Total 32/40 (dictation 8, privacy 8, harmony 8, safety 8). Effort S. Estimate.
- **Area:** feature, text-cleanup, whisper.
- **Location:** `src/text.ts` (`polishTranscript`, `LanguageRules`), `src/hooks/useDictation.ts`, `src/text.test.ts`.
- **Problem:** Whisper adds invented phrases to a quiet recording end, for example "Vielen Dank fürs Zuschauen" or "Untertitel im Auftrag des ZDF". The cleanup keeps these phrases, and the app pastes them.
- **Goal:** Add a list of known hallucination phrases to each language group. Remove a phrase only when it is the complete last sentence of the transcript. Keep the same phrase inside a sentence.
- **Acceptance test:** A unit test removes "Vielen Dank fürs Zuschauen." from the end of a German transcript. A second test keeps the sentence "Ich sage vielen Dank fürs Zuschauen an alle." unchanged.

### Run the Vitest suite in the CI workflow

- **Rank:** Feature model. Total 31/40 (dictation 4, privacy 9, harmony 9, safety 9). Effort S. Estimate.
- **Area:** ci, tech-debt.
- **Location:** `.github/workflows/ci.yml`, `package.json` (`test`).
- **Problem:** The CI workflow runs the format check, the build and `cargo check`, but not `npm test`. A pull request can break a tested behavior, for example the shortcut lifecycle, and CI stays green.
- **Goal:** Add a step that runs `npm test` after `npm ci` and before the frontend build. Keep the job time inside the current timeout.
- **Acceptance test:** A pull request with a failing assertion in `src/shortcuts.test.ts` makes the CI job fail. The master run shows the test count in the log.

### Undo a finished rewrite action

- **Rank:** Feature model. Total 31/40 (dictation 7, privacy 9, harmony 8, safety 7). Effort S. Estimate.
- **Area:** feature, llm, ui.
- **Location:** `src/hooks/useDictation.ts`, `src/views/WorkspaceView.tsx`.
- **Problem:** The app keeps the original text only until the streamed rewrite completes. After a weak result, for example a too short summary, the user cannot get the original text back.
- **Goal:** Keep the text from before the last completed rewrite in memory. Show an undo button until the next edit, dictation or rewrite. Do not write this text to the history or to `localStorage`.
- **Acceptance test:** A test runs a rewrite, clicks undo and expects the original text in the editor. A new dictation removes the undo button.

### Paste the last dictation again from the menu-bar item

- **Rank:** Feature model. Total 30/40 (dictation 7, privacy 8, harmony 8, safety 7). Effort S. Estimate.
- **Area:** feature, paste, tray.
- **Location:** `src-tauri/src/tray.rs`, `src/hooks/useTrayIntegration.ts`, `src/clipboard.ts`, `src/history.ts`.
- **Problem:** A paste into the wrong window loses the dictation for that app. The user must open the main window, find the entry in the history and copy it.
- **Goal:** Add the menu item "Letztes Diktat einfügen" to the tray menu. Paste the newest history entry through the existing clipboard paster and its clipboard restore. Disable the item when the history is empty or when the Accessibility permission is missing.
- **Acceptance test:** A unit test for the tray state disables the item for an empty history. With 1 history entry, the menu action pastes that entry and restores the previous clipboard.

### Stop a Whisper transcription that does not end

- **Rank:** Feature model. Total 30/40 (dictation 8, privacy 8, harmony 8, safety 6). Effort S. Estimate.
- **Area:** whisper, worker, fix.
- **Location:** `src-tauri/src/lib.rs` (`run_cancellable`, `transcribe_local`).
- **Problem:** `run_cancellable` waits for the worker without a deadline. A worker that hangs keeps the dictation in the processing state until the user cancels it.
- **Goal:** Give each transcription a deadline from the audio length, for example 30 seconds plus 3 times the recording length. Kill and reap the worker at the deadline, clean up the registry and return a clear error. Keep the text editor unchanged.
- **Acceptance test:** A Rust unit test runs `run_cancellable` with a command that sleeps longer than a short deadline. The test expects the timeout error, an empty registry and a reaped child.

### Write spoken German numbers as digits

- **Rank:** Feature model. Total 30/40 (dictation 8, privacy 9, harmony 7, safety 6). Effort M. Estimate.
- **Area:** feature, text-cleanup.
- **Location:** `src/text.ts` (`germanRules`, `polishTranscript`), `src/text.test.ts`.
- **Problem:** Whisper sometimes writes "dreiundzwanzig Euro" or "zwölf Uhr dreißig". The cleanup keeps the words, and the user must correct them by hand.
- **Goal:** Convert German number words from 13 to 999 999 into digits at the standard and strong level. Keep the numbers 1 to 12 as words when no unit, time or currency follows. Keep the light level unchanged.
- **Acceptance test:** Unit tests convert "dreiundzwanzig Euro" to "23 Euro" and "um zwölf Uhr dreißig" to "um 12:30 Uhr". The sentence "Ich habe zwei Fragen" stays unchanged.

### Detect a lost microphone during a recording

- **Rank:** Feature model. Total 28/40 (dictation 7, privacy 8, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, audio.
- **Location:** `src/audio.ts` (`openCapture`), `src/hooks/useDictation.ts`, `src/audio.test.ts`.
- **Problem:** When the user unplugs a headset during a recording, the media track ends. The capture records silence, and the user loses the end of the dictation without a message.
- **Goal:** Listen for the `ended` event of the audio track. Stop the recording, transcribe the audio from before the loss and show the message "Mikrofon getrennt".
- **Acceptance test:** A unit test with a fake track fires `ended` during a recording. The test expects a finished recording with the earlier samples and the error state.

### Run the Rust unit tests in the CI workflow

- **Rank:** Feature model. Total 28/40 (dictation 3, privacy 9, harmony 8, safety 8). Effort S. Estimate.
- **Area:** ci, tech-debt.
- **Location:** `.github/workflows/ci.yml`, `src-tauri/src/lib.rs`, `src-tauri/src/correction_memory.rs`, `src-tauri/src/tray.rs`.
- **Problem:** The Rust modules have `mod tests` blocks, but CI runs only `cargo check`. A broken download, export or correction-memory test does not fail a pull request.
- **Goal:** Add a step that runs `cargo test --manifest-path src-tauri/Cargo.toml --lib`. Reuse the restored Cargo cache and keep the worker features out of this step.
- **Acceptance test:** A pull request with a failing assertion in `release_check.rs` makes the CI job fail. The master run reports the Rust test count.

### Use the available performance cores for Whisper

- **Rank:** Feature model. Total 27/40 (dictation 6, privacy 9, harmony 7, safety 5). Effort S. Estimate.
- **Area:** whisper, worker.
- **Location:** `src-tauri/src/bin/whisper-worker.rs` (`set_n_threads`), `src-tauri/src/lib.rs` (`benchmark_whisper`).
- **Problem:** The worker always uses 4 threads. A Mac with 8 or more performance cores transcribes slower than necessary, and the Whisper Medium model feels slow.
- **Goal:** Read the performance core count with `sysctl hw.perflevel0.physicalcpu`, and use it with a minimum of 2 and a maximum of 8. Fall back to 4 when the value is missing. Show the thread count in the model benchmark.
- **Acceptance test:** A unit test of the thread function returns 4 for a missing value, 2 for 1 core and 8 for 12 cores. The benchmark log line holds the thread count.

### Insert a dictation at the editor cursor

- **Rank:** Feature model. Total 26/40 (dictation 6, privacy 9, harmony 6, safety 5). Effort S. Estimate.
- **Area:** feature, ui, settings.
- **Location:** `src/hooks/useDictation.ts` (`setText`), `src/views/WorkspaceView.tsx`, `src/settings.ts`.
- **Problem:** A new dictation replaces the complete editor text. A user who writes a long text in several dictations loses the earlier parts when auto-paste is off.
- **Goal:** Add the setting "Diktat an Cursor einfügen" (off by default). When it is on, insert the polished text at the cursor position of the editor, with one space between the words.
- **Acceptance test:** A unit test of the insert function puts "Welt" into "Hallo |!" and expects "Hallo Welt!". With the setting off, the editor holds only the new dictation.

### Add French and Spanish cleanup rules

- **Rank:** Feature model. Total 26/40 (dictation 6, privacy 9, harmony 7, safety 4). Effort M. Estimate.
- **Area:** feature, text-cleanup.
- **Location:** `src/text.ts` (`ruleGroups`, `rulesForLanguage`), `src/text.test.ts`.
- **Problem:** The app profiles offer French and Spanish, but `ruleGroups` holds only German and English. `rulesForLanguage` falls back to the German rules, so French text gets German punctuation words and German fillers.
- **Goal:** Add a French and a Spanish rule group with spoken punctuation, fillers and question words. Use no fallback to German for a known language without rules: apply only the whitespace cleanup.
- **Acceptance test:** Unit tests convert "bonjour virgule ça va point d'interrogation" to "Bonjour, ça va?" and "hola coma qué tal" to "Hola, qué tal". A French text keeps the German filler word "halt".

## Priority 3

### Limit the length of a toggle recording

- **Rank:** Feature model. Total 25/40 (dictation 5, privacy 8, harmony 7, safety 5). Effort S. Estimate.
- **Area:** feature, audio, settings.
- **Location:** `src/hooks/useDictation.ts`, `src/settings.ts`, `src/DictationOverlay.tsx`.
- **Problem:** With the silence timeout set to off, a forgotten toggle recording runs without an end. The PCM frames grow in memory, and the later transcription takes very long.
- **Goal:** Add a maximum recording length (default 10 minutes, user-configurable). Show a warning in the overlay 30 seconds before the limit, then stop and transcribe the recording.
- **Acceptance test:** A test with a fake clock stops the recording at the limit and transcribes it. The overlay shows the warning 30 seconds before the stop.

### Test the microphone level in the onboarding

- **Rank:** Feature model. Total 25/40 (dictation 5, privacy 8, harmony 6, safety 6). Effort S. Estimate.
- **Area:** onboarding, audio, ui.
- **Location:** `src/Onboarding.tsx`, `src/audio.ts`, `src/styles.css`.
- **Problem:** The onboarding asks for the microphone permission, but it does not show the input level. A user with a muted or wrong input device sees the fault only at the first failed dictation.
- **Goal:** Show a live level meter and the selected input device after the permission step. Show a hint when the level stays below the speech threshold for 5 seconds. Stop the stream when the step ends.
- **Acceptance test:** A test with a fake capture shows the meter and the hint for a silent stream. Leaving the step stops each track of the stream.

### Follow the macOS dark appearance

- **Rank:** Feature model. Total 25/40 (dictation 2, privacy 9, harmony 6, safety 8). Effort S. Estimate.
- **Area:** ui, overlay.
- **Location:** `src/styles.css`, `src/DictationOverlay.tsx`.
- **Problem:** `styles.css` has no `prefers-color-scheme` rule. In the macOS dark appearance, the main window and the overlay stay bright.
- **Goal:** Move the colors into CSS custom properties, and add a dark set under `prefers-color-scheme: dark`. Keep a contrast ratio of 4.5:1 for text.
- **Acceptance test:** With the dark appearance, the main window and the overlay use the dark set. A contrast check of the text colors against the backgrounds gives 4.5:1 or more.

### Pin history entries against the retention limits

- **Rank:** Feature model. Total 24/40 (dictation 4, privacy 6, harmony 7, safety 7). Effort S. Estimate.
- **Area:** feature, history.
- **Location:** `src/history.ts` (`DictationEntry`, `applyRetention`), `src/views/HistoryView.tsx`, `src/history.test.ts`.
- **Problem:** The retention removes each entry over the count or age limit. A user cannot keep a frequently used text, for example an address, without a higher limit for all entries.
- **Goal:** Add an optional `pinned` field and a pin button. `applyRetention` keeps pinned entries and does not count them against the entry limit. Clearing the history removes pinned entries too.
- **Acceptance test:** A unit test with a limit of 2 and 1 pinned old entry keeps the pinned entry and the 2 newest entries. The export holds the `pinned` field.

### Set the idle time of the text model worker

- **Rank:** Feature model. Total 24/40 (dictation 4, privacy 7, harmony 7, safety 6). Effort S. Estimate.
- **Area:** llm, worker, settings.
- **Location:** `src-tauri/src/lib.rs` (`LLM_IDLE_TIMEOUT`, `spawn_worker`), `src/views/ModelManager.tsx`, `src/settings.ts`.
- **Problem:** The worker keeps the GGUF model in memory for a fixed 5 minutes. A Qwen3 14B model holds about 9 GB, and a user with low memory cannot release it earlier.
- **Goal:** Add the button "Textmodell entladen", which ends an idle worker. Add an idle-time setting with 1, 5 and 15 minutes. Do not end a worker during a running generation.
- **Acceptance test:** A Rust unit test of the idle check ends the worker after the set time and keeps it during a pending request. The button sets the worker status to not loaded.

### Switch off the automatic paste per application

- **Rank:** Feature model. Total 24/40 (dictation 6, privacy 7, harmony 6, safety 5). Effort M. Estimate.
- **Area:** feature, paste, settings.
- **Location:** `src/appProfiles.ts` (`AppProfile`, `applyProfile`, `sanitizeProfiles`), `src/AppProfilesSettings.tsx`, `src/hooks/useDictation.ts`, `src/settingsTransfer.ts`.
- **Problem:** The automatic paste is one global switch. A user who dictates into a terminal or a password manager cannot block the paste for these apps only.
- **Goal:** Add an optional `autoPaste` field (on, off, default) to each app profile. Apply it with the other profile values at the dictation start. Keep the text in the editor when the profile blocks the paste.
- **Acceptance test:** A unit test of `applyProfile` returns `autoPaste: false` for a profile with "off". The settings import keeps an older profile without the field valid.

### Delete all local data in one action

- **Rank:** Feature model. Total 22/40 (dictation 2, privacy 10, harmony 6, safety 4). Effort M. Estimate.
- **Area:** privacy, settings.
- **Location:** `src/views/SettingsView.tsx`, `src/history.ts` (`clearHistory`), `src/settings.ts`, `src-tauri/src/lib.rs` (`clear_diagnostic_log`, `text_models_dir`, `whisper_models_dir`).
- **Problem:** A user must clear the history, the diagnostics, the settings and each downloaded model in different views. The user cannot see when all local data is gone.
- **Goal:** Add the action "Alle lokalen Daten löschen" with a confirmation dialog. Remove the history, the settings, the diagnostics log, the downloaded models, the `.part` files and the verification markers. Keep the bundled Whisper Small model, and restart the onboarding.
- **Acceptance test:** A Rust unit test on a temporary directory removes each model file, each `.part` file and each marker. After the action, the app shows the onboarding and an empty history.

## Priority 4

### Sign the release with Developer ID and notarize it

- **Rank:** Feature model. Total 17/40 (dictation 2, privacy 7, harmony 5, safety 3). Effort L. Estimate.
- **Area:** packaging, ci.
- **Location:** `.github/workflows/release-build.yml`, `scripts/create-user-dmg.sh`, `src-tauri/tauri.conf.json`.
- **Problem:** The release DMG uses a local or ad-hoc signature. Gatekeeper blocks it on another Mac, and each update forces a new Accessibility permission.
- **Goal:** Sign the app and the bundled workers with a Developer ID from repository secrets, notarize the DMG and staple the ticket. Skip these steps with a clear log line when the secrets are missing.
- **Acceptance test:** The manual release run produces a DMG that passes `spctl --assess --type execute` for the app and `codesign --verify --deep --strict`. A run without secrets ends with the local signature and the log line.

## Priority 5

### Build a universal macOS bundle for Intel Macs

- **Rank:** Feature model. Total 15/40 (dictation 3, privacy 8, harmony 3, safety 1). Effort L. Estimate.
- **Area:** packaging, ci, worker.
- **Location:** `package.json` (`prepare:workers`), `src-tauri/tauri.conf.json`, `.github/workflows/release-build.yml`, `README.md`.
- **Problem:** The release target is `aarch64-apple-darwin` only. A user with an Intel Mac cannot install the app.
- **Goal:** Build both workers and the main app for `x86_64-apple-darwin`, and join them with `lipo` into a universal bundle. Build the LLM worker for Intel without Metal and with a CPU backend.
- **Acceptance test:** `lipo -archs` on the main executable and on both workers reports `x86_64 arm64`. The `x86_64` Whisper worker transcribes a short WAV sample under Rosetta in the release run.

## Rules for ranking

Rate each entry with the **Feature model**. The model has four criteria. Each criterion has a value from 0 to 10. The total score is the sum, with a maximum of 40.

1. **Dictation:** How much does the entry improve the daily dictation, the text quality or the speed to the finished text?
2. **Privacy:** How well does the entry hold the local-only rules? An entry that keeps data on the device, or that removes data, scores higher.
3. **Harmony:** How well does the entry fit the current architecture, the worker isolation and the existing settings?
4. **Safety:** How low is the risk of the change? 10 means a local UI value. A low value means a permission change, a native worker change or a packaging change.

Effort does not add to the total. Give the effort as a size: S (one small pull request), M (one large pull request or a change with a dependency), L (several pull requests or a new worker).

The mark `Estimate` means that the maintainer did not rate the entry.

Put a new entry in the priority that matches its total score:

| Total score | Priority |
| ----------- | -------- |
| 26 or more  | 2        |
| 21 to 25    | 3        |
| 16 to 20    | 4        |
| below 16    | 5        |

A fault that breaks dictation, breaks the paste path or leaks local data goes to "Priority 1", whatever its score.
