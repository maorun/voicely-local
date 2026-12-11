import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClipboardPaster, type ClipboardApi } from "./clipboard";

function createClipboard(initial: string | null) {
  const state = { content: initial };
  const api: ClipboardApi = {
    readText: vi.fn(async () => {
      if (state.content === null) throw new Error("kein Text");
      return state.content;
    }),
    writeText: vi.fn(async (text: string) => {
      state.content = text;
    }),
    clear: vi.fn(async () => {
      state.content = "";
    }),
  };
  return { state, api };
}

describe("createClipboardPaster", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stellt die vorherige Zwischenablage nach erfolgreichem Einfügen wieder her", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);
    const action = vi.fn(async () => {
      expect(state.content).toBe("Diktat");
      return "iTerm";
    });

    await expect(paste("Diktat", action)).resolves.toBe("iTerm");
    await vi.advanceTimersByTimeAsync(999);
    expect(state.content).toBe("Diktat");
    await vi.advanceTimersByTimeAsync(1);
    expect(state.content).toBe("bekannter Wert");
  });

  it("behält das Diktat in der Zwischenablage, wenn das Einfügen fehlschlägt", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);

    await expect(
      paste("Diktat", async () => {
        throw new Error("Bedienungshilfen fehlen");
      }),
    ).rejects.toThrow("Bedienungshilfen fehlen");
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.content).toBe("Diktat");
  });

  it("meldet einen fehlgeschlagenen Schreibzugriff, ohne einzufügen", async () => {
    const { api } = createClipboard("bekannter Wert");
    vi.mocked(api.writeText).mockRejectedValueOnce(new Error("Schreiben fehlgeschlagen"));
    const action = vi.fn(async () => undefined);

    await expect(createClipboardPaster(api, 1000)("Diktat", action)).rejects.toThrow(
      "Schreiben fehlgeschlagen",
    );
    expect(action).not.toHaveBeenCalled();
  });

  it("überschreibt keinen Text, den der Nutzer inzwischen kopiert hat", async () => {
    const { state, api } = createClipboard("bekannter Wert");

    await createClipboardPaster(api, 1000)("Diktat", async () => undefined);
    state.content = "neu kopiert";
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.content).toBe("neu kopiert");
  });

  it("leert die Zwischenablage, wenn sie vorher leer war", async () => {
    const { state, api } = createClipboard("");

    await createClipboardPaster(api, 1000)("Diktat", async () => undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.clear).toHaveBeenCalledTimes(1);
    expect(state.content).toBe("");
  });

  it("lässt nicht lesbare Inhalte unverändert und stellt nichts wieder her", async () => {
    const { state, api } = createClipboard(null);

    await createClipboardPaster(api, 1000)("Diktat", async () => undefined);
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.clear).not.toHaveBeenCalled();
    expect(state.content).toBe("Diktat");
  });

  it("stellt bei überlappenden Einfügevorgängen die ursprüngliche Zwischenablage wieder her", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);

    await paste("Diktat A", async () => undefined);
    await vi.advanceTimersByTimeAsync(500);
    await paste("Diktat B", async () => undefined);
    await vi.advanceTimersByTimeAsync(999);
    expect(state.content).toBe("Diktat B");
    await vi.advanceTimersByTimeAsync(1);
    expect(state.content).toBe("bekannter Wert");
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.content).toBe("bekannter Wert");
  });

  it("führt gleichzeitig gestartete Einfügevorgänge nacheinander aus", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);
    const order: string[] = [];

    await Promise.all([
      paste("Diktat A", async () => {
        order.push(`A:${state.content}`);
      }),
      paste("Diktat B", async () => {
        order.push(`B:${state.content}`);
      }),
    ]);
    expect(order).toEqual(["A:Diktat A", "B:Diktat B"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.content).toBe("bekannter Wert");
  });

  it("behält das Diktat, wenn das Lesen beim Wiederherstellen fehlschlägt", async () => {
    const { state, api } = createClipboard("bekannter Wert");

    await createClipboardPaster(api, 1000)("Diktat", async () => undefined);
    vi.mocked(api.readText).mockRejectedValueOnce(new Error("Lesen fehlgeschlagen"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.content).toBe("Diktat");
  });

  it("stellt die Originalzwischenablage wieder her, wenn ein überlappender Schreibzugriff fehlschlägt", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);

    await paste("Diktat A", async () => undefined);
    vi.mocked(api.writeText).mockRejectedValueOnce(new Error("Schreiben fehlgeschlagen"));
    await expect(paste("Diktat B", async () => undefined)).rejects.toThrow(
      "Schreiben fehlgeschlagen",
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.content).toBe("bekannter Wert");
  });

  it("behält das Diktat, wenn ein überlappendes Einfügen fehlschlägt", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);

    await paste("Diktat A", async () => undefined);
    await expect(
      paste("Diktat B", async () => {
        throw new Error("Einfügen fehlgeschlagen");
      }),
    ).rejects.toThrow("Einfügen fehlgeschlagen");
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.content).toBe("Diktat B");
    await expect(paste("Diktat C", async () => undefined)).resolves.toBeUndefined();
  });

  it("reiht eine fällige Wiederherstellung hinter ein laufendes Einfügen ein", async () => {
    const { state, api } = createClipboard("bekannter Wert");
    const paste = createClipboardPaster(api, 1000);

    await paste("Diktat A", async () => undefined);
    await vi.advanceTimersByTimeAsync(999);

    // Paste B stops inside its first clipboard read while the restore timer of A fires.
    let releaseRead: () => void = () => undefined;
    vi.mocked(api.readText).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          releaseRead = () => resolve(state.content ?? "");
        }),
    );
    const second = paste("Diktat B", async () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.content).toBe("Diktat A");

    releaseRead();
    await second;
    expect(state.content).toBe("Diktat B");
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.content).toBe("bekannter Wert");
  });
});
