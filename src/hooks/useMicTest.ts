import { useEffect, useState } from "react";
import { watchMicTest, type AudioProcessing } from "../audio";

/** Shows the live microphone level while `active` is true. Leaving or unmounting stops the stream. */
export function useMicTest(active: boolean, deviceId: string, processing: AudioProcessing) {
  const [level, setLevel] = useState(0);
  const [quiet, setQuiet] = useState(false);
  const [error, setError] = useState(false);
  const { noiseSuppression, echoCancellation, autoGainControl } = processing;
  useEffect(() => {
    if (!active) return;
    setError(false);
    return watchMicTest(
      { onLevel: setLevel, onQuiet: setQuiet, onError: () => setError(true) },
      deviceId,
      { noiseSuppression, echoCancellation, autoGainControl },
    );
  }, [active, deviceId, noiseSuppression, echoCancellation, autoGainControl]);
  return { level, quiet, error };
}
