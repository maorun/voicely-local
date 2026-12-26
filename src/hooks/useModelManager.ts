import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { disposeWhenUnmounted } from "../events";
import type { TextModelIdleMinutes } from "../settings";
import { unloadTextModel, unloadWhisperModel } from "../models";
import type { DownloadProgress, TextModel } from "../models";
import { whisperActionPresentation, type WhisperAction } from "../whisperModels";

export type ModelToast = { title: string; subtitle: string };

type ModelManagerOptions = {
  wifiOnlyDownloads: boolean;
  textModelIdleMinutes: TextModelIdleMinutes;
  whisperIdleMinutes: TextModelIdleMinutes;
  setToast: (toast: ModelToast) => void;
  refreshSystemStatus: () => Promise<void>;
};

/** Holds the Whisper and text model lists, the downloads, the activation and the warm-up. */
export function useModelManager({
  wifiOnlyDownloads,
  textModelIdleMinutes,
  whisperIdleMinutes,
  setToast,
  refreshSystemStatus,
}: ModelManagerOptions) {
  const [textModels, setTextModels] = useState<TextModel[]>([]);
  const [modelAction, setModelAction] = useState<string | null>(null);
  const [modelMessage, setModelMessage] = useState("");
  const [downloadProgress, setDownloadProgress] = useState<Record<string, DownloadProgress>>({});
  const [whisperModels, setWhisperModels] = useState<TextModel[]>([]);
  const [whisperAction, setWhisperAction] = useState<WhisperAction>(null);
  const [whisperMessage, setWhisperMessage] = useState("");
  const [modelWarming, setModelWarming] = useState(false);
  const [textModelLoaded, setTextModelLoaded] = useState(false);
  const [whisperModelLoaded, setWhisperModelLoaded] = useState(false);
  const [discardingModelId, setDiscardingModelId] = useState<string | null>(null);
  const activationTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    invoke<TextModel[]>("list_text_models")
      .then(setTextModels)
      .catch((error) => setModelMessage(String(error)));
    invoke<TextModel[]>("list_whisper_models")
      .then(setWhisperModels)
      .catch((error) => setWhisperMessage(String(error)));
    invoke<boolean>("whisper_worker_loaded")
      .then(setWhisperModelLoaded)
      .catch(() => undefined);
    setModelWarming(true);
    void invoke<boolean>("warm_up_text_model")
      .then((warmed) => {
        if (warmed) setTextModelLoaded(true);
        if (warmed)
          setToast({
            title: "Lokales Schreibmodell ist bereit",
            subtitle: "Kürzen, Übersetzen und Co. starten jetzt sofort.",
          });
      })
      .catch(() => undefined)
      .finally(() => setModelWarming(false));
  }, []);
  useEffect(() => {
    void invoke("set_text_model_idle_minutes", { minutes: textModelIdleMinutes }).catch(
      () => undefined,
    );
  }, [textModelIdleMinutes]);
  useEffect(() => {
    void invoke("set_whisper_idle_minutes", { minutes: whisperIdleMinutes }).catch(() => undefined);
  }, [whisperIdleMinutes]);
  useEffect(() => {
    const loaded = disposeWhenUnmounted(
      listen("text-model-loaded", () => setTextModelLoaded(true)),
    );
    const unloaded = disposeWhenUnmounted(
      listen("text-model-unloaded", () => setTextModelLoaded(false)),
    );
    const whisperLoaded = disposeWhenUnmounted(
      listen("whisper-model-loaded", () => setWhisperModelLoaded(true)),
    );
    const whisperUnloaded = disposeWhenUnmounted(
      listen("whisper-model-unloaded", () => setWhisperModelLoaded(false)),
    );
    return () => {
      loaded();
      unloaded();
      whisperLoaded();
      whisperUnloaded();
    };
  }, []);
  async function unloadModel() {
    try {
      const state = await unloadTextModel((command) => invoke<string>(command));
      setTextModelLoaded(state.loaded);
      setModelMessage(state.message);
    } catch (error) {
      setModelMessage(String(error));
    }
  }
  async function unloadWhisper() {
    try {
      const state = await unloadWhisperModel((command) => invoke<boolean>(command));
      setWhisperModelLoaded(state.loaded);
      setWhisperMessage(state.message);
    } catch (error) {
      setWhisperMessage(String(error));
    }
  }
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<DownloadProgress>("model-download-progress", (event) =>
        setDownloadProgress((current) => ({ ...current, [event.payload.modelId]: event.payload })),
      ),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<{ modelId: string; phase: string; message: string }>(
        "model-activation-status",
        (event) => {
          setModelMessage(event.payload.message);
          if (event.payload.phase === "activated" || event.payload.phase === "error") {
            if (activationTimeoutRef.current) {
              window.clearTimeout(activationTimeoutRef.current);
              activationTimeoutRef.current = null;
            }
          }
        },
      ),
    );
  }, []);

  async function manageModel(model: TextModel) {
    setModelAction(model.id);
    setModelMessage(model.installed ? `Prüfsumme von ${model.name} wird überprüft …` : "");
    if (activationTimeoutRef.current) window.clearTimeout(activationTimeoutRef.current);
    activationTimeoutRef.current = window.setTimeout(
      () =>
        setModelMessage(
          `${model.name} braucht ungewöhnlich lange. Der Vorgang läuft im Hintergrund weiter — du kannst warten oder es später erneut versuchen.`,
        ),
      20_000,
    );
    try {
      const command = model.installed ? "select_text_model" : "download_text_model";
      const models = await invoke<TextModel[]>(command, {
        modelId: model.id,
        wifiOnly: wifiOnlyDownloads,
      });
      setTextModels(models);
      const message = model.installed
        ? `${model.name} ist jetzt aktiv.`
        : `${model.name} wurde lokal installiert und aktiviert.`;
      setModelMessage(message);
      setToast({
        title: message,
        subtitle: "Wird jetzt im Hintergrund für schnellere Antworten vorbereitet …",
      });
      setModelWarming(true);
      void invoke<boolean>("warm_up_text_model")
        .then((warmed) => setTextModelLoaded(warmed))
        .catch(() => undefined)
        .finally(() => setModelWarming(false));
    } catch (error) {
      setModelMessage(String(error));
    } finally {
      setModelAction(null);
      if (activationTimeoutRef.current) {
        window.clearTimeout(activationTimeoutRef.current);
        activationTimeoutRef.current = null;
      }
    }
  }
  async function cancelModelDownload(modelId: string) {
    await invoke("cancel_text_model_download", { modelId });
    setModelMessage("Download wird abgebrochen — der bisherige Fortschritt bleibt erhalten.");
  }
  async function deleteModel(model: TextModel) {
    if (!confirm(`${model.name} inklusive lokaler Modelldatei löschen?`)) return;
    try {
      const models = await invoke<TextModel[]>("delete_text_model", { modelId: model.id });
      setTextModels(models);
      setModelMessage(`${model.name} wurde lokal gelöscht.`);
    } catch (error) {
      setModelMessage(String(error));
    }
  }
  async function manageWhisperModel(model: TextModel) {
    const action: Exclude<WhisperAction, null> = {
      modelId: model.id,
      kind: model.installed ? "activate" : "download",
    };
    setWhisperAction(action);
    setDownloadProgress((current) => {
      const next = { ...current };
      delete next[model.id];
      return next;
    });
    setWhisperMessage(
      whisperActionPresentation(model.id, model.name, model.installed, model.active, action)
        .statusMessage ?? "",
    );
    try {
      const command = model.installed ? "select_whisper_model" : "download_whisper_model";
      const models = await invoke<TextModel[]>(command, {
        modelId: model.id,
        wifiOnly: wifiOnlyDownloads,
      });
      setWhisperModels(models);
      const message = `${model.name} ist jetzt aktiv. Neue Diktate verwenden das Modell sofort.`;
      setWhisperMessage(message);
      setToast({
        title: `${model.name} ist jetzt aktiv`,
        subtitle: "Neue Diktate nutzen ab sofort dieses lokale Modell.",
      });
      void refreshSystemStatus();
    } catch (error) {
      setWhisperMessage(`Aktion fehlgeschlagen: ${String(error)}`);
    } finally {
      setWhisperAction(null);
    }
  }
  async function discardPartialDownload(model: TextModel, kind: "text" | "whisper") {
    if (discardingModelId !== null) return;
    if (!confirm(`Unfertigen Download von ${model.name} verwerfen?`)) return;
    setDiscardingModelId(model.id);
    try {
      const command =
        kind === "text" ? "discard_text_model_partial" : "discard_whisper_model_partial";
      const models = await invoke<TextModel[]>(command, { modelId: model.id });
      if (kind === "text") {
        setTextModels(models);
        setModelMessage(`Der unfertige Download von ${model.name} wurde verworfen.`);
      } else {
        setWhisperModels(models);
        setWhisperMessage(`Der unfertige Download von ${model.name} wurde verworfen.`);
      }
    } catch (error) {
      (kind === "text" ? setModelMessage : setWhisperMessage)(String(error));
    } finally {
      setDiscardingModelId(null);
    }
  }
  async function cancelWhisperModelDownload(modelId: string) {
    await invoke("cancel_text_model_download", { modelId });
    setWhisperMessage("Download wird abgebrochen — der bisherige Fortschritt bleibt erhalten.");
  }
  async function deleteWhisperModel(model: TextModel) {
    if (!confirm(`${model.name} lokal löschen?`)) return;
    try {
      setWhisperModels(await invoke<TextModel[]>("delete_whisper_model", { modelId: model.id }));
      setWhisperMessage(`${model.name} wurde lokal gelöscht.`);
    } catch (error) {
      setWhisperMessage(String(error));
    }
  }

  return {
    textModels,
    modelAction,
    modelMessage,
    downloadProgress,
    whisperModels,
    whisperAction,
    whisperMessage,
    modelWarming,
    textModelLoaded,
    whisperModelLoaded,
    unloadModel,
    unloadWhisper,
    manageModel,
    cancelModelDownload,
    deleteModel,
    manageWhisperModel,
    cancelWhisperModelDownload,
    deleteWhisperModel,
    discardPartialDownload,
    discardingModelId,
  };
}

export type ModelManagerState = ReturnType<typeof useModelManager>;
