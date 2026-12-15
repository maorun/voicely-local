import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { Settings } from "../settings";

async function listAudioInputs() {
  return (await navigator.mediaDevices.enumerateDevices()).filter(
    (device) => device.kind === "audioinput",
  );
}

/** Holds the microphone permission and the input device list, and resets a vanished device. */
export function useMicrophone({
  microphoneId,
  setSettings,
  setStatus,
}: {
  microphoneId: string;
  setSettings: Dispatch<SetStateAction<Settings>>;
  setStatus: (message: string) => void;
}) {
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [microphonePermission, setMicrophonePermission] = useState<PermissionState | "unsupported">(
    "prompt",
  );
  useEffect(() => {
    if (!navigator.permissions) {
      setMicrophonePermission("unsupported");
      return;
    }
    void navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((permission) => {
        setMicrophonePermission(permission.state);
        permission.onchange = () => setMicrophonePermission(permission.state);
      })
      .catch(() => setMicrophonePermission("unsupported"));
  }, []);
  useEffect(() => {
    const refresh = async () => {
      const devices = await listAudioInputs();
      setMicrophones(devices);
      if (microphoneId !== "default" && !devices.some((device) => device.deviceId === microphoneId))
        setSettings((current) => ({ ...current, microphoneId: "default" }));
    };
    void refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices.removeEventListener("devicechange", refresh);
  }, [microphoneId]);
  async function requestMicrophonePermission() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicrophonePermission("granted");
      setMicrophones(await listAudioInputs());
      setStatus("Mikrofonzugriff erteilt");
    } catch {
      setMicrophonePermission("denied");
      setStatus("Mikrofonzugriff wurde nicht erteilt. Prüfe die macOS-Systemeinstellungen.");
    }
  }
  const refreshMicrophones = () => void listAudioInputs().then(setMicrophones);
  return {
    microphones,
    microphonePermission,
    requestMicrophonePermission,
    refreshMicrophones,
  };
}
