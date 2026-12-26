import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import {
  DICTATION_PHASE_EVENT,
  DICTATION_SILENCE_COUNTDOWN_EVENT,
  formatElapsed,
  isDictationPhase,
  overlayView,
  recordingLimitWarningActive,
  silenceCountdownLabel,
  type DictationPhase,
  type DictationPhaseEvent,
  type DictationSilenceCountdownEvent,
} from "./dictationPhase";
import {
  APPEARANCE_EVENT,
  applyAppearance,
  isAppearanceMode,
  type AppearanceEvent,
} from "./appearance";
import { isCancelKey } from "./cancelDictation";
import { disposeWhenUnmounted } from "./events";
import { loadSettings, type RecordingMode } from "./settings";

type LevelEvent = { level: number };
const thresholds = [0.05, 0.12, 0.2, 0.3, 0.42, 0.55, 0.7, 0.84];

export default function DictationOverlay() {
  const [level, setLevel] = useState(0);
  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [limitWarning, setLimitWarning] = useState(false);
  const [silenceCountdown, setSilenceCountdown] = useState<number | null>(null);
  const [profileLabel, setProfileLabel] = useState<string | undefined>(undefined);
  const [recordingMode, setRecordingMode] = useState<RecordingMode | undefined>(undefined);
  const startedAtRef = useRef(Date.now());
  const phaseRef = useRef<DictationPhase>("idle");
  const userDraggedRef = useRef(false);
  // Set from the `listening` phase event; the overlay is a separate window and never reads settings itself.
  const maxRecordingSecondsRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    document.body.classList.add("overlay-body");
    const unlisten = disposeWhenUnmounted(
      listen<LevelEvent>("dictation-level", (event) => {
        if (phaseRef.current === "listening")
          setLevel(Math.max(0, Math.min(1, event.payload.level)));
      }),
    );
    return () => {
      document.body.classList.remove("overlay-body");
      unlisten();
    };
  }, []);
  useEffect(() => {
    try {
      applyAppearance(loadSettings().appearance);
    } catch {
      applyAppearance("system");
    }
    return disposeWhenUnmounted(
      listen<AppearanceEvent>(APPEARANCE_EVENT, (event) => {
        const next = event.payload?.appearance;
        if (isAppearanceMode(next)) applyAppearance(next);
      }),
    );
  }, []);
  useEffect(() => {
    // The overlay window outlives a single dictation, so every phase change must reset
    // the presentation; an unknown payload keeps the current phase instead of blanking it.
    return disposeWhenUnmounted(
      listen<DictationPhaseEvent>(DICTATION_PHASE_EVENT, (event) => {
        const next = event.payload?.phase;
        if (!isDictationPhase(next)) return;
        if (next !== "listening") {
          setLevel(0);
          setSilenceCountdown(null);
        }
        if (next === "listening") {
          if (phaseRef.current !== "listening") {
            startedAtRef.current = Date.now();
            userDraggedRef.current = false;
            setElapsedMs(0);
            setLimitWarning(false);
            setSilenceCountdown(null);
          }
          maxRecordingSecondsRef.current = event.payload?.maxRecordingSeconds;
          setProfileLabel(event.payload?.profileLabel);
          setRecordingMode(event.payload?.recordingMode);
        } else {
          if (next === "idle") userDraggedRef.current = false;
          setProfileLabel(undefined);
          setRecordingMode(undefined);
        }
        phaseRef.current = next;
        setPhase(next);
      }),
    );
  }, []);
  useEffect(() => {
    return disposeWhenUnmounted(
      listen<DictationSilenceCountdownEvent>(DICTATION_SILENCE_COUNTDOWN_EVENT, (event) => {
        if (phaseRef.current !== "listening") {
          setSilenceCountdown(null);
          return;
        }
        const next = event.payload?.remainingSeconds;
        setSilenceCountdown(typeof next === "number" ? next : null);
      }),
    );
  }, []);

  // Escape in the overlay window uses the same cancel action as the button and the main window.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isCancelKey(event)) void emit("dictation-cancel");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  // Save logical coordinates after a user drag so "rememberPosition" can restore the overlay next time.
  useEffect(() => {
    let timer: number | undefined;
    const currentWindow = getCurrentWindow();
    const unlisten = disposeWhenUnmounted(
      currentWindow.onMoved((event) => {
        if (!userDraggedRef.current || phaseRef.current === "idle") return;
        const { x, y } = event.payload;
        if (timer !== undefined) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          timer = undefined;
          void currentWindow
            .scaleFactor()
            .then((scale) => {
              if (!Number.isFinite(scale) || scale <= 0) return;
              void emit("dictation-overlay-moved", {
                x: Math.round(x / scale),
                y: Math.round(y / scale),
              });
            })
            .catch(() => undefined);
        }, 150);
      }),
    );
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      unlisten();
    };
  }, []);
  useEffect(() => {
    // Tick only while listening; the timer restarts with every new listening phase.
    if (phase !== "listening") return;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAtRef.current;
      setElapsedMs(elapsed);
      setLimitWarning(recordingLimitWarningActive(elapsed, maxRecordingSecondsRef.current));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  const view = overlayView(phase, profileLabel, recordingMode);
  const silenceLabel = phase === "listening" ? silenceCountdownLabel(silenceCountdown) : null;
  return (
    <div className="dictation-overlay" aria-live="polite" data-phase={phase}>
      <button
        className="drag-handle"
        data-tauri-drag-region
        onMouseDownCapture={() => {
          userDraggedRef.current = true;
        }}
        aria-label="Diktat-Leiste verschieben"
        title="Leiste verschieben"
      >
        ⠿
      </button>
      {view.showLevelMeter && (
        <div
          className="level-meter"
          aria-label={`Mikrofonpegel ${Math.round(level * 100)} Prozent`}
        >
          {thresholds.map((threshold, index) => (
            <span
              key={threshold}
              className={level >= threshold ? "level-bar active" : "level-bar"}
              style={{ height: `${28 + (index % 4) * 12}%` }}
            />
          ))}
        </div>
      )}
      {view.showSpinner && (
        <span
          className="overlay-spinner"
          role="progressbar"
          aria-label="Aufnahme wird lokal verarbeitet"
        />
      )}
      <div>
        <p>{view.label}</p>
        <strong>{view.headline}</strong>
      </div>
      {view.profileBadge && (
        <span className="overlay-profile-badge" title={`Aktives App-Profil: ${view.profileBadge}`}>
          {view.profileBadge}
        </span>
      )}
      {phase === "listening" && (
        <span
          className="overlay-elapsed"
          role="timer"
          aria-label={`Aufnahmedauer ${formatElapsed(elapsedMs)}`}
        >
          {formatElapsed(elapsedMs)}
        </span>
      )}
      {phase === "listening" && limitWarning && (
        <p className="overlay-limit-warning" role="alert">
          Aufnahme endet in 30 Sekunden
        </p>
      )}
      {silenceLabel && (
        <p className="overlay-silence-countdown" role="status">
          {silenceLabel}
        </p>
      )}
      <div className="overlay-actions">
        <span className="overlay-stop">
          {view.hint.split("\n").map((line, index) => (
            <span key={line}>
              {index > 0 && <br />}
              {line}
            </span>
          ))}
        </span>
        {view.showStop && (
          <button className="stop-dictation" onClick={() => void emit("dictation-stop")}>
            Fertig
          </button>
        )}
        {view.showCancel && (
          <button className="cancel-dictation" onClick={() => void emit("dictation-cancel")}>
            Abbrechen · Esc
          </button>
        )}
      </div>
    </div>
  );
}
