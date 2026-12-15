import type { DictationEntry } from "../history";

const wordCount = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;

/** Shows the header, the headline and the local dictation statistics. */
export default function HeroView({
  appVersion,
  history,
}: {
  appVersion: string;
  history: DictationEntry[];
}) {
  const totalWords = history.reduce((sum, entry) => sum + wordCount(entry.text), 0);
  const today = new Date().toDateString();
  const todayWords = history
    .filter((entry) => new Date(entry.createdAt).toDateString() === today)
    .reduce((sum, entry) => sum + wordCount(entry.text), 0);
  const timedEntries = history.filter(
    (entry) => entry.durationSeconds && entry.durationSeconds > 0,
  );
  const wordsPerMinute = timedEntries.length
    ? Math.round(
        (timedEntries.reduce((sum, entry) => sum + wordCount(entry.text), 0) /
          timedEntries.reduce((sum, entry) => sum + (entry.durationSeconds ?? 0), 0)) *
          60,
      )
    : null;
  return (
    <>
      <header>
        <div className="brand">
          <span className="mark">⌁</span>
          <span>voicely</span>
          <small>LOCAL{appVersion ? ` · v${appVersion}` : ""}</small>
        </div>
        <div className="privacy">● Lokal verarbeitet · keine Cloud</div>
      </header>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">VOICE WRITING ASSISTANT</p>
          <h1>
            Sprich klar.
            <br />
            <em>Schreib besser.</em>
          </h1>
          <p className="intro">
            Deine Stimme wird direkt auf deinem Gerät in präzisen, formatierten Text verwandelt —
            bereit für jede Anwendung.
          </p>
        </div>
        <div className="stats" aria-label="Lokale Diktatstatistiken">
          <div>
            <span>VERARBEITETE WÖRTER</span>
            <strong>{totalWords.toLocaleString("de-DE")}</strong>
            <small>gesamt, lokal</small>
          </div>
          <div>
            <span>HEUTE</span>
            <strong>{todayWords.toLocaleString("de-DE")}</strong>
            <small>Wörter diktiert</small>
          </div>
          <div>
            <span>DIKTATGESCHWINDIGKEIT</span>
            <strong>{wordsPerMinute ?? "—"}</strong>
            <small>{wordsPerMinute ? "Wörter pro Minute" : "nach erstem Diktat"}</small>
          </div>
        </div>
      </section>
    </>
  );
}
