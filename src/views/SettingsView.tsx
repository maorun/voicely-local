import { useMemo, useState } from "react";
import type { AudioProcessing } from "../audio";
import {
  clampCueVolume,
  createCuePlayer,
  MAX_CUE_VOLUME,
  MIN_CUE_VOLUME,
  webAudioTone,
} from "../cues";
import AppProfilesSettings from "../AppProfilesSettings";
import UserActionsSettings from "../UserActionsSettings";
import DictionaryEditor from "../DictionaryEditor";
import type { useAutostart } from "../hooks/useAutostart";
import type { useCorrectionMemory } from "../hooks/useCorrectionMemory";
import type { SystemStatus } from "../hooks/useEngineStatus";
import type { useHistory } from "../hooks/useHistory";
import type { useMicrophone } from "../hooks/useMicrophone";
import type { useModelManager } from "../hooks/useModelManager";
import type { useSettingsTransfer } from "../hooks/useSettingsTransfer";
import type { useShortcutSettings } from "../hooks/useShortcutSettings";
import type { useVocabulary } from "../hooks/useVocabulary";
import type { useVoiceCommands } from "../hooks/useVoiceCommands";
import {
  type AppearanceMode,
  MAX_RECORDING_MINUTES_OPTIONS,
  type MaxRecordingMinutes,
  type OverlayPlacement,
  type RecordingMode,
  RESET_SETTINGS_CONFIRMATION,
  type Settings,
  type SilenceSeconds,
} from "../settings";
import type { ProcessingLevel } from "../text";
import { removeTerm, vocabularyBudget, WHISPER_PROMPT_MAX_CHARS } from "../vocabulary";
import VoiceCommandsSettings from "../VoiceCommandsSettings";
import { DELETE_ALL_DATA_CONFIRMATION } from "../localData";
import { matchingSettingsSections } from "../settingsSearch";
import ModelManager from "./ModelManager";

type SettingsViewProps = {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  updateAudioProcessing: (key: keyof AudioProcessing, value: boolean) => void;
  commands: ReturnType<typeof useVoiceCommands>;
  modelManager: ReturnType<typeof useModelManager>;
  microphone: ReturnType<typeof useMicrophone>;
  systemStatus: SystemStatus | null;
  requestAccessibilityPermission: () => Promise<boolean>;
  autostart: ReturnType<typeof useAutostart>;
  recording: boolean;
  shortcutSettings: ReturnType<typeof useShortcutSettings>;
  settingsTransfer: ReturnType<typeof useSettingsTransfer>;
  memory: ReturnType<typeof useCorrectionMemory>;
  vocabulary: ReturnType<typeof useVocabulary>;
  retention: Pick<
    ReturnType<typeof useHistory>,
    "retentionDraft" | "setRetentionDraft" | "commitRetentionDraft"
  >;
  raw: string;
  onRestartOnboarding: () => void;
  onResetSettings: () => Promise<void>;
  onDeleteAllData: () => Promise<void>;
  deleteAllDataBlocked: boolean;
};

/** Shows the settings panels: voice commands, models, permissions, language and privacy. */
export default function SettingsView({
  settings,
  update,
  updateAudioProcessing,
  commands,
  modelManager,
  microphone,
  systemStatus,
  requestAccessibilityPermission,
  autostart,
  recording,
  shortcutSettings,
  settingsTransfer,
  memory,
  vocabulary,
  retention,
  raw,
  onRestartOnboarding,
  onResetSettings,
  onDeleteAllData,
  deleteAllDataBlocked,
}: SettingsViewProps) {
  const {
    commandShortcutDraft,
    commandShortcutMessage,
    capturingCommandShortcut,
    commandEditDraft,
    commandEditIndex,
    captureCommandShortcut,
    saveCommandShortcut,
    setCapturingCommandShortcut,
    setCommandShortcutDraft,
    addCustomCommand,
    deleteCustomCommand,
    setCommandEditIndex,
    setCommandEditDraft,
  } = commands;
  const { microphones, microphonePermission, requestMicrophonePermission, refreshMicrophones } =
    microphone;
  const { autostartEnabled, autostartMessage, toggleAutostart } = autostart;
  const {
    capturingShortcut,
    setCapturingShortcut,
    shortcutDraft,
    setShortcutDraft,
    shortcutMessage,
    captureShortcut,
    saveShortcut,
  } = shortcutSettings;
  const {
    activeMemory,
    memoryMessage,
    setMemoryMessage,
    memoryUrlError,
    memoryUrlConfirmed,
    toggleCorrectionMemory,
    deleteCorrectionMemory,
  } = memory;
  const {
    vocabularyInput,
    setVocabularyInput,
    vocabularyMessage,
    setVocabularyMessage,
    vocabularyLoading,
    visibleSuggestions,
    approveVocabularyTerm,
    loadVocabularySuggestions,
  } = vocabulary;
  const promptBudget = vocabularyBudget(settings.dictionary, settings.whisperVocabulary);
  const cueVolumePercent = Math.round((settings.recordingSoundVolume / MAX_CUE_VOLUME) * 100);
  const { retentionDraft, setRetentionDraft, commitRetentionDraft } = retention;
  const [searchQuery, setSearchQuery] = useState("");
  const searchActive = searchQuery.trim().length > 0;
  const matchedSections = useMemo(() => matchingSettingsSections(searchQuery), [searchQuery]);
  const forceOpen = searchActive ? true : undefined;
  return (
    <section className="settings">
      <div className="settings-search">
        <input
          type="search"
          className="settings-search-input"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Einstellungen durchsuchen …"
          aria-label="Einstellungen durchsuchen"
        />
        {searchQuery && (
          <button
            type="button"
            className="settings-search-clear"
            onClick={() => setSearchQuery("")}
            aria-label="Suche leeren"
          >
            Leeren
          </button>
        )}
      </div>
      {matchedSections.size === 0 && (
        <p className="settings-search-empty" role="status">
          Keine passenden Einstellungen gefunden.
        </p>
      )}
      {matchedSections.has("voiceCommands") && (
        <VoiceCommandsSettings
          commandShortcutDraft={commandShortcutDraft}
          commandShortcutMessage={commandShortcutMessage}
          capturingCommandShortcut={capturingCommandShortcut}
          commandMode={settings.commandMode}
          customAppCommands={settings.customAppCommands}
          pasteTargetAppPath={settings.pasteTargetAppPath}
          onChangePasteTarget={(path) => update("pasteTargetAppPath", path)}
          commandEditDraft={commandEditDraft}
          commandEditIndex={commandEditIndex}
          onCaptureCommandShortcut={captureCommandShortcut}
          onSaveCommandShortcut={saveCommandShortcut}
          onSetCapturingCommandShortcut={setCapturingCommandShortcut}
          onSetCommandShortcutDraft={setCommandShortcutDraft}
          onUpdateCommandMode={(mode) => update("commandMode", mode)}
          onAddCustomCommand={addCustomCommand}
          onDeleteCustomCommand={deleteCustomCommand}
          onEditCustomCommand={(index, command) => {
            setCommandEditIndex(index);
            setCommandEditDraft(command);
          }}
          onCancelEditCustomCommand={() => {
            setCommandEditIndex(null);
            setCommandEditDraft({ phrase: "", appPath: "" });
          }}
          onSetCommandEditDraft={setCommandEditDraft}
          open={forceOpen}
        />
      )}
      {matchedSections.has("models") && (
        <ModelManager
          models={modelManager}
          wifiOnlyDownloads={settings.wifiOnlyDownloads}
          onWifiOnlyDownloadsChange={(enabled) => update("wifiOnlyDownloads", enabled)}
          textModelIdleMinutes={settings.textModelIdleMinutes}
          onTextModelIdleMinutesChange={(minutes) => update("textModelIdleMinutes", minutes)}
          whisperIdleMinutes={settings.whisperIdleMinutes}
          onWhisperIdleMinutesChange={(minutes) => update("whisperIdleMinutes", minutes)}
          open={forceOpen}
        />
      )}
      {matchedSections.has("recordingAndPermissions") && (
        <details open={forceOpen}>
          <summary>
            Aufnahme-Shortcut und Berechtigungen <span>⌄</span>
          </summary>
          <div className="permission-row">
            <div>
              <strong>Mikrofon</strong>
              <span>
                {microphonePermission === "granted"
                  ? "Zugriff erteilt"
                  : microphonePermission === "denied"
                    ? "Zugriff verweigert"
                    : "Freigabe erforderlich"}
              </span>
            </div>
            <button onClick={requestMicrophonePermission}>
              {microphonePermission === "granted" ? "Erneut prüfen" : "Mikrofon erlauben"}
            </button>
          </div>
          <div className="permission-row">
            <div>
              <strong>Bedienungshilfen (Auto-Paste)</strong>
              <span>
                {systemStatus?.accessibilityGranted
                  ? "Zugriff erteilt"
                  : "Freigabe erforderlich für „In aktive App einfügen“"}
              </span>
            </div>
            <button onClick={() => void requestAccessibilityPermission()}>
              {systemStatus?.accessibilityGranted ? "Erneut prüfen" : "Bedienungshilfen erlauben"}
            </button>
          </div>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={settings.autoPasteEnabled}
              disabled={!systemStatus?.accessibilityGranted}
              onChange={(event) => update("autoPasteEnabled", event.target.checked)}
            />{" "}
            Automatisch in aktive App einfügen{" "}
            <span>
              Fügt den fertigen Text nach jedem Diktat direkt in das zuvor aktive Fenster ein — ohne
              Klick auf „In aktive App einfügen“. Erfordert Bedienungshilfen-Freigabe.
            </span>
          </label>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={settings.autoCopyEnabled}
              onChange={(event) => update("autoCopyEnabled", event.target.checked)}
            />{" "}
            Fertiges Diktat automatisch kopieren{" "}
            <span>
              Kopiert den fertigen Text nach einem Diktat automatisch in die Zwischenablage, wenn
              „Automatisch in aktive App einfügen“ nicht ausgeführt wird.
            </span>
          </label>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={settings.insertAtCursorEnabled}
              onChange={(event) => update("insertAtCursorEnabled", event.target.checked)}
            />{" "}
            Diktat an Cursor einfügen{" "}
            <span>
              Setzt ein neues Diktat an die Cursor-Position im Editor und behält den früheren Text.
              Aus: Das Diktat ersetzt den ganzen Editortext.
            </span>
          </label>
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={settings.recordingSoundEnabled}
              onChange={(event) => update("recordingSoundEnabled", event.target.checked)}
            />{" "}
            Signalton bei Aufnahmestart und -ende{" "}
            <span>
              Spielt einen kurzen lokalen Ton vor dem Start und nach dem Ende der Aufnahme. Der Ton
              wird nie mit aufgenommen. Bei aktivem Ton bleibt der Vorlauf-Puffer aus.
            </span>
          </label>
          {settings.recordingSoundEnabled && (
            <div className="cue-volume-setting">
              <label className="shortcut-setting">
                Signalton-Lautstärke ({cueVolumePercent} %)
                <input
                  type="range"
                  min={MIN_CUE_VOLUME}
                  max={MAX_CUE_VOLUME}
                  step={0.05}
                  value={settings.recordingSoundVolume}
                  onChange={(event) =>
                    update("recordingSoundVolume", clampCueVolume(Number(event.target.value)))
                  }
                  aria-label="Signalton-Lautstärke"
                />
              </label>
              <button
                type="button"
                className="refresh-microphones"
                onClick={() =>
                  void createCuePlayer(
                    () => true,
                    webAudioTone,
                    () => settings.recordingSoundVolume,
                  )("start")
                }
              >
                Testton
              </button>
            </div>
          )}
          <label className="wifi-only">
            <input
              type="checkbox"
              checked={autostartEnabled}
              onChange={() => void toggleAutostart()}
            />{" "}
            Voicely bei macOS-Anmeldung starten{" "}
            <span>
              Erstellt bzw. entfernt einen lokalen LaunchAgent nur für diesen Benutzer. Die App
              startet nach dem nächsten macOS-Neustart automatisch.
            </span>
          </label>
          {autostartMessage && <p className="shortcut-message">{autostartMessage}</p>}
          <label className="shortcut-setting">
            Mikrofon
            <select
              value={settings.microphoneId}
              onChange={(event) => update("microphoneId", event.target.value)}
              disabled={recording}
            >
              <option value="default">Systemstandard</option>
              {microphones.map((device, index) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Mikrofon ${index + 1}`}
                </option>
              ))}
            </select>
            <span>
              {microphones.length
                ? `${microphones.length} Eingabegerät${microphones.length === 1 ? "" : "e"} verfügbar`
                : "Mikrofonzugriff erteilen, um Geräte anzuzeigen."}
            </span>
          </label>
          <button className="refresh-microphones" onClick={refreshMicrophones}>
            Mikrofone aktualisieren
          </button>
          <fieldset className="audio-quality">
            <legend>Audioqualität</legend>
            <label>
              <input
                type="checkbox"
                checked={settings.audioProcessing.noiseSuppression}
                onChange={(event) =>
                  updateAudioProcessing("noiseSuppression", event.target.checked)
                }
              />{" "}
              Rauschunterdrückung <span>Reduziert konstante Hintergrundgeräusche.</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.audioProcessing.echoCancellation}
                onChange={(event) =>
                  updateAudioProcessing("echoCancellation", event.target.checked)
                }
              />{" "}
              Echounterdrückung <span>Verhindert Rückkopplung bei Lautsprechern.</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.audioProcessing.autoGainControl}
                onChange={(event) => updateAudioProcessing("autoGainControl", event.target.checked)}
              />{" "}
              Automatische Verstärkung <span>Gleicht leise und laute Sprache an.</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.preRollEnabled && !settings.recordingSoundEnabled}
                disabled={settings.recordingSoundEnabled}
                onChange={(event) => update("preRollEnabled", event.target.checked)}
              />{" "}
              Vorlauf-Puffer (1 Sekunde){" "}
              <span>
                Hält im Leerlauf das Mikrofon offen und speichert die letzte Sekunde nur im
                Arbeitsspeicher, damit das erste Wort nicht fehlt. Das Mikrofon-Symbol von macOS
                bleibt dann sichtbar. Nicht verfügbar, solange der Signalton aktiv ist.
              </span>
            </label>
          </fieldset>
          <label className="shortcut-setting">
            Aufnahmemodus
            <select
              value={settings.recordingMode}
              onChange={(event) => update("recordingMode", event.target.value as RecordingMode)}
            >
              <option value="toggle">Toggle — einmal drücken zum Starten/Stoppen</option>
              <option value="pushToTalk">Push-to-talk — gedrückt halten zum Aufnehmen</option>
            </select>
          </label>
          <label className="shortcut-setting">
            Automatisch bei Stille stoppen
            <select
              value={settings.silenceSeconds}
              onChange={(event) =>
                update("silenceSeconds", Number(event.target.value) as SilenceSeconds)
              }
            >
              <option value={0}>Aus — nur manuell stoppen</option>
              <option value={10}>Nach 10 Sekunden</option>
              <option value={12}>Nach 12 Sekunden — empfohlen</option>
              <option value={15}>Nach 15 Sekunden</option>
              <option value={20}>Nach 20 Sekunden</option>
            </select>
            <span>Gilt nur für den Toggle-Modus; Push-to-talk stoppt beim Loslassen.</span>
          </label>
          <label className="shortcut-setting">
            Maximale Aufnahmedauer
            <select
              value={settings.maxRecordingMinutes}
              onChange={(event) =>
                update("maxRecordingMinutes", Number(event.target.value) as MaxRecordingMinutes)
              }
            >
              {MAX_RECORDING_MINUTES_OPTIONS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  Nach {minutes} Minuten
                </option>
              ))}
            </select>
            <span>
              Gilt nur für den Toggle-Modus. Stoppt und transkribiert eine vergessene Aufnahme
              automatisch. Die Leiste warnt 30 Sekunden vorher.
            </span>
          </label>
          <label className="shortcut-setting">
            Diktat-Leiste platzieren
            <select
              value={settings.overlayPlacement}
              onChange={(event) =>
                update("overlayPlacement", event.target.value as OverlayPlacement)
              }
            >
              <option value="activeWindow">Am aktiven Fenster</option>
              <option value="rememberPosition">Letzte Position merken</option>
            </select>
            <span>
              Bei „Letzte Position merken“ bleibt die verschobene Position der Diktat-Leiste für das
              nächste Diktat erhalten, solange der Monitor verbunden ist.
            </span>
          </label>
          <label className="shortcut-setting">
            Erscheinungsbild
            <select
              value={settings.appearance}
              onChange={(event) => update("appearance", event.target.value as AppearanceMode)}
            >
              <option value="system">System</option>
              <option value="light">Hell</option>
              <option value="dark">Dunkel</option>
            </select>
            <span>
              Gilt für das Hauptfenster und die Diktat-Leiste. „System“ folgt der macOS-Darstellung.
            </span>
          </label>
          <label className="shortcut-setting">
            Globaler Aufnahme-Shortcut{" "}
            <span>
              {capturingShortcut
                ? "Jetzt gewünschte Tastenkombination drücken · Escape zum Abbrechen"
                : "Feld anklicken, dann gewünschte Tastenkombination drücken"}
            </span>
            <input
              className={capturingShortcut ? "shortcut-recorder capturing" : "shortcut-recorder"}
              value={capturingShortcut ? "Tastenkombination drücken …" : shortcutDraft}
              readOnly
              onFocus={() => setCapturingShortcut(true)}
              onClick={() => setCapturingShortcut(true)}
              onKeyDown={captureShortcut}
              onBlur={() => setCapturingShortcut(false)}
              aria-label="Globalen Aufnahme-Shortcut aufnehmen"
            />
          </label>
          <button className="save-shortcut" onClick={saveShortcut}>
            Shortcut speichern und aktivieren
          </button>
          {shortcutMessage && <p className="shortcut-message">{shortcutMessage}</p>}
          <p>
            Für „In aktive App einfügen“ verlangt macOS zusätzlich unter Datenschutz &amp;
            Sicherheit → Bedienungshilfen die Freigabe für Voicely.
          </p>
          <button className="restart-onboarding" onClick={onRestartOnboarding}>
            Onboarding erneut starten
          </button>
        </details>
      )}
      {matchedSections.has("languageAndPrivacy") && (
        <details open={forceOpen}>
          <summary>
            Sprache, Aufbereitung und Datenschutz <span>⌄</span>
          </summary>
          <div className="settings-grid">
            <label>
              Gesprochene Sprache
              <select
                value={settings.language}
                onChange={(e) => update("language", e.target.value)}
              >
                <option value="auto">Automatisch erkennen</option>
                <option value="de">Deutsch</option>
                <option value="en">Englisch</option>
                <option value="es">Spanisch</option>
                <option value="fr">Französisch</option>
              </select>
            </label>
            <label>
              Bearbeitungsstärke
              <select
                value={settings.processing}
                onChange={(e) => update("processing", e.target.value as ProcessingLevel)}
              >
                <option value="light">Behutsam — nur Wiederholungen</option>
                <option value="standard">Standard — Füllwörter bereinigen</option>
                <option value="strong">Konsequent — Füllphrasen reduzieren</option>
              </select>
            </label>
          </div>
          <DictionaryEditor
            dictionary={settings.dictionary}
            onChange={(dictionary) => update("dictionary", dictionary)}
          />
          <AppProfilesSettings
            profiles={settings.appProfiles}
            defaults={settings}
            onChange={(profiles) => update("appProfiles", profiles)}
          />
          <UserActionsSettings
            actions={settings.userActions}
            onChange={(actions) => update("userActions", actions)}
          />
          <fieldset className="audio-quality correction-memory">
            <legend>Aus Korrekturen lernen (Hindsight)</legend>
            <label>
              <input
                type="checkbox"
                checked={settings.correctionMemoryEnabled}
                onChange={(event) => toggleCorrectionMemory(event.target.checked)}
              />{" "}
              Korrekturen in einem lokalen Hindsight-Gedächtnis speichern{" "}
              <span>
                Standardmäßig aus. Speichert nach deiner Bearbeitung den polierten und den
                bearbeiteten Text auf einem selbst betriebenen Hindsight-Server auf diesem Gerät.
                Gelernte Einzelwörter ersetzt Voicely bei jedem Diktat. Ähnliche Korrekturen nutzt
                Voicely als Beispiele für „Korrektur“ und Umformulierungen. Hindsight wertet die
                Texte mit seinem eigenen Sprachmodell aus: Konfiguriere dort ein lokales Modell,
                sonst verlassen deine Diktate das Gerät. Die Auswertung läuft im Hintergrund, eine
                neue Korrektur wirkt deshalb erst nach einigen Sekunden.
              </span>
            </label>
            <label className="shortcut-setting">
              Hindsight-Adresse (nur localhost)
              <input
                value={settings.correctionMemoryUrl}
                onChange={(event) => {
                  update("correctionMemoryUrl", event.target.value);
                  setMemoryMessage("");
                }}
                spellCheck={false}
                aria-label="Hindsight-Adresse"
              />
            </label>
            <button
              className="clear-history"
              onClick={() => void deleteCorrectionMemory()}
              disabled={!memoryUrlConfirmed}
            >
              Korrektur-Gedächtnis löschen
            </button>
            {memoryUrlError && (
              <p className="shortcut-message" role="status">
                {memoryUrlError} Bis dahin sendet Voicely keine Anfrage.
              </p>
            )}
            {memoryMessage && (
              <p className="shortcut-message" role="status">
                {memoryMessage}
              </p>
            )}
          </fieldset>
          <fieldset className="audio-quality history-retention">
            <legend>Verlauf aufbewahren</legend>
            <label className="shortcut-setting">
              Maximale Anzahl Diktate
              <input
                type="number"
                min={1}
                max={1000}
                value={retentionDraft.entries}
                onChange={(event) =>
                  setRetentionDraft((draft) => ({ ...draft, entries: event.target.value }))
                }
                onBlur={commitRetentionDraft}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                aria-label="Maximale Anzahl Diktate im Verlauf"
              />
            </label>
            <label className="shortcut-setting">
              Maximales Alter in Tagen
              <input
                type="number"
                min={0}
                value={retentionDraft.days}
                onChange={(event) =>
                  setRetentionDraft((draft) => ({ ...draft, days: event.target.value }))
                }
                onBlur={commitRetentionDraft}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                aria-label="Maximales Alter der Diktate in Tagen"
              />
              <span>
                0 bedeutet: keine Altersgrenze. Voicely löscht Diktate über einem der beiden Limits
                beim Start, beim Speichern und beim Ändern der Limits. Die Altersgrenze gilt nicht
                fortlaufend: Ein Eintrag verfällt erst beim nächsten Start, Speichern oder Ändern.
              </span>
            </label>
          </fieldset>
          <fieldset className="audio-quality vocabulary">
            <legend>Erkennungs-Vokabular (Whisper)</legend>
            <p>
              Whisper erhält diese Begriffe als Hinweis und schreibt Namen und Fachwörter dadurch
              öfter richtig. Dazu zählt die geschriebene Seite deines Wörterbuchs. Der Hinweis
              bleibt auf diesem Gerät und ist auf {WHISPER_PROMPT_MAX_CHARS} Zeichen begrenzt. Er
              gilt für jede Sprache und kann die automatische Spracherkennung beeinflussen.
            </p>
            <div className="vocabulary-budget" role="status" aria-live="polite">
              <span className="vocabulary-budget-usage">
                {promptBudget.usedChars} / {promptBudget.maxChars} Zeichen genutzt
              </span>
              {promptBudget.omittedCount > 0 && (
                <span className="vocabulary-budget-warning">
                  {promptBudget.omittedCount === 1
                    ? "1 Begriff passt nicht mehr in den Hinweis"
                    : `${promptBudget.omittedCount} Begriffe passen nicht mehr in den Hinweis`}
                </span>
              )}
            </div>
            <div className="vocabulary-add">
              <input
                value={vocabularyInput}
                onChange={(event) => {
                  setVocabularyInput(event.target.value);
                  setVocabularyMessage("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") approveVocabularyTerm(vocabularyInput, true);
                }}
                placeholder="Begriff, zum Beispiel Typeless"
                aria-label="Neuer Begriff für Whisper"
              />
              <button
                className="refresh-microphones"
                onClick={() => approveVocabularyTerm(vocabularyInput, true)}
                disabled={!vocabularyInput.trim()}
              >
                Hinzufügen
              </button>
            </div>
            {settings.whisperVocabulary.length > 0 && (
              <ul className="vocabulary-terms" aria-label="Freigegebene Begriffe">
                {settings.whisperVocabulary.map((term) => (
                  <li key={term}>
                    <span>{term}</span>
                    <button
                      onClick={() =>
                        update("whisperVocabulary", removeTerm(settings.whisperVocabulary, term))
                      }
                      aria-label={`${term} entfernen`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              className="refresh-microphones"
              onClick={() => void loadVocabularySuggestions()}
              disabled={!activeMemory || vocabularyLoading}
            >
              Vorschläge aus Hindsight laden
            </button>
            {visibleSuggestions.length > 0 && (
              <ul className="vocabulary-terms suggestions" aria-label="Vorschläge aus Hindsight">
                {visibleSuggestions.map((term) => (
                  <li key={term}>
                    <span>{term}</span>
                    <button
                      onClick={() => approveVocabularyTerm(term, false)}
                      aria-label={`${term} übernehmen`}
                    >
                      +
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {vocabularyMessage && (
              <p className="shortcut-message" role="status">
                {vocabularyMessage}
              </p>
            )}
          </fieldset>
          <p>
            Mit „Automatisch erkennen“ erkennt Whisper die Sprache selbstständig und wendet passende
            Satzzeichen- und Aufbereitungsregeln an.
          </p>
          <p>
            Whisper Small (ca. 466 MB) ist Bestandteil der App. Aufnahme, Transkription und
            Aufbereitung funktionieren ohne Internetverbindung. Diktate und Transkripte werden nie
            hochgeladen.
          </p>
        </details>
      )}
      {matchedSections.has("backup") && (
        <details open={forceOpen}>
          <summary>
            Einstellungen sichern <span>⌄</span>
          </summary>
          <p>
            Exportiere deine Einstellungen als JSON-Datei, zum Beispiel für einen neuen Mac. Der
            Export enthält Wörterbuch, Fachbegriffe, Sprachbefehle, App-Profile, eigene Aktionen und
            Shortcuts. Mikrofon, Korrekturgedächtnis und Verlaufslimits bleiben lokal. Diktate sind
            nie enthalten.
          </p>
          <div>
            <button
              className="refresh-microphones"
              onClick={() => void settingsTransfer.exportSettings()}
              disabled={settingsTransfer.transferring}
            >
              Einstellungen exportieren
            </button>
            <button
              className="refresh-microphones"
              onClick={() => void settingsTransfer.importSettings()}
              disabled={settingsTransfer.transferring || settingsTransfer.importBlocked}
            >
              Einstellungen importieren
            </button>
          </div>
          {settingsTransfer.transferMessage && (
            <p className="shortcut-message" role="status">
              {settingsTransfer.transferMessage}
            </p>
          )}
          <button
            className="refresh-microphones"
            onClick={() => {
              if (confirm(RESET_SETTINGS_CONFIRMATION)) void onResetSettings();
            }}
            disabled={deleteAllDataBlocked}
          >
            Einstellungen zurücksetzen
          </button>
          <button
            className="delete-all-data"
            onClick={() => {
              if (confirm(DELETE_ALL_DATA_CONFIRMATION)) void onDeleteAllData();
            }}
            disabled={deleteAllDataBlocked}
          >
            Alle lokalen Daten löschen
          </button>
        </details>
      )}
      {!searchActive && raw && (
        <details>
          <summary>
            Rohtranskript anzeigen <span>⌄</span>
          </summary>
          <p className="raw">{raw}</p>
        </details>
      )}
    </section>
  );
}
