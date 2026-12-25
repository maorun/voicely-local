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
- Develop language features only for German and English. Do not add new features or cleanup rules for other languages.
- Do not record review findings in this file. Name them in the final report and in the pull request description.

## Priority 1: Faults that break dictation, paste or local privacy

No open entry.

## Priority 2

### Read the frontmost app without System Events

- **Rank:** Feature model. Total 32/40 (dictation 7, privacy 9, harmony 9, safety 7). Effort S. Estimate.
- **Area:** fix, privacy, settings.
- **Location:** `src-tauri/src/lib.rs` (`frontmost_application_name`, `frontmost_application_identity`, `lsappinfo_value`), `src/appProfiles.ts` (`lookupProfile`).
- **Problem:** `frontmost_application_name` calls `osascript` with `System Events`. That call triggers a macOS Automation permission dialog when a user adds an app profile, while `frontmost_application_identity` already reads the frontmost app through `lsappinfo` without that permission.
- **Goal:** Change `frontmost_application_name` to read the application name from `frontmost_application_identity` through `lsappinfo`. Remove the `osascript` call to `System Events` from this command.
- **Acceptance test:** A Rust unit test parses `lsappinfo` output into the application name and returns `None` for empty output. Starting a dictation with an app profile active triggers no Automation dialog.

### Build the packaged worker binaries in release mode

- **Rank:** Feature model. Total 31/40 (dictation 9, privacy 9, harmony 8, safety 5). Effort S. Estimate.
- **Area:** worker, whisper, llm, packaging.
- **Location:** `package.json` (`prepare:workers`), `src/ciWorkflow.test.ts`, `.github/workflows/release-build.yml`.
- **Problem:** `prepare:workers` runs `cargo build` without `--release` and copies unoptimized debug binaries from `src-tauri/target/debug/`. Packaged bundles then run slow debug builds of `whisper-worker` and `llm-worker`.
- **Goal:** Build both worker binaries with `cargo build --release` in `prepare:workers` and copy them from `src-tauri/target/release/` with `chmod +x`. Keep fast `cargo check` steps in PR CI unchanged.
- **Acceptance test:** `npm run prepare:workers` copies release binaries into `src-tauri/binaries/` with the executable bit set. A unit test in `src/ciWorkflow.test.ts` checks that `prepare:workers` uses `--release` and `target/release/`.

### Run local self-correction for English

- **Rank:** Feature model. Total 30/40 (dictation 8, privacy 9, harmony 8, safety 5). Effort S. Estimate.
- **Area:** feature, text-cleanup, llm.
- **Location:** `src/hooks/useDictation.ts` (`stop`), `src/text.ts`, `src/text.test.ts`, `src-tauri/src/lib.rs` (`rewrite_instruction`).
- **Problem:** `rewrite_instruction` supports the `correct` action for German and English, but `useDictation.ts` checks only the German words "nein", "ich meine" and "korrektur". Spoken self-corrections in English never trigger the local correction pass.
- **Goal:** Add a pure helper `containsSelfCorrection(text, language)` in `src/text.ts` that matches the spoken self-correction markers of `de` and `en`, and call it from `useDictation.ts`.
- **Acceptance test:** Unit tests in `src/text.test.ts` return `true` for English "I mean Tuesday" and German "ich meine Dienstag", and `false` for normal sentences without a marker.

### Show the active app profile in the dictation overlay

- **Rank:** Feature model. Total 29/40 (dictation 7, privacy 8, harmony 7, safety 7). Effort S. Estimate.
- **Area:** feature, overlay, ui.
- **Location:** `src/dictationPhase.ts` (`DictationPhaseEvent`), `src/hooks/useDictation.ts` (`emitDictationPhase`), `src/DictationOverlay.tsx`, `src/dictationPhase.test.ts`.
- **Problem:** When an app profile overrides the tone, language or automatic paste, the dictation overlay gives no sign that a profile is active. The user sees the override only after the dictation ends.
- **Goal:** Pass an optional `profileLabel` (the matched app name and language code, never dictated text) in the `listening` phase event and show it as a compact badge in the overlay.
- **Acceptance test:** Unit tests in `src/dictationPhase.test.ts` verify the overlay presentation with and without a profile label. Without a matched profile, the overlay stays unchanged.

### Keep the dragged overlay position across dictations

- **Rank:** Feature model. Total 28/40 (dictation 6, privacy 9, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, overlay, ui.
- **Location:** `src-tauri/src/lib.rs` (`show_dictation_overlay`, `active_window_overlay_position`), `src/DictationOverlay.tsx`, `src/settings.ts`.
- **Problem:** The user can drag the dictation overlay during a recording, but `show_dictation_overlay` centers it and moves it to the focused window again on the next dictation.
- **Goal:** Add an overlay placement setting ("Am aktiven Fenster" as default, or "Letzte Position merken"). When "Letzte Position merken" is active, store the dragged logical coordinates locally and restore them when they lie inside a connected monitor; fall back to screen center otherwise.
- **Acceptance test:** A Rust unit test validates saved coordinates against monitor bounds and falls back to center when a monitor is missing.

### Edit existing custom rewrite actions

- **Rank:** Feature model. Total 28/40 (dictation 6, privacy 9, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, ui, settings.
- **Location:** `src/userActions.ts`, `src/UserActionsSettings.tsx`, `src/userActions.test.ts`.
- **Problem:** `UserActionsSettings` lets the user add and delete personal rewrite actions, but not edit an existing action. Fixing one word in a long instruction requires deleting and retyping the action.
- **Goal:** Add an `updateUserAction` function and a "Bearbeiten" button for each action in `UserActionsSettings`. Keep the action ID and list order unchanged on save, and add an "Abbrechen" button to leave edit mode.
- **Acceptance test:** Unit tests in `src/userActions.test.ts` update an action name and instruction while keeping its ID and position, and reject empty or duplicate names without changing the list.

### Edit existing app profiles

- **Rank:** Feature model. Total 28/40 (dictation 6, privacy 9, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, ui, settings.
- **Location:** `src/appProfiles.ts` (`saveProfile`), `src/AppProfilesSettings.tsx`, `src/appProfiles.test.ts`.
- **Problem:** `AppProfilesSettings` offers only a "Löschen" button for each saved profile. Changing one option such as `autoPaste` or `tone` requires typing the exact app name again into the form.
- **Goal:** Add a "Bearbeiten" button next to each profile that loads its values into the form, updates the entry on save and offers "Abbrechen" to clear the edit draft.
- **Acceptance test:** A unit test loads an existing profile into the draft, changes `autoPaste` from `"default"` to `"off"` and saves without creating a duplicate profile.

### Write spoken English numbers as digits

- **Rank:** Feature model. Total 28/40 (dictation 8, privacy 9, harmony 7, safety 4). Effort M. Estimate.
- **Area:** feature, text-cleanup.
- **Location:** `src/text.ts` (`englishRules`), `src/englishNumbers.ts`, `src/englishNumbers.test.ts`.
- **Problem:** `germanRules` converts spoken German numbers from 13 into digits, while `englishRules` has no `convertNumbers` function. English dictations keep phrases such as "twenty three dollars" or "two hundred fifty" as words.
- **Goal:** Add `convertEnglishNumbers` for English number words from 13 to 999 999 at the standard and strong level. Keep the numbers 1 to 12 as words when no unit, time or currency follows. Keep the light level unchanged.
- **Acceptance test:** Unit tests convert "twenty three dollars" to "23 dollars" and "two hundred fifty" to "250", while "I have two questions" stays unchanged.

### Keep a persistent Whisper worker during active sessions

- **Rank:** Feature model. Total 28/40 (dictation 10, privacy 9, harmony 6, safety 3). Effort L. Estimate.
- **Area:** feature, whisper, worker.
- **Location:** `src-tauri/src/bin/whisper-worker.rs`, `src-tauri/src/lib.rs` (`transcribe_local`, `TranscriptionState`).
- **Problem:** Each dictation spawns a new `whisper-worker` process and reloads the Whisper model from disk (466 MB for Small, 1.5 GB for Medium). That adds startup latency to every short dictation.
- **Goal:** Add a persistent stdin/stdout JSON-line worker mode to `whisper-worker` with a bounded idle timeout, and terminate it immediately on model switch, cancel or deadline timeout.
- **Acceptance test:** A Rust unit test sends two transcription requests to one worker session without reloading the model, and verifies that a cancel or timeout terminates and cleans up the worker.

### Add a voice command to paste the last dictation

- **Rank:** Feature model. Total 27/40 (dictation 7, privacy 8, harmony 7, safety 5). Effort S. Estimate.
- **Area:** feature, voice-commands, paste.
- **Location:** `src-tauri/src/lib.rs` (`resolve_voice_command`, `execute_voice_command`), `src/hooks/useVoiceCommands.ts`, `src/VoiceCommandsSettings.tsx`.
- **Problem:** Voice commands can only open local macOS apps. A user who wants to paste the last dictation again hands-free must click the menu-bar tray item.
- **Goal:** Add fixed local voice-command phrases ("letztes Diktat einfügen", "wiederhole letztes Diktat") to the allowlist that trigger the existing clipboard-restoring paste of the newest history entry when Accessibility permission is granted.
- **Acceptance test:** Unit tests match the new phrases in `resolve_voice_command` and verify that no paste runs when the history is empty or Accessibility permission is missing.

## Priority 3

### Filter the history by language and pinned state

- **Rank:** Feature model. Total 25/40 (dictation 5, privacy 8, harmony 6, safety 6). Effort S. Estimate.
- **Area:** feature, history, ui.
- **Location:** `src/views/HistoryView.tsx`, `src/history.ts`, `src/history.test.ts`.
- **Problem:** `HistoryView` filters only by text search. A user with many dictations cannot show only pinned entries or only entries of one language before opening or exporting them.
- **Goal:** Add a "Nur angeheftete" toggle and a language filter dropdown (from the languages present in the history) to `HistoryView`. Apply both filters to the visible list and to the Markdown and JSON export.
- **Acceptance test:** Unit tests of the filter helper return only pinned entries when the pinned toggle is on, and only matching language entries when a language is selected.

### Show the character count and a clear button in the editor

- **Rank:** Feature model. Total 25/40 (dictation 4, privacy 9, harmony 6, safety 6). Effort S. Estimate.
- **Area:** feature, ui.
- **Location:** `src/views/WorkspaceView.tsx`, `src/styles.css`.
- **Problem:** The editor footer shows only the word count and has no single-click action to clear the editor text when "Diktat an Cursor einfügen" is active and the user starts a fresh note.
- **Goal:** Show both word count and character count in the editor footer, and add a "Leeren" button that clears the editor text, resets the cursor selection and clears the rewrite undo state.
- **Acceptance test:** Clicking "Leeren" sets the editor text to empty, disables the button when the editor is empty and hides any active "Rückgängig" button.

### Show the raw transcript below the editor on request

- **Rank:** Feature model. Total 24/40 (dictation 5, privacy 8, harmony 6, safety 5). Effort S. Estimate.
- **Area:** ui, text-cleanup.
- **Location:** `src/views/WorkspaceView.tsx`, `src/views/SettingsView.tsx`, `src/App.tsx`.
- **Problem:** The raw Whisper transcript is stored in state and history, but the user cannot compare it directly next to the polished editor text to see why cleanup changed a word or removed a phrase.
- **Goal:** Add a compact toggle "Roh-Transkript anzeigen" in the editor card that reveals the read-only raw transcript of the current dictation directly below the editor, without storing extra data.
- **Acceptance test:** When a dictation completes or opens from history, enabling the toggle shows `raw`; when `raw` is empty, the toggle is hidden.

### Add window keyboard shortcuts for copy, paste and undo

- **Rank:** Feature model. Total 24/40 (dictation 5, privacy 8, harmony 6, safety 5). Effort S. Estimate.
- **Area:** ui, shortcuts.
- **Location:** `src/views/WorkspaceView.tsx`, `src/hooks/useDictation.ts`, `src/rewriteUndo.ts`.
- **Problem:** Triggering "In aktive App einfügen", "Kopieren" or "Rückgängig" inside the main window requires a mouse click.
- **Goal:** Add window-scoped keyboard shortcuts (`Command+Return` to paste into the active app, `Command+Shift+C` to copy, and `Command+Shift+Z` to undo the last rewrite) and show the hints in button tooltips.
- **Acceptance test:** Unit tests for the key matcher map each combination to its action and ignore events when the editor is empty or busy.

### Import and export the personal dictionary as plain text

- **Rank:** Feature model. Total 23/40 (dictation 4, privacy 8, harmony 6, safety 5). Effort S. Estimate.
- **Area:** dictionary, settings, ui.
- **Location:** `src/DictionaryEditor.tsx`, `src/text.ts` (`dictionaryRulesFromText`, `validateDictionaryRules`), `src-tauri/src/lib.rs`.
- **Problem:** Users with many technical terms or team names must enter dictionary rules one row at a time in `DictionaryEditor`, or export all settings together.
- **Goal:** Add local "Importieren" and "Exportieren" buttons in `DictionaryEditor` for `.txt` files (`spoken => written` lines) via Rust file dialogs. Validate each imported line, skip duplicates and report how many rules were added or skipped.
- **Acceptance test:** Unit tests merge imported rules into an existing dictionary, skip duplicates and invalid lines and keep existing valid rules intact.

### Switch the microphone from the menu-bar tray menu

- **Rank:** Feature model. Total 23/40 (dictation 6, privacy 7, harmony 5, safety 5). Effort M. Estimate.
- **Area:** tray, audio, ui.
- **Location:** `src-tauri/src/tray.rs`, `src/hooks/useTrayIntegration.ts`, `src/hooks/useMicrophone.ts`.
- **Problem:** Switching between the built-in microphone and a headset requires opening the main window and expanding the settings drawer.
- **Goal:** Add a "Mikrofon" submenu to the tray menu that lists "Systemstandard" and the detected input devices, marks the active device and updates `settings.microphoneId` when idle. Keep device names local only.
- **Acceptance test:** A Rust unit test builds the tray microphone submenu with a check mark on the active device and disables switching while a recording runs.

### Split src-tauri/src/lib.rs into focused Rust modules

- **Rank:** Feature model. Total 22/40 (dictation 1, privacy 8, harmony 8, safety 5). Effort M. Estimate.
- **Area:** tech-debt, worker, paste.
- **Location:** `src-tauri/src/lib.rs`, `src-tauri/src/models.rs`, `src-tauri/src/llm.rs`, `src-tauri/src/paste.rs`, `src-tauri/src/overlay.rs`.
- **Problem:** `src-tauri/src/lib.rs` holds more than 1 900 lines covering model downloads, SHA-256 checks, Whisper execution, persistent LLM worker lifecycle, overlay placement, voice commands and macOS paste automation.
- **Goal:** Move model management, LLM worker management, paste automation and overlay helpers into dedicated internal modules under `src-tauri/src/` while keeping every Tauri command signature and unit test unchanged.
- **Acceptance test:** `cargo check --manifest-path src-tauri/Cargo.toml` and `cargo test --manifest-path src-tauri/Cargo.toml --lib` pass with the same or higher test count and no behavior change.

### Save a redacted local diagnostic bundle to a file

- **Rank:** Feature model. Total 21/40 (dictation 2, privacy 9, harmony 5, safety 5). Effort S. Estimate.
- **Area:** privacy, ui, settings.
- **Location:** `src/views/DiagnosticsView.tsx`, `src/hooks/useDiagnostics.ts`, `src-tauri/src/lib.rs` (`read_diagnostic_log`, `append_diagnostic_log`).
- **Problem:** To share a local worker or download fault, the user must copy raw text from `DiagnosticsView` without app version, active model IDs or readiness flags, and without a save dialog.
- **Goal:** Add a "Diagnose speichern" button that writes the local diagnostic log plus non-sensitive environment info (app version, active model IDs, readiness flags, never transcripts or home-directory usernames) to a user-selected `.txt` file via Rust save dialog.
- **Acceptance test:** A Rust unit test checks that the generated diagnostic bundle strips home-directory usernames from paths and includes the app version and readiness flags.

## Priority 4

### Transcribe a local WAV file from disk

- **Rank:** Feature model. Total 19/40 (dictation 5, privacy 8, harmony 4, safety 2). Effort M. Estimate.
- **Area:** feature, whisper, audio.
- **Location:** `src/views/WorkspaceView.tsx`, `src-tauri/src/lib.rs` (`transcribe_local`), `src-tauri/src/bin/whisper-worker.rs`.
- **Problem:** Voicely transcribes only live microphone recordings. A user with a local 16 kHz mono WAV voice memo cannot transcribe it locally inside Voicely.
- **Goal:** Add a "WAV-Datei transkribieren" button that opens a local file picker through Rust, validates the WAV header and size limit, runs `whisper-worker` with the active Whisper model and places the polished text into the editor and local history.
- **Acceptance test:** A Rust unit test rejects non-WAV files and oversized files cleanly, and a valid short WAV produces a transcript through the worker path.

## Priority 5

No open entry.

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
