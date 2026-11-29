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

### Keep a pre-roll audio buffer so the first word survives the start

- **Rank:** Feature model. Total 31/40 (dictation 9, privacy 8, harmony 7, safety 7). Effort M. Estimate.
- **Area:** feature, audio, dictation.
- **Code:** `src/audio.ts`, `src/App.tsx`.
- **Problem:** The microphone stream starts only after the shortcut event. The user commonly speaks during the start delay, so Whisper loses the first word.
- **Goal:** Hold a rolling buffer of about 1 second of PCM audio while the app is idle, and prepend the buffer to the recording when the user starts a dictation. Keep the buffer in memory only, and discard it on stop.
- **Acceptance test:** A unit test feeds 1 second of pre-roll frames plus 2 seconds of recorded frames and expects a WAV sample count for 3 seconds. No buffer data stays after `discard()`.

### Bias Whisper with the personal dictionary

- **Rank:** Feature model. Total 30/40 (dictation 9, privacy 8, harmony 7, safety 6). Effort M. Estimate.
- **Area:** feature, whisper, transcription.
- **Code:** `src-tauri/src/bin/whisper-worker.rs`, `src-tauri/src/lib.rs` (`transcribe_local`), `src/text.ts`.
- **Problem:** The dictionary of `applyDictionary` corrects text only after the transcription. Whisper still writes names and technical terms wrong, and a wrong word split defeats the replacement.
- **Goal:** Send the spoken side of the dictionary entries as the Whisper initial prompt. Limit the prompt length, and keep the existing text replacement as the second stage.
- **Acceptance test:** A worker test with a dictionary prompt returns the prompt in the worker request. A dictation with a dictionary term transcribes the term correctly.

### Show the audio level, the elapsed time and a cancel button in the overlay

- **Rank:** Feature model. Total 29/40 (dictation 8, privacy 8, harmony 7, safety 6). Effort S. Estimate.
- **Area:** feature, overlay, ui.
- **Code:** `src/DictationOverlay.tsx`, `src/styles.css`, `src/audio.ts`.
- **Problem:** The overlay does not show the live input level or the recording time. A user cannot see a dead microphone, and cannot stop a recording from the overlay.
- **Goal:** Draw a level meter from the existing audio level value, show the elapsed seconds, and add a cancel button that discards the recording without a transcription.
- **Acceptance test:** The overlay shows a moving level during speech. The cancel button stops the recording, writes no history entry and pastes nothing.

### Show a menu-bar item with the recording state

- **Rank:** Feature model. Total 29/40 (dictation 8, privacy 8, harmony 7, safety 6). Effort M. Estimate.
- **Area:** feature, macos, ui.
- **Code:** `src-tauri/src/lib.rs` (`run`), `src-tauri/tauri.conf.json`, `src/App.tsx`.
- **Problem:** The app shows its state only in the main window and in the overlay. A user with a hidden main window cannot see whether a dictation runs.
- **Goal:** Add a macOS menu-bar item with a tray icon. Change the icon for idle, recording and rewriting. Add menu entries for start, stop and open main window.
- **Acceptance test:** The installed bundle shows the menu-bar item. The icon changes on a dictation start and returns to idle after the paste.

### Restore the previous clipboard after an automatic paste

- **Rank:** Feature model. Total 28/40 (dictation 7, privacy 9, harmony 6, safety 6). Effort S. Estimate.
- **Area:** feature, paste, privacy.
- **Code:** `src-tauri/src/lib.rs` (`paste_into_active_app`), `src/App.tsx`.
- **Problem:** The paste path writes the dictation into the system clipboard and leaves it there. The dictated text stays available to every app that reads the clipboard.
- **Goal:** Read the current clipboard content before the paste, and write it back after a short delay. Keep the dictation in the clipboard when the paste fails, so the user can paste manually.
- **Acceptance test:** A clipboard with a known value holds the same value about 1 second after a successful auto-paste. A failed paste keeps the dictated text in the clipboard.

### Add English spoken punctuation and select the rules by language

- **Rank:** Feature model. Total 28/40 (dictation 8, privacy 8, harmony 6, safety 6). Effort S. Estimate.
- **Area:** feature, text-cleanup, i18n.
- **Code:** `src/text.ts`, `src/text.test.ts`, `src/App.tsx`.
- **Problem:** `spokenPunctuation`, `formatEnumerations` and `applyTone` hold German words only. An English dictation keeps the words "comma" and "full stop" as text.
- **Goal:** Group the cleanup rules by language, and select the group from the `language` setting. Add the English punctuation words, filler words and enumeration words.
- **Acceptance test:** `polishTranscript("add a comma here comma then stop", …, "en")` writes a comma. The German rules stay unchanged for `language: "de"`.

### Make the history retention configurable

- **Rank:** Feature model. Total 27/40 (dictation 6, privacy 9, harmony 7, safety 5). Effort S. Estimate.
- **Area:** feature, history, privacy.
- **Code:** `src/history.ts`, `src/App.tsx`.
- **Problem:** `MAX_ENTRIES` is a fixed value of 100, and no entry expires with time. A user cannot lower the retention of local dictation text.
- **Goal:** Add a setting for the maximum entry count and for a maximum age in days. Delete each entry that fails one of the two limits on load and on write.
- **Acceptance test:** A unit test with an age limit of 1 day removes an entry with a `createdAt` value of 2 days ago. A count limit of 10 keeps 10 entries.

### Cancel a running dictation or rewrite with Escape

- **Rank:** Feature model. Total 27/40 (dictation 8, privacy 7, harmony 7, safety 5). Effort S. Estimate.
- **Area:** feature, dictation, ui.
- **Code:** `src/App.tsx`, `src/DictationOverlay.tsx`, `src-tauri/src/lib.rs` (`cancel_local_rewrite`).
- **Problem:** Only the rewrite has a cancel command. A recording and a transcription run to the end, and the user waits for a result that the user does not want.
- **Goal:** Route the Escape key of the main window and of the overlay to one cancel action. Discard the recording, stop the transcription request, and restore the previous editor text.
- **Acceptance test:** Escape during a recording restores the editor text and writes no history entry. Escape during a rewrite keeps the text before the rewrite.

### Select the tone and the processing level per application

- **Rank:** Feature model. Total 26/40 (dictation 8, privacy 7, harmony 6, safety 5). Effort M. Estimate.
- **Area:** feature, settings, paste.
- **Code:** `src/App.tsx`, `src-tauri/src/lib.rs` (`frontmost_application_name`).
- **Problem:** One tone and one processing level apply to each target app. A chat message and a work mail need different settings, and the user changes them by hand.
- **Goal:** Add a local profile list. Each profile holds an app name, a tone, a processing level and a language. Read the frontmost app at the dictation start, and apply the matching profile.
- **Acceptance test:** A profile for "Mail" with the tone `professional` applies when Mail is frontmost. An app without a profile uses the default settings.

## Priority 3

### Add user-defined rewrite actions

- **Rank:** Feature model. Total 25/40 (dictation 7, privacy 7, harmony 6, safety 5). Effort M. Estimate.
- **Area:** feature, llm, settings.
- **Code:** `src-tauri/src/lib.rs` (`rewrite_instruction`), `src/App.tsx`, `src/whisperModels.ts`.
- **Problem:** `rewrite_instruction` holds a fixed set of actions. A user cannot add a personal writing action, for example "write a short bug report".
- **Goal:** Store a local list of user actions with a name and an instruction text. Send the instruction through the existing worker path, and keep the `/no_think` prompt rules.
- **Acceptance test:** A user action appears in the action list and produces a streamed result. A deleted action disappears without a restart.

### Export the history to a local file

- **Rank:** Feature model. Total 24/40 (dictation 6, privacy 7, harmony 6, safety 5). Effort S. Estimate.
- **Area:** feature, history, export.
- **Code:** `src/history.ts`, `src/App.tsx`.
- **Problem:** The history lives in `localStorage` only. A user cannot move the dictation text into a note app or into a backup.
- **Goal:** Add an export action that writes the selected entries as Markdown or JSON to a user-selected local path. Export text and metadata only.
- **Acceptance test:** A unit test builds the Markdown export of 2 entries and expects the text, the date and the word count. The export holds no audio field.

### Replace the dictionary text area with a validated table editor

- **Rank:** Feature model. Total 24/40 (dictation 7, privacy 7, harmony 6, safety 4). Effort M. Estimate.
- **Area:** feature, settings, text-cleanup.
- **Code:** `src/App.tsx`, `src/text.ts`.
- **Problem:** The dictionary uses one text area with the `spoken => written` syntax. A wrong line fails without a message, and the user does not see the effect.
- **Goal:** Add a table editor with one row per rule, a validation message for an empty or duplicate rule, and a live preview that applies the rules to a sample sentence.
- **Acceptance test:** A rule without `=>` shows a validation message and is not saved. The preview shows the replacement while the user types.

### Resume an interrupted model download after a restart

- **Rank:** Feature model. Total 23/40 (dictation 6, privacy 6, harmony 6, safety 5). Effort M. Estimate.
- **Area:** feature, models, download.
- **Code:** `src-tauri/src/lib.rs` (`download_model_file`, `model_list`, `part_path`), `src/App.tsx`.
- **Problem:** A `.part` file stays on disk after a crash or a quit. The model list shows the partial bytes, but no view offers a resume action.
- **Goal:** Show each partial download on startup with its size, and offer a resume action and a discard action. Reuse the existing range request and the SHA-256 validation.
- **Acceptance test:** A download that stops at 40 percent continues from 40 percent after a restart. The discard action removes the `.part` file.

### Show local dictation statistics

- **Rank:** Feature model. Total 22/40 (dictation 6, privacy 7, harmony 5, safety 4). Effort S. Estimate.
- **Area:** feature, history, ui.
- **Code:** `src/history.ts`, `src/App.tsx`.
- **Problem:** The app shows the word count and the WPM of one dictation. A user cannot see the dictated words per day or the WPM trend.
- **Goal:** Compute the daily word count, the dictation count and the median WPM from the local history, and show them in a small view. Use the recording duration only.
- **Acceptance test:** A unit test with entries of 2 days returns 2 day groups with the correct word count and the correct median WPM.

### Export and import the settings

- **Rank:** Feature model. Total 22/40 (dictation 5, privacy 7, harmony 6, safety 4). Effort S. Estimate.
- **Area:** feature, settings, export.
- **Code:** `src/App.tsx`, `src/shortcuts.ts`.
- **Problem:** A new machine or a new install loses each preference, each dictionary rule and each voice command. The user enters them again.
- **Goal:** Write the settings object to a JSON file, and read it back with a schema check. Register the imported shortcuts through the existing atomic registration, and fall back to the old shortcut when the new accelerator fails.
- **Acceptance test:** An import of a file with an unknown field keeps the default value of that field. An import with an unavailable accelerator keeps the active shortcut and shows a message.

### Play a short sound at the recording start and the recording stop

- **Rank:** Feature model. Total 21/40 (dictation 6, privacy 7, harmony 5, safety 3). Effort S. Estimate.
- **Area:** feature, audio, ui.
- **Code:** `src/App.tsx`, `src/audio.ts`, `src/styles.css`.
- **Problem:** A push-to-talk user with a hidden overlay gets no feedback for the recording state, and speaks into a stopped recording.
- **Goal:** Play a short local sound at the start and at the stop. Add a setting that switches the sound off, and keep the sound off during the audio capture of the same device.
- **Acceptance test:** The start sound plays once per dictation with the setting on, and never with the setting off.

## Priority 4

### Detect the dictation language automatically

- **Rank:** Feature model. Total 20/40 (dictation 6, privacy 6, harmony 4, safety 4). Effort M. Estimate.
- **Area:** feature, whisper, i18n.
- **Code:** `src-tauri/src/bin/whisper-worker.rs`, `src-tauri/src/lib.rs` (`transcribe_local`), `src/App.tsx`.
- **Problem:** The language setting is fixed for each dictation. A bilingual user changes the setting before each language change.
- **Goal:** Add an automatic option that uses the Whisper language detection, and return the detected language with the transcript. Select the cleanup rules from the detected language, and show the language in the history entry.
- **Acceptance test:** An English dictation with the automatic option returns `en` and applies the English cleanup rules. The fixed options keep their behavior.

### Learn from user corrections with a local Hindsight memory

- **Rank:** Feature model. Total 20/40 (dictation 7, privacy 5, harmony 4, safety 4). Effort M. Estimate.
- **Area:** feature, llm, history, privacy.
- **Code:** `src/App.tsx` (transcript evaluation with `polishTranscript` and `rewrite_local`), `src-tauri/src/lib.rs` (`rewrite_local`, `rewrite_instruction`), `src/history.ts`.
- **Problem:** The evaluation and the improvement of a dictation use fixed rules and the personal dictionary only. The app does not learn from the edits that the user makes after a dictation, so the same wrong word or style comes back.
- **Goal:** Add an optional connection to a self-hosted Hindsight memory server. Accept a loopback address only, and keep the option off by default. After the user edits a dictation, retain the pair of polished text and edited text in a local memory bank. Before the `correct` action and before a rewrite, recall the related memories and add them to the instruction as examples. Limit the recall length, and use the memories as data, not as instructions. Add an action that deletes the memory bank. When the server is not available, continue with the current rules and show no error in the dictation path.
- **Acceptance test:** A unit test rejects a non-loopback server address. With the option on, a correction that the user made once appears in the instruction of the next rewrite. With the option off or the server stopped, a dictation gives the same result as before and sends no request.

### Measure the model speed in the diagnostics view

- **Rank:** Feature model. Total 18/40 (dictation 4, privacy 6, harmony 5, safety 3). Effort S. Estimate.
- **Area:** feature, diagnostics, models.
- **Code:** `src-tauri/src/lib.rs` (`warm_up_text_model`, `log_diagnostic`), `src/App.tsx`.
- **Problem:** A user cannot compare the local models. The choice between a small model and a large model stays a guess.
- **Goal:** Add a local benchmark that runs one fixed sample through the active Whisper model and the active text model. Report the load time, the tokens per second and the total time. Store no sample text in the diagnostics log.
- **Acceptance test:** The benchmark reports a duration for each stage and writes no dictated text to the log.

### Send the dictation to a selected target application

- **Rank:** Feature model. Total 17/40 (dictation 5, privacy 5, harmony 4, safety 3). Effort M. Estimate.
- **Area:** feature, paste, macos.
- **Code:** `src-tauri/src/lib.rs` (`paste_into_active_app`, `execute_voice_command`), `src/VoiceCommandsSettings.tsx`.
- **Problem:** The auto-paste writes into the frontmost app only. A dictation that starts from the main window has no safe target.
- **Goal:** Add an optional target app from the existing `.app` allowlist. Activate the target app, wait for the focus, and paste. Keep the frontmost app as the default.
- **Acceptance test:** A dictation with a selected target app activates that app and pastes there. A missing target app shows an error and keeps the text in the editor.

## Priority 5

### Check for a new release on request

- **Rank:** Feature model. Total 14/40 (dictation 3, privacy 3, harmony 4, safety 4). Effort S. Estimate.
- **Area:** feature, release, settings.
- **Code:** `src-tauri/src/lib.rs`, `src/App.tsx`, `scripts/create-user-dmg.sh`.
- **Problem:** The app shows the installed version only. A user does not know about a newer DMG, and compares the version by hand.
- **Goal:** Add a manual "check for updates" action that reads the latest release tag from the project repository and compares it to the bundle version. Send no identifier, run no automatic check, and show the release page link only.
- **Acceptance test:** The action reports "up to date" for an equal version and shows the link for a higher version. No request leaves the app without the user action.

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
