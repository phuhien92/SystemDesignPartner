import type { NoteView, ShownEntry } from "../model/note";
import { Button } from "../../../shared/components/ui/button";

const KIND_LABELS: Record<ShownEntry["kind"], string> = {
  feature: "New",
  improvement: "Improved",
  fix: "Fixed",
  removal: "Removed",
};

type WhatsNewNoteProps = {
  view: NoteView;
  onDismiss: () => void;
};

export function WhatsNewNote({ view, onDismiss }: WhatsNewNoteProps) {
  return (
    <section className="whats-new" aria-labelledby="whats-new-title">
      <header className="whats-new-header">
        <h2 id="whats-new-title" className="whats-new-title">{view.title}</h2>
        <p className="whats-new-range">{view.range}</p>
        <p className="whats-new-summary">{view.summary}</p>
      </header>

      {view.highlights.length > 0 && (
        <ol className="whats-new-highlights">
          {view.highlights.map((entry, index) => (
            <li key={entry.id} className="whats-new-highlight">
              <span className="whats-new-number" aria-hidden="true">{index + 1}</span>
              <div className="whats-new-highlight-text">
                <h3 className="whats-new-highlight-title">{entry.title}</h3>
                {entry.body && <p className="whats-new-body">{entry.body}</p>}
              </div>
              {entry.pictures && (
                <span className="whats-new-pictures">
                  <img className="whats-new-picture whats-new-picture--light" src={entry.pictures.light} alt={entry.title} />
                  <img className="whats-new-picture whats-new-picture--dark" src={entry.pictures.dark} alt={entry.title} />
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      <details className="whats-new-all">
        <summary>All {view.total} changes</summary>
        {view.groups.map((group) => (
          <div key={group.area} className="whats-new-group">
            <h3 className="whats-new-group-title">{group.area}</h3>
            <ul>
              {group.entries.map((entry) => (
                <li key={entry.id}>
                  <span className="whats-new-kind">{KIND_LABELS[entry.kind]}</span>
                  <span>
                    {entry.title}
                    {entry.body && <span className="whats-new-body"> {entry.body}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </details>

      <footer className="whats-new-footer">
        <p className="practice-muted">Read this again from Help, What’s New in SystemDesignPartner, or from Settings.</p>
        <Button type="button" size="sm" onClick={onDismiss}>
          Got it
        </Button>
      </footer>
    </section>
  );
}
