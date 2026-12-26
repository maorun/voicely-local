import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  normalizeAppName,
  PROFILE_AUTO_PASTE,
  PROFILE_LANGUAGES,
  PROFILE_REWRITE_ACTIONS,
  profileToDraft,
  removeProfile,
  saveProfile,
  type AppProfile,
  type AutoPasteMode,
  type ProfileRewriteAction,
  type ProfileSettings,
} from "./appProfiles";
import type { ProcessingLevel, Tone } from "./text";

const TONE_LABELS: Record<Tone, string> = {
  neutral: "Neutral",
  professional: "Professionell",
  casual: "Locker",
};
const LEVEL_LABELS: Record<ProcessingLevel, string> = {
  light: "Behutsam",
  standard: "Standard",
  strong: "Konsequent",
};
const LANGUAGE_LABELS: Record<string, string> = {
  auto: "Automatisch erkennen",
  de: "Deutsch",
  en: "Englisch",
  es: "Spanisch",
  fr: "Französisch",
};

const AUTO_PASTE_LABELS: Record<AutoPasteMode, string> = {
  default: "Globale Einstellung",
  on: "Immer einfügen",
  off: "Nie einfügen",
};

const REWRITE_ACTION_LABELS: Record<ProfileRewriteAction, string> = {
  none: "Keine",
  shorten: "Kürzen",
  professional: "Professioneller",
  email: "Als E-Mail",
  bullets: "Stichpunkte",
};

type Props = {
  profiles: AppProfile[];
  defaults: ProfileSettings;
  onChange: (profiles: AppProfile[]) => void;
};

/** Local list of per-app profiles. The app name must equal the macOS process name, for example "Mail" or "Slack". */
export default function AppProfilesSettings({ profiles, defaults, onChange }: Props) {
  function emptyDraft(): AppProfile {
    return {
      app: "",
      tone: "professional",
      processing: defaults.processing,
      language: defaults.language,
      autoPaste: "default",
      defaultRewriteAction: "none",
    };
  }
  const [draft, setDraft] = useState<AppProfile>(emptyDraft);
  const [editingApp, setEditingApp] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [runningApps, setRunningApps] = useState<string[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const mountedRef = useRef(true);
  const loadRunningApps = useCallback(async () => {
    setLoadingApps(true);
    try {
      const apps = await invoke<string[]>("list_running_applications");
      if (mountedRef.current) {
        setRunningApps(Array.isArray(apps) ? apps : []);
      }
    } catch {
      if (mountedRef.current) {
        setRunningApps([]);
      }
    } finally {
      if (mountedRef.current) {
        setLoadingApps(false);
      }
    }
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    void loadRunningApps();
    return () => {
      mountedRef.current = false;
    };
  }, [loadRunningApps]);
  function startEdit(profile: AppProfile) {
    setEditingApp(profile.app);
    setDraft(profileToDraft(profile));
    setMessage("");
  }
  function cancelEdit() {
    setEditingApp(null);
    setDraft(emptyDraft());
    setMessage("");
  }
  function save() {
    const result = saveProfile(profiles, draft, editingApp);
    if (result.error) {
      setMessage(result.error);
      return;
    }
    onChange(result.profiles);
    setMessage("");
    setEditingApp(null);
    setDraft(emptyDraft());
  }
  return (
    <details className="app-profiles">
      <summary>
        Profile pro Anwendung <span>⌄</span>
      </summary>
      <p>
        Ton, Bearbeitungsstärke, Sprache, automatisches Einfügen und automatische Schreibaktion
        gelten nur, wenn die genannte App beim Start des Diktats im Vordergrund ist. Alle anderen
        Apps nutzen die Standardeinstellungen. Die Profile bleiben auf diesem Gerät.
      </p>
      {profiles.length > 0 && (
        <ul className="app-profile-list">
          {profiles.map((profile) => (
            <li key={normalizeAppName(profile.app)}>
              <strong>{profile.app}</strong>
              <span>
                {TONE_LABELS[profile.tone]} · {LEVEL_LABELS[profile.processing]} ·{" "}
                {LANGUAGE_LABELS[profile.language] ?? profile.language}
                {profile.autoPaste && profile.autoPaste !== "default"
                  ? ` · ${AUTO_PASTE_LABELS[profile.autoPaste]}`
                  : ""}
                {profile.defaultRewriteAction && profile.defaultRewriteAction !== "none"
                  ? ` · ${REWRITE_ACTION_LABELS[profile.defaultRewriteAction]}`
                  : ""}
              </span>
              <button
                type="button"
                onClick={() => startEdit(profile)}
                aria-label={`Profil ${profile.app} bearbeiten`}
              >
                Bearbeiten
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange(removeProfile(profiles, profile.app));
                  if (
                    editingApp &&
                    normalizeAppName(editingApp) === normalizeAppName(profile.app)
                  ) {
                    cancelEdit();
                  }
                }}
                aria-label={`Profil ${profile.app} löschen`}
              >
                Löschen
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="app-profile-form">
        <label>
          App-Name
          <input
            list="running-app-names"
            value={draft.app}
            maxLength={100}
            onChange={(event) => setDraft({ ...draft, app: event.target.value })}
            placeholder="Mail"
            onKeyDown={(event) => {
              if (event.key === "Enter") save();
            }}
          />
          <datalist id="running-app-names">
            {runningApps.map((app) => (
              <option key={app} value={app} />
            ))}
          </datalist>
        </label>
        {runningApps.length > 0 && (
          <label>
            Laufende App wählen
            <select
              value={runningApps.includes(draft.app) ? draft.app : ""}
              onChange={(event) => {
                if (event.target.value) {
                  setDraft({ ...draft, app: event.target.value });
                }
              }}
            >
              <option value="">— Laufende App wählen —</option>
              {runningApps.map((app) => (
                <option key={app} value={app}>
                  {app}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" onClick={() => void loadRunningApps()} disabled={loadingApps}>
          {loadingApps ? "Laufende Apps …" : "Laufende Apps aktualisieren"}
        </button>
        <label>
          Ton
          <select
            value={draft.tone}
            onChange={(event) => setDraft({ ...draft, tone: event.target.value as Tone })}
          >
            {(Object.keys(TONE_LABELS) as Tone[]).map((tone) => (
              <option key={tone} value={tone}>
                {TONE_LABELS[tone]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bearbeitungsstärke
          <select
            value={draft.processing}
            onChange={(event) =>
              setDraft({ ...draft, processing: event.target.value as ProcessingLevel })
            }
          >
            {(Object.keys(LEVEL_LABELS) as ProcessingLevel[]).map((level) => (
              <option key={level} value={level}>
                {LEVEL_LABELS[level]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sprache
          <select
            value={draft.language}
            onChange={(event) => setDraft({ ...draft, language: event.target.value })}
          >
            {PROFILE_LANGUAGES.map((language) => (
              <option key={language} value={language}>
                {LANGUAGE_LABELS[language]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Automatisches Einfügen
          <select
            value={draft.autoPaste ?? "default"}
            onChange={(event) =>
              setDraft({ ...draft, autoPaste: event.target.value as AutoPasteMode })
            }
          >
            {PROFILE_AUTO_PASTE.map((mode) => (
              <option key={mode} value={mode}>
                {AUTO_PASTE_LABELS[mode]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Automatische Schreibaktion
          <select
            value={draft.defaultRewriteAction ?? "none"}
            onChange={(event) =>
              setDraft({
                ...draft,
                defaultRewriteAction: event.target.value as ProfileRewriteAction,
              })
            }
          >
            {PROFILE_REWRITE_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {REWRITE_ACTION_LABELS[action]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={save}>
          Profil speichern
        </button>
        {editingApp !== null && (
          <button type="button" onClick={cancelEdit}>
            Abbrechen
          </button>
        )}
      </div>
      {message && (
        <p className="model-message" role="status" aria-live="polite">
          {message}
        </p>
      )}
    </details>
  );
}
