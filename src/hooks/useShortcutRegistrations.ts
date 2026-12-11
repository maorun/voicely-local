import { listen } from "@tauri-apps/api/event";
import { isRegistered, register, unregister } from "@tauri-apps/plugin-global-shortcut";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { disposeWhenUnmounted } from "../events";
import {
  routeShortcutEvent,
  ShortcutRegistration,
  type GlobalShortcutApi,
  type ShortcutState,
} from "../shortcuts";

type NativeShortcutEvent = { shortcut: string; state: ShortcutState };
type ShortcutAction = (state: ShortcutState) => void;

const shortcutApi: GlobalShortcutApi = {
  isRegistered,
  register: (accelerator) => register(accelerator, () => undefined),
  unregister,
};

/**
 * Owns the dictation and the command shortcut registrations. Each shortcut has its own
 * `ShortcutRegistration`, so changing one never unregisters the other. The `global-shortcut`
 * event is routed to the action refs, which the caller updates on every render.
 */
export function useShortcutRegistrations({
  ready,
  shortcut: savedShortcut,
  commandShortcut: savedCommandShortcut,
  shortcutActionRef,
  commandShortcutActionRef,
  setStatus,
}: {
  ready: boolean;
  shortcut: string;
  commandShortcut: string;
  shortcutActionRef: MutableRefObject<ShortcutAction>;
  commandShortcutActionRef: MutableRefObject<ShortcutAction>;
  setStatus: (message: string) => void;
}) {
  const [shortcut, setShortcut] = useState(false);
  const [commandShortcut, setCommandShortcut] = useState(false);
  const shortcutRegistrationRef = useRef<ShortcutRegistration | null>(null);
  const commandShortcutRegistrationRef = useRef<ShortcutRegistration | null>(null);
  if (!shortcutRegistrationRef.current)
    shortcutRegistrationRef.current = new ShortcutRegistration(shortcutApi);
  if (!commandShortcutRegistrationRef.current)
    commandShortcutRegistrationRef.current = new ShortcutRegistration(shortcutApi);
  const shortcutRegistration = shortcutRegistrationRef.current;
  const commandShortcutRegistration = commandShortcutRegistrationRef.current;

  // The registrations and the action refs are stable refs, so one listener for the whole lifetime is enough.
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<NativeShortcutEvent>("global-shortcut", (event) => {
        const target = routeShortcutEvent(
          event.payload.shortcut,
          shortcutRegistration.active,
          commandShortcutRegistration.active,
        );
        if (target === "dictation") shortcutActionRef.current(event.payload.state);
        else if (target === "command") commandShortcutActionRef.current(event.payload.state);
      }),
    );
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const shortcutToRegister = savedShortcut;
    void shortcutRegistration
      .set(shortcutToRegister, (event) => shortcutActionRef.current(event.state))
      .then(() => {
        if (cancelled) return;
        setShortcut(true);
        setStatus(`Shortcut aktiv: ${shortcutToRegister}`);
      })
      .catch((error) => {
        if (!cancelled) {
          setShortcut(false);
          setStatus(`Gespeicherter Shortcut konnte nicht aktiviert werden: ${String(error)}`);
        }
      });
    return () => {
      cancelled = true;
      void shortcutRegistration.clear();
    };
  }, [ready]);

  useEffect(() => {
    if (!ready || !savedCommandShortcut) return;
    let cancelled = false;
    const shortcutToRegister = savedCommandShortcut;
    void commandShortcutRegistration
      .set(shortcutToRegister, (event) => commandShortcutActionRef.current(event.state))
      .then(() => {
        if (!cancelled) setCommandShortcut(true);
      })
      .catch(() => {
        if (!cancelled) setCommandShortcut(false);
      });
    return () => {
      cancelled = true;
      void commandShortcutRegistration.clear();
    };
  }, [ready]);

  return {
    shortcut,
    setShortcut,
    commandShortcut,
    setCommandShortcut,
    shortcutRegistration,
    commandShortcutRegistration,
  };
}
