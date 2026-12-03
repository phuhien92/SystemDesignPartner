import { Button } from "../../../shared/components/ui/button";

type CaptureStripProps = {
  /** Live voice is connecting or streaming the microphone. */
  liveVoice: boolean;
  muted: boolean;
  /** The typed chat's microphone is listening. */
  dictating: boolean;
  onToggleMute: () => void;
  onEndLiveVoice: () => void;
  onStopDictation: () => void;
};

/** Shown above the practice and feedback screens, which cover the panel's own controls, whenever a microphone is open. */
export function CaptureStrip({ liveVoice, muted, dictating, onToggleMute, onEndLiveVoice, onStopDictation }: CaptureStripProps) {
  if (!liveVoice && !dictating) return null;
  return (
    <div className="capture-strip" role="status" aria-label="Microphone in use">
      <span>{liveVoice ? (muted ? "Live voice is on, microphone muted" : "Live voice is on, microphone open") : "Dictating into the chat"}</span>
      <span className="practice-actions">
        {liveVoice && (
          <>
            <Button type="button" variant="outline" size="sm" onClick={onToggleMute}>
              {muted ? "Unmute" : "Mute"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onEndLiveVoice}>
              End live voice
            </Button>
          </>
        )}
        {dictating && (
          <Button type="button" variant="outline" size="sm" onClick={onStopDictation}>
            Stop dictating
          </Button>
        )}
      </span>
    </div>
  );
}
