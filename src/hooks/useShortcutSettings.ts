import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import type { Settings } from "../settings";
import { acceleratorFromKeyboardEvent, type ShortcutState } from "../shortcuts";
import type { useShortcutRegistrations } from "./useShortcutRegistrations";

/** Owns the dictation shortcut editor: key capture, save, toggle and the push-to-talk routing. */
export function useShortcutSettings({
  settings,
  update,
  setStatus,
  registrations,
  shortcutActionRef,
  startRecording,
  stop,
  toggleRecording,
}: {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  setStatus: (message: string) => void;
  registrations: ReturnType<typeof useShortcutRegistrations>;
  shortcutActionRef: MutableRefObject<(state: ShortcutState) => void>;
  startRecording: () => Promise<void>;
  stop: () => Promise<void>;
  toggleRecording: () => Promise<void>;
}) {
  const { shortcut, setShortcut, shortcutRegistration } = registrations;
  const [capturingShortcut, setCapturingShortcut] = useState(false);
  const [shortcutMessage, setShortcutMessage] = useState("");
  const [shortcutDraft, setShortcutDraft] = useState(settings.shortcut);
  const pushHeldRef = useRef(false);
  // An import changes the saved shortcut, so the draft follows it.
  useEffect(() => setShortcutDraft(settings.shortcut), [settings.shortcut]);
  shortcutActionRef.current = (state) => {
    if (settings.recordingMode === "pushToTalk") {
      if (state === "Pressed") {
        pushHeldRef.current = true;
        void startRecording().then(() => {
          if (!pushHeldRef.current) void stop();
        });
      } else {
        pushHeldRef.current = false;
        void stop();
      }
    } else if (state === "Pressed") {
      void toggleRecording();
    }
  };
  async function toggleShortcut() {
    if (shortcut) {
      await shortcutRegistration.clear();
      setShortcut(false);
      setStatus("Globaler Shortcut deaktiviert");
      return;
    }
    try {
      await shortcutRegistration.set(settings.shortcut, (event) =>
        shortcutActionRef.current(event.state),
      );
      setShortcut(true);
      setStatus(`Shortcut aktiv: ${settings.shortcut}`);
    } catch {
      setStatus("Der Shortcut ist bereits belegt oder nicht verfügbar.");
    }
  }
  function captureShortcut(event: KeyboardEvent<HTMLInputElement>) {
    event.preventDefault();
    if (event.key === "Escape") {
      setCapturingShortcut(false);
      setShortcutDraft(settings.shortcut);
      return;
    }
    const accelerator = acceleratorFromKeyboardEvent(event);
    if (!accelerator) return;
    setShortcutDraft(accelerator);
    setCapturingShortcut(false);
    setShortcutMessage(
      `Ausgewählt: ${accelerator}. Mit „Shortcut speichern und aktivieren“ wird die Verfügbarkeit geprüft.`,
    );
    setStatus(`Shortcut ausgewählt: ${accelerator}.`);
  }
  async function saveShortcut(): Promise<boolean> {
    const next = shortcutDraft.trim();
    if (!next) {
      setShortcutMessage("Bitte zuerst eine Tastenkombination drücken.");
      return false;
    }
    setShortcutMessage(`Prüfe und aktiviere ${next} …`);
    try {
      await shortcutRegistration.set(next, (event) => shortcutActionRef.current(event.state));
      update("shortcut", next);
      setShortcut(true);
      setShortcutMessage(`✓ ${next} ist verfügbar und wurde aktiviert.`);
      setStatus(`Shortcut gespeichert und aktiv: ${next}`);
      return true;
    } catch (error) {
      setShortcut(shortcutRegistration.active !== null);
      setShortcutMessage(
        `✕ ${next} konnte nicht registriert werden. Die Kombination ist ungültig oder bereits von macOS bzw. einer anderen App belegt.`,
      );
      setStatus(`Shortcut konnte nicht aktiviert werden: ${String(error)}`);
      return false;
    }
  }
  return {
    shortcut,
    capturingShortcut,
    setCapturingShortcut,
    shortcutMessage,
    shortcutDraft,
    setShortcutDraft,
    toggleShortcut,
    captureShortcut,
    saveShortcut,
  };
}
