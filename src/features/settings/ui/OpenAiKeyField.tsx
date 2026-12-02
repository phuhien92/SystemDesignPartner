import { useEffect, useState } from "react";
import { Button } from "../../../shared/components/ui/button";
import { Input } from "../../../shared/components/ui/input";

// The OpenAI key is stored by the main process in the operating system's secure
// storage and never returns to this window, so it is saved on its own, not with the other settings.
export function OpenAiKeyField({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<{ stored: boolean; secure: boolean } | null>(null);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void window.liveAPI.keyStatus().then(setStatus);
  }, []);

  async function save() {
    const result = await window.liveAPI.saveKey(draft.trim());
    if (result.ok) {
      setDraft("");
      setMessage("Saved in secure storage.");
      setStatus(await window.liveAPI.keyStatus());
      onChanged();
    } else {
      setMessage(result.error);
    }
  }

  async function remove() {
    await window.liveAPI.clearKey();
    setMessage("Removed.");
    setStatus(await window.liveAPI.keyStatus());
    onChanged();
  }

  return (
    <div className="settings-field">
      OpenAI API Key
      <div className="chatbot-live-row">
        <Input
          type="password"
          placeholder={status?.stored ? "Saved. Enter a new key to replace it" : "sk-..."}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="OpenAI API Key"
        />
        <Button type="button" variant="outline" size="sm" onClick={() => void save()} disabled={!draft.trim() || status?.secure === false}>
          Save key
        </Button>
        {status?.stored && (
          <Button type="button" variant="ghost" size="sm" onClick={() => void remove()}>
            Remove
          </Button>
        )}
      </div>
      {status?.secure === false && (
        <span className="settings-field-error">Secure storage is not available on this computer, so a key cannot be saved.</span>
      )}
      {message && <span className="settings-field-hint" role="status">{message}</span>}
      <span className="settings-field-hint">
        Optional. Only for live spoken interviews. Kept in your operating system's secure storage, billed by OpenAI by
        usage, separate from OpenRouter.
      </span>
    </div>
  );
}
