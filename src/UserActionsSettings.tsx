import { useState } from "react";
import {
  addUserAction,
  MAX_ACTION_INSTRUCTION,
  MAX_ACTION_NAME,
  removeUserAction,
  updateUserAction,
  type UserAction,
} from "./userActions";

type Props = {
  actions: UserAction[];
  onChange: (actions: UserAction[]) => void;
};

/** Local list of personal rewrite actions. Each action adds one button next to the built-in actions. */
export default function UserActionsSettings({ actions, onChange }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [message, setMessage] = useState("");

  function startEdit(action: UserAction) {
    setEditingId(action.id);
    setName(action.name);
    setInstruction(action.instruction);
    setMessage("");
  }

  function cancelEdit() {
    setEditingId(null);
    setName("");
    setInstruction("");
    setMessage("");
  }

  function save() {
    const result = editingId
      ? updateUserAction(actions, editingId, { name, instruction })
      : addUserAction(actions, { name, instruction });
    if (result.error) {
      setMessage(result.error);
      return;
    }
    onChange(result.actions);
    cancelEdit();
  }

  function remove(id: string) {
    onChange(removeUserAction(actions, id));
    if (editingId === id) cancelEdit();
  }

  return (
    <details className="app-profiles user-actions">
      <summary>
        Eigene Schreibaktionen <span>⌄</span>
      </summary>
      <p>
        Jede Aktion erscheint als Schaltfläche unter dem Text. Das lokale Schreibmodell führt die
        Anweisung auf dem Text im Editor aus. Die Aktionen bleiben auf diesem Gerät.
      </p>
      {actions.length > 0 && (
        <ul className="app-profile-list">
          {actions.map((action) => (
            <li key={action.id}>
              <strong>{action.name}</strong>
              <span>{action.instruction}</span>
              <button
                type="button"
                onClick={() => startEdit(action)}
                aria-label={`Aktion ${action.name} bearbeiten`}
              >
                Bearbeiten
              </button>
              <button
                type="button"
                onClick={() => remove(action.id)}
                aria-label={`Aktion ${action.name} löschen`}
              >
                Löschen
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="app-profile-form">
        <label>
          Name
          <input
            value={name}
            maxLength={MAX_ACTION_NAME}
            onChange={(event) => setName(event.target.value)}
            placeholder="Bug-Report"
          />
        </label>
        <label>
          Anweisung
          <textarea
            value={instruction}
            maxLength={MAX_ACTION_INSTRUCTION}
            rows={3}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="Schreibe einen kurzen Bug-Report mit Schritten und erwartetem Ergebnis."
          />
        </label>
        <button type="button" onClick={save}>
          {editingId ? "Änderungen speichern" : "Aktion speichern"}
        </button>
        {editingId && (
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
