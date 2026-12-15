import { useState } from "react";
import {
  addUserAction,
  MAX_ACTION_INSTRUCTION,
  MAX_ACTION_NAME,
  removeUserAction,
  type UserAction,
} from "./userActions";

type Props = {
  actions: UserAction[];
  onChange: (actions: UserAction[]) => void;
};

/** Local list of personal rewrite actions. Each action adds one button next to the built-in actions. */
export default function UserActionsSettings({ actions, onChange }: Props) {
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [message, setMessage] = useState("");
  function add() {
    const result = addUserAction(actions, { name, instruction });
    if (result.error) {
      setMessage(result.error);
      return;
    }
    onChange(result.actions);
    setMessage("");
    setName("");
    setInstruction("");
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
                onClick={() => onChange(removeUserAction(actions, action.id))}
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
        <button type="button" onClick={add}>
          Aktion speichern
        </button>
      </div>
      {message && (
        <p className="model-message" role="status" aria-live="polite">
          {message}
        </p>
      )}
    </details>
  );
}
