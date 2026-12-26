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

### Trim leading and trailing silence before Whisper transcription

- **Rank:** Feature model. Total 32/40 (dictation 9, privacy 9, harmony 8, safety 6). Effort S. Estimate.
- **Area:** audio, whisper, feature.
- **Location:** `src/audio.ts` (`buildRecording`, `containsSpeech`), `src/audio.test.ts`.
- **Problem:** Long pauses at the start or end of a recording are sent inside the WAV to Whisper. That wastes transcription time and raises the risk of Whisper hallucinating extra words at the end.
- **Goal:** Trim leading and trailing silent windows beyond a 250 ms margin in `buildRecording` before encoding the WAV, while keeping `recordedSampleCount` unchanged for WPM calculation.
- **Acceptance test:** Unit tests in `src/audio.test.ts` feed 3 seconds of silence around 1 second of speech and verify the encoded WAV is shorter while keeping the speech plus the 250 ms margins.

### Add a stop button to the dictation overlay in toggle mode

- **Rank:** Feature model. Total 31/40 (dictation 8, privacy 9, harmony 8, safety 6). Effort S. Estimate.
- **Area:** feature, overlay, ui.
- **Location:** `src/DictationOverlay.tsx`, `src/dictationPhase.ts`, `src/hooks/useDictation.ts`, `src/dictationPhase.test.ts`.
- **Problem:** The dictation overlay shows only a cancel button ("Abbrechen · Esc"). In toggle mode, a user who wants to stop and transcribe with the mouse must press the global shortcut or open the main window.
- **Goal:** Add a "Fertig" button to the overlay while `phase === "listening"` in toggle mode that emits `dictation-stop` and triggers `stop()` to transcribe the recording.
- **Acceptance test:** Unit tests in `src/dictationPhase.test.ts` show the stop button only during `listening` in toggle mode and hide it in push-to-talk or processing phases.

### Add spoken parentheses, quotes and email symbols for German and English

- **Rank:** Feature model. Total 30/40 (dictation 8, privacy 9, harmony 8, safety 5). Effort S. Estimate.
- **Area:** feature, text-cleanup.
- **Location:** `src/text.ts` (`germanPunctuation`, `englishPunctuation`), `src/text.test.ts`.
- **Problem:** Spoken punctuation covers commas, periods and line breaks, but not parentheses ("Klammer auf" / "Klammer zu", "open parenthesis" / "close parenthesis"), quotes ("Anführungszeichen", "open quote" / "close quote") or email symbols ("Klammeraffe" / "at sign").
- **Goal:** Add spoken rules for parentheses, quotes, slash and `@` to `germanPunctuation` and `englishPunctuation` with clean spacing around opening and closing marks.
- **Acceptance test:** Unit tests in `src/text.test.ts` convert "Test Klammer auf wichtig Klammer zu" to "Test (wichtig)" and "hello open parenthesis note close parenthesis" to "Hello (note)".

### Paste any history entry directly into the active app

- **Rank:** Feature model. Total 30/40 (dictation 8, privacy 8, harmony 8, safety 6). Effort S. Estimate.
- **Area:** feature, history, paste.
- **Location:** `src/views/HistoryView.tsx`, `src/App.tsx`, `src/hooks/useDictation.ts` (`pasteHistoryText`).
- **Problem:** `HistoryView` offers "Öffnen" and "Kopieren" for each entry, but no direct action to paste an older or pinned dictation straight into the active app.
- **Goal:** Add an "Einfügen" button on each history entry (enabled when Accessibility permission is granted and no recording or rewrite runs) that pastes the entry through `pasteHistoryText` with clipboard restore.
- **Acceptance test:** A component or helper test disables the button without Accessibility permission and invokes `pasteHistoryText(entry.text)` on click when enabled.

### Copy the dictation to the clipboard automatically when auto-paste is off

- **Rank:** Feature model. Total 29/40 (dictation 7, privacy 8, harmony 8, safety 6). Effort S. Estimate.
- **Area:** feature, paste, settings.
- **Location:** `src/settings.ts`, `src/settingsTransfer.ts`, `src/views/SettingsView.tsx`, `src/hooks/useDictation.ts`, `src/settings.test.ts`.
- **Problem:** Users without Accessibility permission or with auto-paste off must open the main window and click "Kopieren" after every dictation.
- **Goal:** Add an optional setting "Fertiges Diktat automatisch kopieren" (off by default). When auto-paste does not run and this setting is on, copy the polished text to the clipboard automatically and show a status message.
- **Acceptance test:** Unit tests in `src/settings.test.ts` and `src/hooks/useDictation.test.ts` verify the setting defaults to `false`, persists cleanly and copies the text when auto-paste is skipped.

### Keep a multi-step undo history for rewrites in memory

- **Rank:** Feature model. Total 29/40 (dictation 7, privacy 9, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, ui, llm.
- **Location:** `src/rewriteUndo.ts`, `src/rewriteUndo.test.ts`, `src/hooks/useDictation.ts`, `src/views/WorkspaceView.tsx`.
- **Problem:** `rewriteUndo.ts` stores only the single text from before the last rewrite. If the user runs "Kürzen" and then "Professioneller", undoing can only step back once.
- **Goal:** Keep an in-memory stack of up to 5 previous texts in `rewriteUndo.ts` (never persisted to `localStorage` or history) so repeated clicks on "Rückgängig" or `⇧⌘Z` step back through chained rewrites until the original dictation.
- **Acceptance test:** Unit tests in `src/rewriteUndo.test.ts` push 3 sequential rewrites, undo all 3 in reverse order, cap the stack at 5 and clear the stack on manual edit or new dictation.

### Re-apply deterministic text cleanup when tone or processing level changes

- **Rank:** Feature model. Total 28/40 (dictation 7, privacy 9, harmony 7, safety 5). Effort S. Estimate.
- **Area:** feature, text-cleanup, ui.
- **Location:** `src/views/WorkspaceView.tsx`, `src/hooks/useDictation.ts`, `src/App.tsx`, `src/views/WorkspaceView.test.tsx`.
- **Problem:** Changing the tone selector in the editor card or processing level affects only the next dictation. The user cannot re-run cleanup on the current `raw` transcript with the new tone.
- **Goal:** Add a button "Neu aufbereiten" in the editor card (visible when `raw` is non-empty and not busy) that re-runs `polishTranscript` on `raw` with the current tone, processing level, dictionary and language, pushing the previous editor text onto the rewrite undo stack.
- **Acceptance test:** Component tests in `src/views/WorkspaceView.test.tsx` verify the button is hidden when `raw` is empty and invokes the re-polish handler when clicked.

### Set the idle time and unload button for the persistent Whisper worker

- **Rank:** Feature model. Total 28/40 (dictation 6, privacy 8, harmony 8, safety 6). Effort S. Estimate.
- **Area:** whisper, worker, settings.
- **Location:** `src-tauri/src/lib.rs` (`TranscriptionState`, `WHISPER_IDLE_TIMEOUT_SECS`), `src/views/ModelManager.tsx`, `src/hooks/useModelManager.ts`, `src/settings.ts`.
- **Problem:** The persistent Whisper worker uses a fixed 5-minute idle timeout (`WHISPER_IDLE_TIMEOUT_SECS`) and has no manual unload button, even though Whisper Medium uses significant memory.
- **Goal:** Add a Whisper idle-time setting (1, 5 or 15 minutes, default 5) and a "Whisper-Modell entladen" button in `ModelManager.tsx` backed by `set_whisper_idle_minutes` and `unload_whisper_model` commands, mirroring the text model controls. Never unload while a transcription runs.
- **Acceptance test:** Rust unit tests in `src-tauri/src/lib.rs` verify the idle-minute validation and that unloading clears an idle worker while leaving a busy worker untouched.

### Format spoken German and English dates and percentages

- **Rank:** Feature model. Total 28/40 (dictation 8, privacy 9, harmony 7, safety 4). Effort M. Estimate.
- **Area:** feature, text-cleanup.
- **Location:** `src/germanNumbers.ts`, `src/englishNumbers.ts`, `src/germanNumbers.test.ts`, `src/englishNumbers.test.ts`.
- **Problem:** Dictating "zwanzig Prozent", "am fünfzehnten März" or "twenty five percent" leaves "Prozent" / "percent" spelled out or inconsistently formatted.
- **Goal:** Convert spoken percentage phrases ("zwanzig Prozent" to "20 %", "twenty five percent" to "25%") and spoken German ordinal dates ("am fünfzehnten März" to "am 15. März") at the standard and strong levels, leaving the light level unchanged.
- **Acceptance test:** Unit tests convert "zwanzig Prozent" to "20 %", "am fünfzehnten März" to "am 15. März" and "twenty five percent" to "25%", while keeping light-level output unchanged.

### Convert spoken German and English bullet lists into formatted lines

- **Rank:** Feature model. Total 28/40 (dictation 8, privacy 9, harmony 7, safety 4). Effort M. Estimate.
- **Area:** feature, text-cleanup.
- **Location:** `src/text.ts` (`germanRules`, `englishRules`), `src/text.test.ts`.
- **Problem:** Speaking "Stichpunkt ... nächster Punkt ..." or "bullet point ... next bullet ..." produces one flat paragraph instead of a readable bullet list.
- **Goal:** Add deterministic list markers for German ("Stichpunkt", "nächster Punkt") and English ("bullet point", "next bullet") that format each item on a new line prefixed with `- `, at standard and strong levels.
- **Acceptance test:** Unit tests in `src/text.test.ts` convert "Stichpunkt Milch nächster Punkt Brot" to `- Milch\n- Brot` and "bullet point milk next bullet bread" to `- Milk\n- Bread`.

### Pick a running macOS app when creating an app profile

- **Rank:** Feature model. Total 27/40 (dictation 6, privacy 8, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, settings, ui.
- **Location:** `src-tauri/src/paste.rs`, `src-tauri/src/lib.rs`, `src/AppProfilesSettings.tsx`, `src/appProfiles.test.ts`.
- **Problem:** Creating an app profile requires typing the exact macOS process name by hand. A small mismatch (for example "Visual Studio Code" instead of "Code") prevents the profile from matching.
- **Goal:** Add a local Tauri command `list_running_applications` using `lsappinfo` (no Automation permission needed) and a dropdown or datalist in `AppProfilesSettings.tsx` so the user can pick a running app name with one click while still allowing manual entry.
- **Acceptance test:** A Rust unit test in `src-tauri/src/paste.rs` parses sample `lsappinfo` process-list output into sorted unique application names without duplicates or empty entries.

### Check free disk space before starting a model download

- **Rank:** Feature model. Total 27/40 (dictation 5, privacy 9, harmony 7, safety 6). Effort S. Estimate.
- **Area:** whisper, llm, fix.
- **Location:** `src-tauri/src/models.rs`, `src/views/ModelManager.tsx`.
- **Problem:** Starting a multi-GB download (for example Qwen3 14B at 8.9 GB) without enough free disk space fails only after writing gigabytes into a `.part` file.
- **Goal:** Check available disk space in the model directory before opening the network request, requiring the remaining download bytes plus a 512 MB safety margin, and return a clear German error message when space is insufficient.
- **Acceptance test:** A Rust unit test in `src-tauri/src/models.rs` rejects downloads when available bytes are below `remaining + margin` and allows them when enough space exists.

### Add a local dictation training mode with guided practice rounds

- **Rank:** Feature model. Total 27/40 (dictation 8, privacy 9, harmony 6, safety 4). Effort M. Estimate.
- **Area:** feature, whisper, dictionary, ui.
- **Location:** `src/views/TrainingView.tsx`, `src/training.ts`, `src/training.test.ts`, `src/wordDiff.ts`, `src/wordDiff.test.ts`, `src/App.tsx`, `src/text.ts`, `src/vocabulary.ts`.
- **Problem:** Users with domain-specific names or technical terms often need many real dictations before they spot recurring recognition mistakes and add personal dictionary rules or Whisper vocabulary terms.
- **Goal:** Add a reusable pure word-diff helper (`src/wordDiff.ts`) and a local "Diktat-Training" mode with short German and English practice rounds (built-in sentences or user-entered phrases). In each round, the user speaks the prompt, compares the transcript with the target via the word diff, corrects mistakes and saves the resulting `spoken => written` dictionary rule or Whisper vocabulary term locally with one click (and optionally forwards corrections to local Hindsight when enabled), repeating rounds until the match score is high. Training rounds write no history entry and trigger no auto-paste.
- **Acceptance test:** Unit tests in `src/wordDiff.test.ts` and `src/training.test.ts` compute word diffs and word-match accuracy between a target prompt and transcript, extract suggested `spoken => written` dictionary pairs from user corrections and verify that training rounds leave the history untouched.

### Show the silence auto-stop countdown in the dictation overlay

- **Rank:** Feature model. Total 26/40 (dictation 6, privacy 9, harmony 6, safety 5). Effort S. Estimate.
- **Area:** feature, overlay, audio.
- **Location:** `src/hooks/useDictation.ts` (`handleAudioLevel`), `src/dictationPhase.ts`, `src/DictationOverlay.tsx`, `src/dictationPhase.test.ts`.
- **Problem:** When toggle silence detection is active (default 12 seconds), the user gets no visual cue that silence is counting down and the recording is about to stop on its own.
- **Goal:** Emit the remaining silence seconds (only in the last 3 seconds before auto-stop) to the overlay and display "Stoppt bei Stille in N s" while silent, clearing immediately when speech resumes.
- **Acceptance test:** Unit tests in `src/dictationPhase.test.ts` show the countdown label only for 1 to 3 remaining seconds and hide it when silence resets.

### Add an optional default rewrite action to each app profile

- **Rank:** Feature model. Total 26/40 (dictation 7, privacy 8, harmony 6, safety 5). Effort M. Estimate.
- **Area:** feature, llm, settings.
- **Location:** `src/appProfiles.ts`, `src/AppProfilesSettings.tsx`, `src/hooks/useDictation.ts`, `src/settingsTransfer.ts`, `src/appProfiles.test.ts`.
- **Problem:** A user who always dictates emails in Mail or bullet notes in Notes must click "Als E-Mail" or "Stichpunkte" after every dictation.
- **Goal:** Add an optional `defaultRewriteAction` field (`none` | `shorten` | `professional` | `email` | `bullets`) to `AppProfile`. When set and a local text model is active, automatically run that local rewrite before auto-paste, falling back cleanly to the polished text when no text model is installed.
- **Acceptance test:** Unit tests in `src/appProfiles.test.ts` and `src/settingsTransfer.test.ts` validate `defaultRewriteAction`, keep older profiles without the field valid and sanitize unknown values to `none`.

## Priority 3

### Add an appearance selector for system, light and dark mode

- **Rank:** Feature model. Total 25/40 (dictation 3, privacy 9, harmony 7, safety 6). Effort S. Estimate.
- **Area:** ui, settings, overlay.
- **Location:** `src/settings.ts`, `src/settingsTransfer.ts`, `src/views/SettingsView.tsx`, `src/styles.css`, `src/DictationOverlay.tsx`, `src/appearance.test.ts`.
- **Problem:** Voicely always follows `prefers-color-scheme`. Users who prefer a light or dark Voicely window independent of the macOS system appearance cannot override it.
- **Goal:** Add an `appearance: "system" | "light" | "dark"` setting (default `"system"`), apply a `data-theme` attribute to both the main window and overlay, and keep the 4.5:1 contrast ratio in both themes.
- **Acceptance test:** Unit tests in `src/appearance.test.ts` and `src/settings.test.ts` verify `"system"`, `"light"` and `"dark"` resolution and theme attribute application.

### Add quick language and auto-paste toggles to the menu-bar tray menu

- **Rank:** Feature model. Total 25/40 (dictation 6, privacy 8, harmony 6, safety 5). Effort S. Estimate.
- **Area:** tray, settings, ui.
- **Location:** `src-tauri/src/tray.rs`, `src-tauri/src/lib.rs`, `src/hooks/useTrayIntegration.ts`, `src/trayState.ts`, `src/trayState.test.ts`.
- **Problem:** Switching between German, English and Auto-detect or toggling auto-paste temporarily requires opening the main window and navigating into settings.
- **Goal:** Add a "Sprache" submenu (`Automatisch`, `Deutsch`, `Englisch`) and an "Automatisch einfügen" check item to the tray menu, synced with `settings` and disabled while recording or when Accessibility permission is missing.
- **Acceptance test:** Rust unit tests in `src-tauri/src/tray.rs` and TypeScript tests in `src/trayState.test.ts` verify checked states and disabled gating during recording.

### Show the remaining character budget in the Whisper vocabulary editor

- **Rank:** Feature model. Total 25/40 (dictation 5, privacy 9, harmony 6, safety 5). Effort S. Estimate.
- **Area:** whisper, ui, settings.
- **Location:** `src/vocabulary.ts` (`buildWhisperPrompt`, `WHISPER_PROMPT_MAX_CHARS`), `src/views/SettingsView.tsx`, `src/vocabulary.test.ts`.
- **Problem:** `buildWhisperPrompt` silently drops terms once the 300-character budget is full. Users with many dictionary and vocabulary entries cannot see how much budget is used or how many terms are omitted.
- **Goal:** Add a pure helper `vocabularyBudget(dictionary, approved)` returning used characters, max characters and the count of omitted terms, and show a compact usage indicator in the vocabulary section of `SettingsView.tsx`.
- **Acceptance test:** Unit tests in `src/vocabulary.test.ts` report exact character usage and omitted count when combined terms exceed `WHISPER_PROMPT_MAX_CHARS`.

### Add a button to add selected editor words to the Whisper vocabulary

- **Rank:** Feature model. Total 25/40 (dictation 6, privacy 8, harmony 6, safety 5). Effort S. Estimate.
- **Area:** whisper, ui, feature.
- **Location:** `src/views/WorkspaceView.tsx`, `src/vocabulary.ts` (`addTerm`), `src/App.tsx`, `src/views/WorkspaceView.test.tsx`.
- **Problem:** When a user fixes a technical term or name in the editor, adding it to the Whisper recognition vocabulary requires opening settings and typing it again.
- **Goal:** When the user selects a single short term (1 to 64 characters) in the editor textarea, show a compact "+ Vokabular" button that calls `addTerm` and shows a confirmation status.
- **Acceptance test:** Component tests in `src/views/WorkspaceView.test.tsx` verify the button appears only for a valid non-empty selection and calls the vocabulary handler with the selected text.

### Show total local model storage usage in the model manager

- **Rank:** Feature model. Total 24/40 (dictation 3, privacy 9, harmony 7, safety 5). Effort S. Estimate.
- **Area:** whisper, llm, ui.
- **Location:** `src/models.ts`, `src/views/ModelManager.tsx`, `src/models.test.ts`.
- **Problem:** Users with multiple downloaded Whisper and Qwen models plus `.part` files cannot see the combined local disk space used without adding up each row manually.
- **Goal:** Add a pure helper `totalModelStorageBytes(whisperModels, textModels)` in `src/models.ts` summing installed and partial bytes, and show the total formatted size at the top of `ModelManager.tsx`.
- **Acceptance test:** Unit tests in `src/models.test.ts` sum installed and partial bytes across both model lists and return `0` when no optional models are installed.

### Configure the recording start and stop tone volume

- **Rank:** Feature model. Total 24/40 (dictation 4, privacy 9, harmony 6, safety 5). Effort S. Estimate.
- **Area:** audio, settings, ui.
- **Location:** `src/cues.ts` (`webAudioTone`, `createCuePlayer`), `src/cues.test.ts`, `src/settings.ts`, `src/settingsTransfer.ts`, `src/views/SettingsView.tsx`.
- **Problem:** `webAudioTone` plays at a fixed gain of `0.15`. On headphones that can feel too loud, while on quiet laptop speakers it can be hard to hear.
- **Goal:** Add a `recordingSoundVolume` setting (`0.05` to `0.5`, default `0.15`) with a range slider and "Testton" button in `SettingsView.tsx` when the recording sound is enabled.
- **Acceptance test:** Unit tests in `src/cues.test.ts` and `src/settings.test.ts` clamp out-of-range volume values and pass the configured gain to the tone output.

### Reset settings to defaults without deleting history or downloaded models

- **Rank:** Feature model. Total 24/40 (dictation 3, privacy 8, harmony 7, safety 6). Effort S. Estimate.
- **Area:** settings, ui, privacy.
- **Location:** `src/settings.ts`, `src/views/SettingsView.tsx`, `src/App.tsx`, `src/settings.test.ts`.
- **Problem:** Currently the only reset option is "Alle lokalen Daten löschen", which also deletes all downloaded multi-GB models and dictation history.
- **Goal:** Add an "Einstellungen zurücksetzen" button (with confirmation dialog) in `SettingsView.tsx` that restores `DEFAULT_SETTINGS` and re-registers default shortcuts without touching history, models or onboarding state.
- **Acceptance test:** Unit tests verify that resetting restores `DEFAULT_SETTINGS` while leaving `voicely-dictation-history` and `voicely-onboarding-completed` untouched in `localStorage`.

### Delete all unpinned history entries while keeping pinned entries

- **Rank:** Feature model. Total 24/40 (dictation 3, privacy 9, harmony 6, safety 6). Effort S. Estimate.
- **Area:** history, privacy, ui.
- **Location:** `src/history.ts`, `src/history.test.ts`, `src/views/HistoryView.tsx`.
- **Problem:** `HistoryView` lets the user delete one entry at a time or all entries at once. A user who wants to clear only unpinned entries while keeping pinned notes must delete them one by one.
- **Goal:** Add an "Unangeheftete löschen" action in `HistoryView.tsx` (visible when both pinned and unpinned entries exist) that deletes all unpinned entries after confirmation while keeping every pinned entry.
- **Acceptance test:** Unit tests in `src/history.test.ts` verify `removeUnpinnedEntries` keeps all pinned entries in order and removes all unpinned entries.

### Show a compact word diff between the original text and a finished rewrite

- **Rank:** Feature model. Total 23/40 (dictation 5, privacy 8, harmony 5, safety 5). Effort S. Estimate.
- **Area:** ui, llm, feature.
- **Location:** `src/wordDiff.ts`, `src/rewriteUndo.ts`, `src/views/WorkspaceView.tsx`, `src/styles.css`, `src/rewriteUndo.test.ts`.
- **Problem:** After a local LLM rewrite finishes, it is hard to spot subtle factual changes or dropped numbers in a longer paragraph without reading both versions side by side.
- **Goal:** Reuse the pure word-diff helper (`src/wordDiff.ts`) and add an "Änderungen anzeigen" toggle next to "Rückgängig" (available while rewrite undo is active) that highlights added and removed words in memory only.
- **Acceptance test:** Unit tests in `src/wordDiff.test.ts` and `src/views/WorkspaceView.test.tsx` verify added, removed and unchanged word tokens and toggling the diff view.

### Paginate the history list when more than 30 entries are stored

- **Rank:** Feature model. Total 23/40 (dictation 3, privacy 8, harmony 6, safety 6). Effort S. Estimate.
- **Area:** history, ui, tech-debt.
- **Location:** `src/views/HistoryView.tsx`, `src/history.ts`, `src/history.test.ts`.
- **Problem:** `HistoryView` renders every matching entry at once. With `historyMaxEntries` up to 1 000, rendering hundreds of DOM articles makes scrolling and searching sluggish.
- **Goal:** Show the first 30 visible entries by default with a "Mehr anzeigen" button that loads 30 more at a time (while Markdown and JSON export continue to export all matching filtered entries).
- **Acceptance test:** Unit tests verify pagination slicing and that search or filter changes reset the page count cleanly.

### Add a search input to filter settings sections

- **Rank:** Feature model. Total 23/40 (dictation 4, privacy 9, harmony 5, safety 5). Effort S. Estimate.
- **Area:** settings, ui.
- **Location:** `src/views/SettingsView.tsx`, `src/styles.css`.
- **Problem:** `SettingsView.tsx` holds many collapsible sections (voice commands, models, shortcuts, audio, dictionary, profiles, actions, Hindsight, retention, vocabulary, backup). Finding one option takes multiple clicks.
- **Goal:** Add a lightweight local filter input at the top of `SettingsView.tsx` that matches section titles and keywords, auto-opening matching `<details>` panels and hiding non-matching ones.
- **Acceptance test:** A unit test of the section-matching helper matches German and English keywords (for example "Mikrofon", "Auto-Paste", "Wörterbuch") to the matching section keys.

### Add built-in voice commands to toggle auto-paste and clear the editor

- **Rank:** Feature model. Total 22/40 (dictation 5, privacy 8, harmony 5, safety 4). Effort S. Estimate.
- **Area:** feature, voice-commands, settings.
- **Location:** `src-tauri/src/paste.rs` (`resolve_voice_command`), `src/hooks/useVoiceCommands.ts`, `src/VoiceCommandsSettings.tsx`, `src/App.tsx`.
- **Problem:** Voice commands support opening apps and pasting the last dictation, but cannot toggle auto-paste or clear the editor hands-free.
- **Goal:** Add fixed allowlist voice commands in German and English ("Auto-Paste an", "Auto-Paste aus", "Editor leeren", "auto paste on", "auto paste off", "clear editor") handled locally without shell execution.
- **Acceptance test:** Rust unit tests in `src-tauri/src/paste.rs` resolve all 6 phrases to typed actions and reject unknown phrases.

### Allow copying the raw transcript from any history entry

- **Rank:** Feature model. Total 21/40 (dictation 3, privacy 8, harmony 6, safety 4). Effort S. Estimate.
- **Area:** history, ui.
- **Location:** `src/views/HistoryView.tsx`, `src/history.test.ts`.
- **Problem:** Each history entry stores both `text` and `raw`, but `HistoryView` only allows copying `text`. Users who want the unedited Whisper output must open the entry in the editor first.
- **Goal:** Add a compact "Roh kopieren" button on history entries where `raw.trim()` differs from `text.trim()` so the user can copy the raw transcript in one click.
- **Acceptance test:** A helper test returns `true` only when `raw` is non-empty and differs from `text`.

## Priority 4

### Support Whisper Large v3 Turbo quantized model as an optional download

- **Rank:** Feature model. Total 20/40 (dictation 8, privacy 7, harmony 3, safety 2). Effort M. Estimate.
- **Area:** whisper, worker, packaging.
- **Location:** `src-tauri/src/models.rs` (`WHISPER_MODELS`), `src/views/ModelManager.tsx`, `src/whisperModels.test.ts`.
- **Problem:** The most accurate Whisper option is Whisper Medium (1.5 GB). Apple Silicon Macs can run `ggml-large-v3-turbo-q5_0.bin` (~574 MB) with higher German and English accuracy at comparable speed.
- **Goal:** Add `whisper-large-v3-turbo-q5` with its pinned Hugging Face URL, expected size and SHA-256 checksum to `WHISPER_MODELS` as an explicit user download, keeping Whisper Small as the bundled default.
- **Acceptance test:** Unit tests in `src-tauri/src/models.rs` and `src/whisperModels.test.ts` validate the model entry's pinned SHA-256 format, size bounds and download/activate presentation.

### Resample and downmix non-16 kHz or stereo WAV files before local transcription

- **Rank:** Feature model. Total 19/40 (dictation 5, privacy 8, harmony 4, safety 2). Effort M. Estimate.
- **Area:** audio, whisper, feature.
- **Location:** `src-tauri/src/lib.rs` (`validate_wav_bytes`, `pick_wav_file`), `src-tauri/src/bin/whisper-worker.rs`.
- **Problem:** `pick_wav_file` rejects any WAV file that is not already 16 kHz mono 16-bit PCM. Voice memos exported from phones or recorders are commonly 44.1 kHz or 48 kHz stereo WAV files.
- **Goal:** Accept 16-bit PCM WAV files with 1 or 2 channels and sample rates from 8 kHz to 48 kHz, downmixing stereo to mono and linearly resampling to 16 kHz locally in Rust before sending to `whisper-worker`.
- **Acceptance test:** Rust unit tests convert a synthetic 48 kHz stereo 16-bit WAV into a 16 kHz mono WAV of the expected sample count and still reject non-WAV or oversized files.

### Add a guided live dictation test step to the onboarding

- **Rank:** Feature model. Total 18/40 (dictation 5, privacy 8, harmony 3, safety 2). Effort M. Estimate.
- **Area:** onboarding, ui, whisper.
- **Location:** `src/Onboarding.tsx`, `src/App.tsx`, `src/styles.css`.
- **Problem:** Onboarding tests the microphone level and global shortcut, but does not let the user try a short test dictation before finishing setup.
- **Goal:** Add an optional final onboarding step where the user can speak one test sentence, see the local Whisper transcript appear immediately (without saving it to history or auto-pasting) and finish onboarding.
- **Acceptance test:** A component test verifies the test step can be skipped, displays the transcribed sample text on completion and writes no history entry.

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
