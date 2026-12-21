const BARS = 12;
const THRESHOLDS = Array.from({ length: BARS }, (_, index) => (index + 1) / BARS);

/** Level bars for the microphone test. `level` runs from 0 to 1. */
export default function MicLevelMeter({ level }: { level: number }) {
  return (
    <div
      className="level-meter mic-test-meter"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(level * 100)}
      aria-label={`Mikrofonpegel ${Math.round(level * 100)} Prozent`}
    >
      {THRESHOLDS.map((threshold, index) => (
        <span
          key={threshold}
          className={level >= threshold - 1 / BARS / 2 ? "level-bar active" : "level-bar"}
          style={{ height: `${28 + (index % 4) * 12}%` }}
        />
      ))}
    </div>
  );
}
