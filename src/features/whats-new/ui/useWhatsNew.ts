import { useCallback, useEffect, useState } from "react";
import { build, catalog } from "../model/catalog";
import { buildNoteView, type NoteView } from "../model/note";
import type { PackedNote } from "../model/types";

/** How many of the newest notes "read again" shows when no note was ever shown on this computer. */
const FALLBACK_NOTES = 5;

function viewOf(notes: readonly PackedNote[], span: { from?: { date: string }; to: { date: string } }): NoteView | undefined {
  return notes.length > 0 ? buildNoteView(notes, span) : undefined;
}

/**
 * The What's new note on the dashboard. It appears when a launch has notes never shown before, and stays until
 * Got it. `showAgain` is what Help and Settings call.
 */
export function useWhatsNew() {
  const [view, setView] = useState<NoteView>();

  useEffect(() => {
    let cancelled = false;
    window.whatsNewAPI
      .claim(catalog.map((note) => note.id), build)
      .then((claim) => {
        if (cancelled || claim.show.length === 0) return;
        const shown = catalog.filter((note) => claim.show.includes(note.id));
        setView(viewOf(shown, { from: claim.from, to: build }));
      })
      // A record that cannot be read or written is not worth stopping the dashboard for; the note shows next launch.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const showAgain = useCallback(async () => {
    const last = await window.whatsNewAPI.last().catch(() => null);
    const shown = last ? catalog.filter((note) => last.ids.includes(note.id)) : [];
    if (last && shown.length > 0) {
      setView(viewOf(shown, { from: last.from, to: last.to }));
    } else {
      setView(viewOf(catalog.slice(-FALLBACK_NOTES), { to: build }));
    }
  }, []);

  useEffect(() => window.whatsNewAPI.onOpen(() => void showAgain()), [showAgain]);

  return { view, dismiss: () => setView(undefined), showAgain };
}
