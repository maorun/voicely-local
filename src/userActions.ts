/** One personal rewrite action: a button name and the instruction sent to the local text model. */
export type UserAction = { id: string; name: string; instruction: string };

export const MAX_USER_ACTIONS = 20;
export const MAX_ACTION_NAME = 40;
export const MAX_ACTION_INSTRUCTION = 1000;

function isUserAction(value: unknown): value is UserAction {
  if (!value || typeof value !== "object") return false;
  const { id, name, instruction } = value as Record<string, unknown>;
  return (
    typeof id === "string" &&
    id !== "" &&
    typeof name === "string" &&
    name.trim() !== "" &&
    name.trim().length <= MAX_ACTION_NAME &&
    typeof instruction === "string" &&
    instruction.trim() !== "" &&
    instruction.trim().length <= MAX_ACTION_INSTRUCTION
  );
}

/** Reads persisted actions defensively: invalid and duplicate entries are dropped, the list stays bounded. */
export function sanitizeUserActions(value: unknown): UserAction[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: UserAction[] = [];
  for (const item of value) {
    if (!isUserAction(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push({ id: item.id, name: item.name.trim(), instruction: item.instruction.trim() });
    if (result.length >= MAX_USER_ACTIONS) break;
  }
  return result;
}

export type UserActionEdit = { actions: UserAction[]; error?: string };

type ValidatedDraft =
  { ok: true; name: string; instruction: string } | { ok: false; error: string };

function validateUserActionDraft(draft: { name: string; instruction: string }): ValidatedDraft {
  const name = draft.name.trim();
  const instruction = draft.instruction.trim();
  if (!name) return { ok: false, error: "Bitte gib einen Namen an." };
  if (name.length > MAX_ACTION_NAME)
    return {
      ok: false,
      error: `Der Name darf höchstens ${MAX_ACTION_NAME} Zeichen lang sein.`,
    };
  if (!instruction) return { ok: false, error: "Bitte gib eine Anweisung an." };
  if (instruction.length > MAX_ACTION_INSTRUCTION)
    return {
      ok: false,
      error: `Die Anweisung darf höchstens ${MAX_ACTION_INSTRUCTION} Zeichen lang sein.`,
    };
  return { ok: true, name, instruction };
}

/** Adds an action. An invalid draft returns the list unchanged with a message. */
export function addUserAction(
  actions: readonly UserAction[],
  draft: { name: string; instruction: string },
  newId: () => string = () => crypto.randomUUID(),
): UserActionEdit {
  const unchanged = (error: string) => ({ actions: [...actions], error });
  const validated = validateUserActionDraft(draft);
  if (!validated.ok) return unchanged(validated.error);
  if (actions.length >= MAX_USER_ACTIONS)
    return unchanged(`Es sind höchstens ${MAX_USER_ACTIONS} eigene Aktionen möglich.`);
  return {
    actions: [
      ...actions,
      { id: newId(), name: validated.name, instruction: validated.instruction },
    ],
  };
}

/** Updates an existing action in place, keeping its id and list order unchanged. */
export function updateUserAction(
  actions: readonly UserAction[],
  id: string,
  draft: { name: string; instruction: string },
): UserActionEdit {
  const unchanged = (error: string) => ({ actions: [...actions], error });
  const validated = validateUserActionDraft(draft);
  if (!validated.ok) return unchanged(validated.error);
  const { name, instruction } = validated;
  if (!actions.some((action) => action.id === id)) {
    return unchanged("Die Aktion wurde nicht gefunden.");
  }
  if (
    actions.some(
      (action) => action.id !== id && action.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    return unchanged(`Eine Aktion mit dem Namen „${name}“ existiert bereits.`);
  }
  return {
    actions: actions.map((action) =>
      action.id === id ? { id: action.id, name, instruction } : action,
    ),
  };
}

export function removeUserAction(actions: readonly UserAction[], id: string): UserAction[] {
  return actions.filter((action) => action.id !== id);
}

/** Builds the `rewrite_local` arguments that depend on the action: built-in actions by name, user actions as `custom`. */
export function rewriteActionArgs<A extends string>(
  action: A | UserAction,
  translationLanguage: string,
): { action: A | "custom"; customInstruction?: string; targetLanguage?: string } {
  if (typeof action !== "string")
    return { action: "custom", customInstruction: action.instruction };
  return {
    action,
    targetLanguage: action === "translate" ? translationLanguage : undefined,
  };
}
