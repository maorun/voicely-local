import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { APPEARANCE_EVENT, applyAppearance } from "./appearance";
import { type AudioProcessing } from "./audio";
import Onboarding from "./Onboarding";
import { useAutostart } from "./hooks/useAutostart";
import { useCorrectionMemory } from "./hooks/useCorrectionMemory";
import { useDiagnostics } from "./hooks/useDiagnostics";
import { useDictation } from "./hooks/useDictation";
import { useEngineStatus } from "./hooks/useEngineStatus";
import { useHistory } from "./hooks/useHistory";
import { useMicrophone } from "./hooks/useMicrophone";
import { useModelManager } from "./hooks/useModelManager";
import { useSettings } from "./hooks/useSettings";
import { useShortcutRegistrations } from "./hooks/useShortcutRegistrations";
import { useSettingsTransfer } from "./hooks/useSettingsTransfer";
import { useShortcutSettings } from "./hooks/useShortcutSettings";
import { useToast } from "./hooks/useToast";
import { useTrayIntegration } from "./hooks/useTrayIntegration";
import { pasteLastEntry } from "./trayState";
import { useVocabulary } from "./hooks/useVocabulary";
import { useVoiceCommands } from "./hooks/useVoiceCommands";
import { clearLocalStorageData, runDeleteAllData } from "./localData";
import { resetSettingsToDefaults, type Settings } from "./settings";
import type { ShortcutState } from "./shortcuts";
import DiagnosticsView from "./views/DiagnosticsView";
import HeroView from "./views/HeroView";
import HistoryView from "./views/HistoryView";
import SettingsView from "./views/SettingsView";
import { useReleaseCheck } from "./hooks/useReleaseCheck";
import SystemStatusView from "./views/SystemStatusView";
import TrainingView from "./views/TrainingView";
import WorkspaceView from "./views/WorkspaceView";
import { addTerm } from "./vocabulary";

const ONBOARDING_KEY = "voicely-onboarding-completed";

export default function App() {
  const [settings, setSettings] = useSettings();
  const history = useHistory(settings, setSettings);
  const engine = useEngineStatus();
  const { ready, status, setStatus, systemStatus, refreshSystemStatus } = engine;
  const diagnostics = useDiagnostics();
  const [toast, setToast] = useToast();
  const [onboarding, setOnboarding] = useState(
    () => localStorage.getItem(ONBOARDING_KEY) !== "true",
  );
  const [recordingCommand, setRecordingCommand] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const releaseCheck = useReleaseCheck(appVersion);
  const shortcutActionRef = useRef<(state: ShortcutState) => void>(() => undefined);
  const commandShortcutActionRef = useRef<(state: ShortcutState) => void>(() => undefined);
  useEffect(() => {
    void getVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion("unbekannt"));
  }, []);
  useEffect(() => {
    applyAppearance(settings.appearance);
    void emit(APPEARANCE_EVENT, { appearance: settings.appearance }).catch(() => undefined);
  }, [settings.appearance]);
  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }
  function updateAudioProcessing(key: keyof AudioProcessing, value: boolean) {
    setSettings((current) => ({
      ...current,
      audioProcessing: { ...current.audioProcessing, [key]: value },
    }));
  }
  const microphone = useMicrophone({
    microphoneId: settings.microphoneId,
    setSettings,
    setStatus,
  });
  const modelManager = useModelManager({
    wifiOnlyDownloads: settings.wifiOnlyDownloads,
    textModelIdleMinutes: settings.textModelIdleMinutes,
    whisperIdleMinutes: settings.whisperIdleMinutes,
    setToast,
    refreshSystemStatus,
  });
  const registrations = useShortcutRegistrations({
    ready,
    shortcut: settings.shortcut,
    commandShortcut: settings.commandShortcut,
    shortcutActionRef,
    commandShortcutActionRef,
    setStatus,
  });
  const autostart = useAutostart();
  const memory = useCorrectionMemory({ settings, update });
  const vocabulary = useVocabulary({ settings, update, activeMemory: memory.activeMemory });
  const dictation = useDictation({
    settings,
    systemStatus,
    activeMemory: memory.activeMemory,
    microphonePermission: microphone.microphonePermission,
    onboarding,
    recordingCommand,
    setStatus,
    addHistoryItem: history.addEntry,
    retainCorrection: memory.retainCorrection,
    setCorrectionBaseline: memory.setCorrectionBaseline,
    onOverlayMoved: (position) => update("overlayPosition", position),
  });
  const { raw, setRaw, text, setText, recording, busy, rewriting } = dictation;
  const commands = useVoiceCommands({
    settings,
    update,
    setStatus,
    setToast,
    microphonePermission: microphone.microphonePermission,
    accessibilityGranted: systemStatus?.accessibilityGranted ?? false,
    history: history.history,
    recordingCommand,
    setRecordingCommand,
    dictation,
    registrations,
    commandShortcutActionRef,
  });
  useTrayIntegration({
    ready,
    recording,
    busy,
    rewriting,
    recordingCommand,
    recordingKindRef: dictation.recordingKindRef,
    startRecording: dictation.startRecording,
    stop: dictation.stop,
    stopCommand: commands.stopCommand,
    historyCount: history.history.length,
    accessibilityGranted: systemStatus?.accessibilityGranted ?? false,
    pasteLast: () =>
      pasteLastEntry(history.history, dictation.pasteHistoryText).then(() => undefined),
    microphones: microphone.microphones,
    microphoneId: settings.microphoneId,
    onSelectMicrophone: (microphoneId) => update("microphoneId", microphoneId),
    language: settings.language,
    autoPasteEnabled: settings.autoPasteEnabled,
    onSelectLanguage: (language) => update("language", language),
    onToggleAutoPaste: (enabled) => update("autoPasteEnabled", enabled),
  });
  const settingsTransfer = useSettingsTransfer({
    settings,
    setSettings,
    registrations,
    shortcutActionRef,
    commandShortcutActionRef,
    setStatus,
    busyRecording: recording || recordingCommand,
  });
  const shortcutSettings = useShortcutSettings({
    settings,
    update,
    setStatus,
    registrations,
    shortcutActionRef,
    startRecording: dictation.startRecording,
    stop: dictation.stop,
    toggleRecording: dictation.toggleRecording,
  });
  function addVocabularyTerm(term: string) {
    const change = addTerm(settings.whisperVocabulary, term);
    if (change.message) {
      setStatus(change.message);
      return;
    }
    update("whisperVocabulary", change.terms);
    const added = change.terms[change.terms.length - 1];
    setStatus(`„${added}“ zum Whisper-Vokabular hinzugefügt`);
  }
  async function resetSettings() {
    const defaults = resetSettingsToDefaults();
    const problems: string[] = [];
    if (ready) {
      try {
        await registrations.shortcutRegistration.set(defaults.shortcut, (event) =>
          shortcutActionRef.current(event.state),
        );
      } catch {
        defaults.shortcut = registrations.shortcutRegistration.active ?? settings.shortcut;
        problems.push("Diktier-Shortcut");
      }
      registrations.setShortcut(registrations.shortcutRegistration.active !== null);
      try {
        await registrations.commandShortcutRegistration.set(defaults.commandShortcut, (event) =>
          commandShortcutActionRef.current(event.state),
        );
      } catch {
        defaults.commandShortcut =
          registrations.commandShortcutRegistration.active ?? settings.commandShortcut;
        problems.push("Befehls-Shortcut");
      }
      registrations.setCommandShortcut(registrations.commandShortcutRegistration.active !== null);
    }
    setSettings(defaults);
    setStatus(
      problems.length > 0
        ? `Einstellungen zurückgesetzt. Nicht verfügbar: ${problems.join(", ")}. Der bisherige Shortcut bleibt aktiv.`
        : "Einstellungen auf Standardwerte zurückgesetzt.",
    );
  }
  // Delete the model files and the log natively, then clear the stored data and reload. The reload shows the onboarding with default settings and an empty history.
  async function deleteAllData() {
    const error = await runDeleteAllData({
      deleteNative: () => invoke("delete_all_local_data"),
      clearStorage: () => void clearLocalStorageData(),
      reload: () => window.location.reload(),
    });
    if (error !== null) setStatus(error);
  }
  return (
    <main>
      {onboarding && (
        <Onboarding
          microphonePermission={microphone.microphonePermission}
          onRequestMicrophone={microphone.requestMicrophonePermission}
          microphones={microphone.microphones}
          microphoneId={settings.microphoneId}
          audioProcessing={settings.audioProcessing}
          accessibilityGranted={systemStatus?.accessibilityGranted ?? false}
          onRequestAccessibility={engine.requestAccessibilityPermission}
          recordingMode={settings.recordingMode}
          onRecordingModeChange={(recordingMode) => update("recordingMode", recordingMode)}
          shortcut={shortcutSettings.shortcutDraft}
          capturingShortcut={shortcutSettings.capturingShortcut}
          shortcutMessage={shortcutSettings.shortcutMessage}
          onSetCapturingShortcut={shortcutSettings.setCapturingShortcut}
          onCaptureShortcut={shortcutSettings.captureShortcut}
          onShortcutChange={shortcutSettings.setShortcutDraft}
          onSaveShortcut={shortcutSettings.saveShortcut}
          models={modelManager.textModels}
          modelAction={modelManager.modelAction}
          onManageModel={modelManager.manageModel}
          downloadProgress={modelManager.downloadProgress}
          onCancelDownload={modelManager.cancelModelDownload}
          whisperReady={ready}
          onFinish={() => {
            localStorage.setItem(ONBOARDING_KEY, "true");
            setOnboarding(false);
          }}
        />
      )}
      <HeroView appVersion={appVersion} history={history.history} />
      <WorkspaceView
        settings={settings}
        update={update}
        ready={ready}
        status={status}
        recording={recording}
        busy={busy}
        rewriting={rewriting}
        modelWarming={modelManager.modelWarming}
        shortcut={shortcutSettings.shortcut}
        raw={raw}
        setRaw={setRaw}
        text={text}
        setText={setText}
        setSelection={dictation.setSelection}
        toggleRecording={dictation.toggleRecording}
        toggleShortcut={shortcutSettings.toggleShortcut}
        transcribeWavFile={dictation.transcribeWavFile}
        retainCorrection={memory.retainCorrection}
        onAddVocabularyTerm={addVocabularyTerm}
        repolish={dictation.repolish}
        rewrite={dictation.rewrite}
        cancelRewrite={dictation.cancelRewrite}
        canUndoRewrite={dictation.canUndoRewrite}
        rewriteUndoCount={dictation.rewriteUndoCount}
        rewriteUndoBefore={dictation.rewriteUndoBefore}
        undoRewrite={dictation.undoRewrite}
        autoPaste={dictation.autoPaste}
        copy={dictation.copy}
      />
      <SystemStatusView
        systemStatus={systemStatus}
        microphonePermission={microphone.microphonePermission}
        refreshSystemStatus={refreshSystemStatus}
        releaseCheck={releaseCheck}
      />
      <SettingsView
        settings={settings}
        update={update}
        updateAudioProcessing={updateAudioProcessing}
        commands={commands}
        modelManager={modelManager}
        microphone={microphone}
        systemStatus={systemStatus}
        requestAccessibilityPermission={engine.requestAccessibilityPermission}
        autostart={autostart}
        recording={recording}
        shortcutSettings={shortcutSettings}
        settingsTransfer={settingsTransfer}
        memory={memory}
        vocabulary={vocabulary}
        retention={history}
        raw={raw}
        onResetSettings={resetSettings}
        onDeleteAllData={deleteAllData}
        deleteAllDataBlocked={recording || recordingCommand || busy || rewriting}
        onRestartOnboarding={() => {
          localStorage.removeItem(ONBOARDING_KEY);
          setOnboarding(true);
        }}
      />
      <TrainingView
        settings={settings}
        update={update}
        ready={ready}
        disabled={recording || recordingCommand || busy || rewriting}
        activeMemory={memory.activeMemory}
      />
      <DiagnosticsView diagnostics={diagnostics} />
      <HistoryView
        history={history.history}
        canPaste={
          Boolean(systemStatus?.accessibilityGranted) &&
          !recording &&
          !recordingCommand &&
          !busy &&
          !rewriting
        }
        onOpen={(entry) => {
          memory.retainCorrection(text);
          memory.setCorrectionBaseline({ id: entry.id, polished: entry.text });
          setText(entry.text);
          dictation.setSelection(null);
          dictation.setLastLanguage(entry.language);
          setRaw(entry.raw);
          setStatus("Diktat aus lokalem Verlauf geladen");
        }}
        onPaste={(entryText) => void dictation.pasteHistoryText(entryText, true)}
        onRemove={history.removeEntry}
        onTogglePin={history.togglePin}
        onClearUnpinned={history.clearUnpinned}
        onClearAll={history.clearAll}
        onStatus={setStatus}
      />
      {toast && (
        <div className="toast" role="status">
          ✓ {toast.title}
          <small>{toast.subtitle}</small>
        </div>
      )}
    </main>
  );
}
