import { useCallback, useEffect, useState } from "react";
import { MessageSquare } from "lucide-react";
import type {
  ChatgptPlanModel,
  ChatgptPlanStatus,
} from "../../../entities/chatgpt-plan/model/types";
import { Button } from "../../../shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/components/ui/dialog";
import type { Settings } from "../model/types";

type ChatgptPlanSectionProps = {
  open: boolean;
  provider: Settings["typedInterviewProvider"];
  model: string;
  onProviderChange: (provider: Settings["typedInterviewProvider"]) => void;
  onModelChange: (model: string) => void;
};

export function ChatgptPlanSection({
  open,
  provider,
  model,
  onProviderChange,
  onModelChange,
}: ChatgptPlanSectionProps) {
  const [status, setStatus] = useState<ChatgptPlanStatus>();
  const [models, setModels] = useState<ChatgptPlanModel[]>([]);
  const [signingIn, setSigningIn] = useState(false);
  const [message, setMessage] = useState<string>();
  const [noticeOpen, setNoticeOpen] = useState(false);

  const refresh = useCallback(async () => {
    const result = await window.chatgptPlanAPI.status();
    if (!result.ok) {
      setMessage(result.error.message);
      return;
    }
    setStatus(result.value);
    if (result.value.noticePending) setNoticeOpen(true);
    if (result.value.state === "signed-in") {
      const listed = await window.chatgptPlanAPI.listModels();
      if (listed.ok) setModels(listed.value);
      else setMessage(listed.error.message);
    } else {
      setModels([]);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setMessage(undefined);
      void refresh();
    }
  }, [open, refresh]);

  async function handleSignIn(differentAccount = false) {
    setMessage(undefined);
    // Switching signs out first so an unconfirmed revocation is shown even if the new sign-in is cancelled.
    const revocationNote = differentAccount ? await signOutNote() : undefined;
    setSigningIn(true);
    const result = await window.chatgptPlanAPI.signIn(differentAccount);
    setSigningIn(false);
    const withNote = (text?: string) => [revocationNote, text].filter(Boolean).join(" ") || undefined;
    if (!result.ok) {
      setMessage(withNote(result.error.kind === "cancelled" ? undefined : result.error.message));
      await refresh();
      return;
    }
    if (result.value.state === "plan-disabled") {
      setMessage(withNote("You signed in, but ChatGPT plan use wasn't enabled. Choose Continue with ChatGPT again and allow it."));
    } else {
      setMessage(withNote());
      onProviderChange("chatgpt-plan");
    }
    await refresh();
  }

  async function signOutNote(): Promise<string | undefined> {
    const result = await window.chatgptPlanAPI.signOut();
    if (!result.ok) return result.error.message;
    return result.value.revoked
      ? undefined
      : "Signed out on this computer. ChatGPT didn't confirm the sign-out, so you can also disconnect this app in ChatGPT settings.";
  }

  async function handleSignOut() {
    setMessage(await signOutNote());
    await refresh();
  }

  async function handleAcknowledge() {
    setNoticeOpen(false);
    await window.chatgptPlanAPI.acknowledgeNotice();
    await refresh();
  }

  const signedIn = status?.state === "signed-in";

  return (
    <section className="settings-section">
      <div className="settings-section-heading">
        <MessageSquare size={14} />
        <span>Typed interview billing</span>
      </div>

      <div className="settings-field">
        Typed interviewer replies use
        <div className="settings-segmented" role="group" aria-label="Typed interview provider">
          <button
            type="button"
            className={`settings-segment ${provider === "openrouter" ? "settings-segment--on" : ""}`}
            aria-pressed={provider === "openrouter"}
            onClick={() => onProviderChange("openrouter")}
          >
            OpenRouter key
          </button>
          <button
            type="button"
            className={`settings-segment ${provider === "chatgpt-plan" ? "settings-segment--on" : ""}`}
            aria-pressed={provider === "chatgpt-plan"}
            onClick={() => onProviderChange("chatgpt-plan")}
          >
            ChatGPT plan
          </button>
        </div>
        <span className="settings-field-hint">
          Judge, question generation and voice stay on their own keys. If your ChatGPT plan is
          unavailable, typed replies stop with an error instead of using your OpenRouter key.
        </span>
      </div>

      <div className="settings-field">
        Use your ChatGPT plan
        {signedIn ? (
          <>
            <span className="settings-field-hint">
              Signed in{status?.email ? ` as ${status.email}` : ""}. Typed replies count against your
              ChatGPT plan, not an app charge.
            </span>
            <label className="settings-field settings-field--inline">
              ChatGPT model
              <select
                className="settings-select"
                value={model}
                onChange={(event) => onModelChange(event.target.value)}
              >
                <option value="">First available</option>
                {models.map((entry) => (
                  <option key={entry.slug} value={entry.slug}>
                    {entry.displayName}
                  </option>
                ))}
              </select>
            </label>
            <div className="settings-plan-actions">
              <Button type="button" variant="outline" size="sm" onClick={() => void window.chatgptPlanAPI.openManageUsage()}>
                Manage usage
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleSignIn(true)}>
                Use a different ChatGPT account
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleSignOut()}>
                Sign out
              </Button>
            </div>
          </>
        ) : status?.state === "plan-disabled" && !signingIn ? (
          <>
            <span className="settings-field-hint">
              Signed in{status.email ? ` as ${status.email}` : ""}, but ChatGPT plan use isn't enabled.
              Continue with ChatGPT and allow it, or sign out.
            </span>
            <div className="settings-plan-actions">
              <Button type="button" onClick={() => void handleSignIn()}>
                Continue with ChatGPT
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleSignIn(true)}>
                Use a different ChatGPT account
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleSignOut()}>
                Sign out
              </Button>
            </div>
          </>
        ) : signingIn ? (
          <div className="settings-plan-actions">
            <span className="settings-field-hint">Waiting for you to finish in your browser…</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void window.chatgptPlanAPI.cancelSignIn()}>
              Cancel
            </Button>
          </div>
        ) : (
          <>
            <span className="settings-field-hint">
              Complete eligible AI requests in this app with usage included in your ChatGPT plan or
              credits balance.
            </span>
            <div className="settings-plan-actions">
              <Button type="button" onClick={() => void handleSignIn()}>
                Continue with ChatGPT
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleSignIn(true)}>
                Use a different ChatGPT account
              </Button>
            </div>
          </>
        )}
        {message && <span className="settings-field-error">{message}</span>}
      </div>

      <Dialog open={noticeOpen} onOpenChange={(next) => !next && void handleAcknowledge()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>You're using your ChatGPT plan</DialogTitle>
            <DialogDescription>
              Eligible usage in this app uses your ChatGPT plan. Manage usage in your ChatGPT
              settings.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => void window.chatgptPlanAPI.openManageUsage()}>
              Manage usage
            </Button>
            <Button type="button" onClick={() => void handleAcknowledge()}>
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
