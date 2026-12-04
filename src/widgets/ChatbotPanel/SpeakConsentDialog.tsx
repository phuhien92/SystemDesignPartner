import { Mic } from "lucide-react";
import { Button } from "../../shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../shared/components/ui/dialog";
import type { LiveInterviewApi } from "../../processes/chatbot/useLiveInterview";

// savesCaptions: this Speak session belongs to a saved interview, so its captions are kept and sent for feedback.
type Props = { liveInterview: LiveInterviewApi; open: boolean; savesCaptions: boolean };

const SAVED_NOTE =
  "Your voice is not saved. Captions of both sides are saved on this computer with times as part of this interview, and are sent to your Judge model when you end the interview to write feedback.";

// The microphone request, centered over the board so it cannot be missed. Closing it any way is Cancel.
export function SpeakConsentDialog({ liveInterview, open, savesCaptions }: Props) {
  const { provider, startBlockedReason, chooseProvider, confirmStart, cancelConsent } = liveInterview;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && cancelConsent()}>
      <DialogContent
        className="practice-dialog speak-consent-dialog"
        onOpenAutoFocus={(e) => {
          // The default would focus the first control, the provider choice; the decision is Allow.
          e.preventDefault();
          document.querySelector<HTMLButtonElement>("[data-speak-allow]")?.focus();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!startBlockedReason) confirmStart();
          }}
        >
          <DialogHeader>
            <DialogTitle>The interviewer needs your microphone</DialogTitle>
            <DialogDescription>
              It listens and replies out loud, so the spoken interview starts once you allow the microphone.
            </DialogDescription>
          </DialogHeader>

          <div className="speak-consent-notice">
            <div className="chatbot-live-row" role="group" aria-label="Voice provider">
              <Button type="button" size="sm" variant={provider === "gemini" ? "secondary" : "ghost"} aria-pressed={provider === "gemini"} onClick={() => chooseProvider("gemini")}>
                Gemini (free)
              </Button>
              <Button type="button" size="sm" variant={provider === "openai" ? "secondary" : "ghost"} aria-pressed={provider === "openai"} onClick={() => chooseProvider("openai")}>
                OpenAI (paid)
              </Button>
            </div>
            {provider === "gemini" ? (
              <>
                <p>
                  The interviewer is an AI voice. While the session runs, your microphone audio is sent to Google
                  (Gemini), which replies in speech. This uses your Gemini API key and is free of charge on a free
                  key. {savesCaptions ? SAVED_NOTE : "Audio and captions are not saved or recorded by this app."}
                </p>
                <p>
                  Google may use what you say and its replies to improve its products, and people may review it,
                  when the key is on the free tier. Do not share anything sensitive. A free key may not be used for
                  people in the European Economic Area, Switzerland or the United Kingdom: use a paid key there.
                </p>
              </>
            ) : (
              <p>
                The interviewer is an AI voice. While the session runs, your microphone audio is sent to OpenAI,
                which replies in speech. OpenAI bills this to your API key by usage (audio and text tokens),
                separately from OpenRouter. {savesCaptions ? SAVED_NOTE : "Audio and captions are not saved or recorded."}
              </p>
            )}
            {startBlockedReason && <span className="chatbot-live-error" role="alert">{startBlockedReason}</span>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancelConsent}>
              Cancel
            </Button>
            <Button type="submit" className="speak-consent-allow" data-speak-allow disabled={!!startBlockedReason}>
              <Mic size={14} /> Allow microphone and start
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
