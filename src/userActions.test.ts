import { describe, expect, it } from "vitest";
import {
  addUserAction,
  MAX_ACTION_INSTRUCTION,
  MAX_ACTION_NAME,
  MAX_USER_ACTIONS,
  removeUserAction,
  rewriteActionArgs,
  sanitizeUserActions,
  updateUserAction,
} from "./userActions";

const draft = { name: "Bug-Report", instruction: "Schreibe einen kurzen Bug-Report." };

describe("addUserAction", () => {
  it("adds a trimmed action with a new id", () => {
    const result = addUserAction(
      [],
      { name: " Bug-Report ", instruction: " Schreibe. " },
      () => "a1",
    );
    expect(result).toEqual({
      actions: [{ id: "a1", name: "Bug-Report", instruction: "Schreibe." }],
    });
  });

  it("rejects empty and oversized drafts without changing the list", () => {
    const existing = addUserAction([], draft, () => "a1").actions;
    expect(addUserAction(existing, { ...draft, name: "  " }).error).toBeTruthy();
    expect(addUserAction(existing, { ...draft, instruction: " " }).error).toBeTruthy();
    expect(
      addUserAction(existing, { ...draft, name: "x".repeat(MAX_ACTION_NAME + 1) }).error,
    ).toBeTruthy();
    expect(
      addUserAction(existing, { ...draft, instruction: "x".repeat(MAX_ACTION_INSTRUCTION + 1) })
        .error,
    ).toBeTruthy();
    expect(addUserAction(existing, { ...draft, name: "" }).actions).toEqual(existing);
  });

  it("rejects an action over the list limit", () => {
    let actions = [] as ReturnType<typeof sanitizeUserActions>;
    for (let i = 0; i < MAX_USER_ACTIONS; i++)
      actions = addUserAction(actions, draft, () => `id${i}`).actions;
    const result = addUserAction(actions, draft, () => "extra");
    expect(result.error).toBeTruthy();
    expect(result.actions).toHaveLength(MAX_USER_ACTIONS);
  });
});

describe("updateUserAction", () => {
  const existing = [
    { id: "a", name: "Bug-Report", instruction: "Schreibe einen Bug-Report." },
    { id: "b", name: "Zusammenfassung", instruction: "Fasse kurz zusammen." },
    { id: "c", name: "Checkliste", instruction: "Erstelle eine Liste." },
  ];

  it("updates name and instruction in place while keeping id and list order", () => {
    const result = updateUserAction(existing, "b", {
      name: " Kurzfassung ",
      instruction: " Fasse in drei Sätzen zusammen. ",
    });
    expect(result.error).toBeUndefined();
    expect(result.actions).toEqual([
      existing[0],
      { id: "b", name: "Kurzfassung", instruction: "Fasse in drei Sätzen zusammen." },
      existing[2],
    ]);
  });

  it("allows keeping the same action name when editing instruction", () => {
    const result = updateUserAction(existing, "b", {
      name: "zusammenfassung",
      instruction: "Fasse in Stichpunkten zusammen.",
    });
    expect(result.error).toBeUndefined();
    expect(result.actions[1]).toEqual({
      id: "b",
      name: "zusammenfassung",
      instruction: "Fasse in Stichpunkten zusammen.",
    });
  });

  it("rejects empty, duplicate, and unknown drafts without changing the list", () => {
    const emptyName = updateUserAction(existing, "b", { name: "   ", instruction: "Neu" });
    expect(emptyName.error).toBeTruthy();
    expect(emptyName.actions).toEqual(existing);

    const emptyInstruction = updateUserAction(existing, "b", { name: "Neu", instruction: " " });
    expect(emptyInstruction.error).toBeTruthy();
    expect(emptyInstruction.actions).toEqual(existing);

    const duplicateName = updateUserAction(existing, "b", {
      name: " bug-report ",
      instruction: "Neu",
    });
    expect(duplicateName.error).toBeTruthy();
    expect(duplicateName.actions).toEqual(existing);

    const missingId = updateUserAction(existing, "unknown", {
      name: "Neu",
      instruction: "Neu",
    });
    expect(missingId.error).toBeTruthy();
    expect(missingId.actions).toEqual(existing);
  });
});

describe("removeUserAction", () => {
  it("removes only the action with the id", () => {
    const actions = [
      { id: "a", name: "A", instruction: "i" },
      { id: "b", name: "B", instruction: "i" },
    ];
    expect(removeUserAction(actions, "a")).toEqual([actions[1]]);
    expect(removeUserAction(actions, "zzz")).toEqual(actions);
  });
});

describe("sanitizeUserActions", () => {
  it("drops invalid and duplicate entries", () => {
    const valid = { id: "a", name: "A", instruction: "Tu es." };
    expect(
      sanitizeUserActions([
        valid,
        valid,
        { id: "", name: "x", instruction: "y" },
        { id: "b", name: " ", instruction: "y" },
        { id: "c", name: "x", instruction: 5 },
        null,
        "text",
      ]),
    ).toEqual([valid]);
    expect(sanitizeUserActions("nope")).toEqual([]);
  });
});

describe("rewriteActionArgs", () => {
  it("sends a user action as custom with its instruction and no target language", () => {
    expect(
      rewriteActionArgs({ id: "a", name: "Bug", instruction: "Schreibe einen Bug-Report." }, "en"),
    ).toEqual({ action: "custom", customInstruction: "Schreibe einen Bug-Report." });
  });

  it("keeps built-in actions by name and sets the target language only for translate", () => {
    expect(rewriteActionArgs("shorten", "en")).toEqual({
      action: "shorten",
      targetLanguage: undefined,
    });
    expect(rewriteActionArgs("translate", "fr")).toEqual({
      action: "translate",
      targetLanguage: "fr",
    });
  });
});
