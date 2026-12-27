// @vitest-environment jsdom
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DictationEntry } from "../history";
import HistoryView from "./HistoryView";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: vi.fn(),
}));

const SAMPLE_ENTRIES: DictationEntry[] = [
  {
    id: "entry-1",
    createdAt: "2026-04-01T10:15:00.000Z",
    text: "Erstes gespeichertes Diktat",
    raw: "erstes gespeichertes diktat",
    language: "de",
    pinned: true,
  },
  {
    id: "entry-2",
    createdAt: "2026-04-01T09:00:00.000Z",
    text: "Second saved dictation",
    raw: "second saved dictation",
    language: "en",
  },
];

describe("HistoryView paste action", () => {
  afterEach(() => {
    cleanup();
  });

  it("disables Einfügen when canPaste is false and does not invoke onPaste", () => {
    const onPaste = vi.fn();
    render(
      <HistoryView
        history={SAMPLE_ENTRIES}
        canPaste={false}
        onOpen={() => undefined}
        onPaste={onPaste}
        onRemove={() => undefined}
        onTogglePin={() => undefined}
        onClearUnpinned={() => undefined}
        onClearAll={() => undefined}
        onStatus={() => undefined}
      />,
    );

    const pasteButtons = screen.getAllByRole("button", { name: "Einfügen" }) as HTMLButtonElement[];
    expect(pasteButtons).toHaveLength(2);
    for (const button of pasteButtons) {
      expect(button.disabled).toBe(true);
      expect(button.title).toContain("Bedienungshilfen");
      fireEvent.click(button);
    }
    expect(onPaste).not.toHaveBeenCalled();
  });

  it("invokes onPaste with the clicked entry text when canPaste is true", () => {
    const onPaste = vi.fn();
    render(
      <HistoryView
        history={SAMPLE_ENTRIES}
        canPaste={true}
        onOpen={() => undefined}
        onPaste={onPaste}
        onRemove={() => undefined}
        onTogglePin={() => undefined}
        onClearUnpinned={() => undefined}
        onClearAll={() => undefined}
        onStatus={() => undefined}
      />,
    );

    const pasteButtons = screen.getAllByRole("button", { name: "Einfügen" }) as HTMLButtonElement[];
    expect(pasteButtons).toHaveLength(2);
    expect(pasteButtons[0].disabled).toBe(false);
    expect(pasteButtons[1].disabled).toBe(false);

    fireEvent.click(pasteButtons[0]);
    expect(onPaste).toHaveBeenNthCalledWith(1, "Erstes gespeichertes Diktat");

    fireEvent.click(pasteButtons[1]);
    expect(onPaste).toHaveBeenNthCalledWith(2, "Second saved dictation");
  });
});

describe("HistoryView clear unpinned action", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Unangeheftete löschen only when both pinned and unpinned entries exist", () => {
    const renderWith = (history: DictationEntry[]) =>
      render(
        <HistoryView
          history={history}
          canPaste={false}
          onOpen={() => undefined}
          onPaste={() => undefined}
          onRemove={() => undefined}
          onTogglePin={() => undefined}
          onClearUnpinned={() => undefined}
          onClearAll={() => undefined}
          onStatus={() => undefined}
        />,
      );

    renderWith(SAMPLE_ENTRIES);
    expect(screen.getByRole("button", { name: "Unangeheftete löschen" })).toBeTruthy();
    cleanup();

    renderWith([SAMPLE_ENTRIES[0]]);
    expect(screen.queryByRole("button", { name: "Unangeheftete löschen" })).toBeNull();
    cleanup();

    renderWith([SAMPLE_ENTRIES[1]]);
    expect(screen.queryByRole("button", { name: "Unangeheftete löschen" })).toBeNull();
    cleanup();

    renderWith([]);
    expect(screen.queryByRole("button", { name: "Unangeheftete löschen" })).toBeNull();
  });

  it("prompts for confirmation before calling onClearUnpinned", () => {
    const onClearUnpinned = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm");
    render(
      <HistoryView
        history={SAMPLE_ENTRIES}
        canPaste={false}
        onOpen={() => undefined}
        onPaste={() => undefined}
        onRemove={() => undefined}
        onTogglePin={() => undefined}
        onClearUnpinned={onClearUnpinned}
        onClearAll={() => undefined}
        onStatus={() => undefined}
      />,
    );

    const button = screen.getByRole("button", { name: "Unangeheftete löschen" });

    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(button);
    expect(confirmSpy).toHaveBeenCalledWith(
      "Alle nicht angehefteten Diktate löschen? Angeheftete Einträge bleiben erhalten.",
    );
    expect(onClearUnpinned).not.toHaveBeenCalled();

    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(button);
    expect(onClearUnpinned).toHaveBeenCalledTimes(1);
  });
});

describe("HistoryView copy raw action", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(writeText).mockClear();
  });

  it("renders Roh kopieren only for entries whose raw transcript differs from text", () => {
    const onStatus = vi.fn();
    const entries: DictationEntry[] = [
      {
        id: "distinct",
        createdAt: "2026-04-01T10:15:00.000Z",
        text: "Bereinigter Text.",
        raw: "bereinigter text",
        language: "de",
      },
      {
        id: "same",
        createdAt: "2026-04-01T10:10:00.000Z",
        text: "Unveränderter Text",
        raw: "  Unveränderter Text  ",
        language: "de",
      },
      {
        id: "empty-raw",
        createdAt: "2026-04-01T10:05:00.000Z",
        text: "Ohne Rohtext",
        raw: "   ",
        language: "de",
      },
    ];

    render(
      <HistoryView
        history={entries}
        canPaste={false}
        onOpen={() => undefined}
        onPaste={() => undefined}
        onRemove={() => undefined}
        onTogglePin={() => undefined}
        onClearUnpinned={() => undefined}
        onClearAll={() => undefined}
        onStatus={onStatus}
      />,
    );

    const rawButtons = screen.getAllByRole("button", { name: "Roh kopieren" });
    expect(rawButtons).toHaveLength(1);

    fireEvent.click(rawButtons[0]);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("bereinigter text");
    expect(onStatus).toHaveBeenCalledWith("Roh-Transkript kopiert");
  });
});
