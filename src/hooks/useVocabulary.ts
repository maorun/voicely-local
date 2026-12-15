import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { MemoryConfig } from "../correctionMemory";
import type { Settings } from "../settings";
import { addTerm, suggestionsFor } from "../vocabulary";

/** Owns the Whisper vocabulary input, the Hindsight suggestions and the term approval. */
export function useVocabulary({
  settings,
  update,
  activeMemory,
}: {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  activeMemory: MemoryConfig | null;
}) {
  const [vocabularyInput, setVocabularyInput] = useState("");
  const [vocabularySuggestions, setVocabularySuggestions] = useState<string[]>([]);
  const [vocabularyMessage, setVocabularyMessage] = useState("");
  const [vocabularyLoading, setVocabularyLoading] = useState(false);
  // Suggestions from Hindsight stay suggestions until the user approves them; approved or dictionary terms drop out automatically.
  // They disappear when the Hindsight option goes off or the address changes, and a response for an older address is ignored.
  const activeMemoryRef = useRef(activeMemory);
  activeMemoryRef.current = activeMemory;
  useEffect(() => {
    setVocabularySuggestions([]);
  }, [activeMemory?.url]);
  const visibleSuggestions = activeMemory
    ? suggestionsFor(vocabularySuggestions, settings.whisperVocabulary, settings.dictionary)
    : [];
  function approveVocabularyTerm(raw: string, clearInput: boolean) {
    const change = addTerm(settings.whisperVocabulary, raw);
    setVocabularyMessage(change.message);
    if (change.message) return;
    update("whisperVocabulary", change.terms);
    if (clearInput) setVocabularyInput("");
  }
  async function loadVocabularySuggestions() {
    if (!activeMemory) {
      setVocabularyMessage("Aktiviere zuerst das Hindsight-Gedächtnis mit einer lokalen Adresse.");
      return;
    }
    setVocabularyLoading(true);
    setVocabularyMessage("Vorschläge werden geladen …");
    try {
      const candidates = await invoke<string[]>("learned_vocabulary", { memory: activeMemory });
      if (activeMemoryRef.current?.url !== activeMemory.url) {
        setVocabularyMessage("");
        return;
      }
      const fresh = suggestionsFor(candidates, settings.whisperVocabulary, settings.dictionary);
      setVocabularySuggestions(fresh);
      setVocabularyMessage(
        fresh.length
          ? `${fresh.length} Vorschläge gefunden. Übernimm nur Begriffe, die Whisper erkennen soll.`
          : "Keine neuen Vorschläge. Prüfe, ob der Hindsight-Server läuft und Korrekturen gespeichert sind. Hindsight wertet neue Korrekturen erst nach einigen Sekunden aus.",
      );
    } catch (error) {
      setVocabularyMessage(String(error));
    } finally {
      setVocabularyLoading(false);
    }
  }
  return {
    vocabularyInput,
    setVocabularyInput,
    vocabularyMessage,
    setVocabularyMessage,
    vocabularyLoading,
    visibleSuggestions,
    approveVocabularyTerm,
    loadVocabularySuggestions,
  };
}
