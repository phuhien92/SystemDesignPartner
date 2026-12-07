import { useEffect, useState } from "react";
import { Cpu, Info, Key, ToggleLeft, Type } from "lucide-react";
import { ErrorBanner } from "../../../shared/components/ErrorBanner";
import { Button } from "../../../shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/components/ui/dialog";
import { Input } from "../../../shared/components/ui/input";
import { UpdatePanel } from "../../updates";
import type { UpdateStatus } from "../../../entities/updates/model/types";
import { OpenAiKeyField } from "./OpenAiKeyField";
import { ChatgptPlanSection } from "./ChatgptPlanSection";
import type { Settings, SettingsValidationError } from "../model/types";
import { validateSettings } from "../model/types";
import { SIZES } from "../../../entities/settings/model/size";

type SettingsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Settings;
  onUpdateSettings: (settings: Settings) => void;
  onKeyChanged: () => void;
  /** What the running build is called, such as "Dec 4 build (a1b2c3d)". */
  buildName: string;
  onShowWhatsNew: () => void;
  updates: { status: UpdateStatus | null; check: () => void };
};

export function SettingsDialog({
  open,
  onOpenChange,
  settings,
  onUpdateSettings,
  onKeyChanged,
  buildName,
  onShowWhatsNew,
  updates,
}: SettingsDialogProps) {
  const [form, setForm] = useState<Settings>(settings);
  const [errors, setErrors] = useState<SettingsValidationError[]>([]);

  useEffect(() => {
    if (open) {
      setForm(settings);
      setErrors([]);
    }
  }, [open, settings]);

  // Size applies and saves at once, so a size change while the form is open must not be lost to a reset or put back by Save.
  useEffect(() => {
    setForm((prev) => ({ ...prev, size: settings.size }));
  }, [settings.size]);

  function getFieldError(field: keyof Settings): string | undefined {
    return errors.find((e) => e.field === field)?.message;
  }

  function handleSave() {
    const validationErrors = validateSettings(form);
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }
    onUpdateSettings(form);
    onOpenChange(false);
  }

  function patch<K extends keyof Settings>(key: K, value: Settings[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => prev.filter((e) => e.field !== key));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="settings-dialog" showClose>
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Configure size, API keys, models, and feature toggles.</DialogDescription>
          {errors.length > 0 && (
            <ErrorBanner
              message={
                errors.length === 1 ? errors[0].message : "Please resolve the highlighted field errors below."
              }
            />
          )}
        </DialogHeader>

        <section className="settings-section">
          <div className="settings-section-heading">
            <Type size={14} />
            <span>Appearance</span>
          </div>
          <div className="settings-field">
            Size
            <div className="settings-segmented" role="group" aria-label="Size">
              {SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`settings-segment ${settings.size === size ? "settings-segment--on" : ""}`}
                  aria-pressed={settings.size === size}
                  onClick={() => void window.windowAPI?.setSize(size)}
                >
                  {size}%
                </button>
              ))}
            </div>
            <span className="settings-field-hint">
              Makes text and everything around it larger. ⌘+ and ⌘− step through the same sizes; on the board they zoom the drawing.
            </span>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-heading">
            <Key size={14} />
            <span>API Keys</span>
          </div>
          <label className="settings-field">
            OpenRouter API Key
            <Input
              type="password"
              placeholder="sk-or-..."
              value={form.openRouterApiKey}
              onChange={(e) => patch("openRouterApiKey", e.target.value)}
              className={getFieldError("openRouterApiKey") ? "input--error" : ""}
            />
            {getFieldError("openRouterApiKey") && (
              <span className="settings-field-error">{getFieldError("openRouterApiKey")}</span>
            )}
            <span className="settings-field-hint">Used for judge, question gen, and typed chat (unless ChatGPT plan is chosen)</span>
          </label>
          <label className="settings-field">
            Gemini API Key
            <Input
              type="password"
              placeholder="AIza..."
              value={form.geminiApiKey}
              onChange={(e) => patch("geminiApiKey", e.target.value)}
              className={getFieldError("geminiApiKey") ? "input--error" : ""}
            />
            {getFieldError("geminiApiKey") && (
              <span className="settings-field-error">{getFieldError("geminiApiKey")}</span>
            )}
            <span className="settings-field-hint">Used for audio transcription and free live spoken interviews (Gemini Live) via Google AI</span>
          </label>
          <OpenAiKeyField onChanged={onKeyChanged} />
        </section>

        <ChatgptPlanSection
          open={open}
          provider={form.typedInterviewProvider}
          model={form.chatgptPlanModel}
          onProviderChange={(provider) => patch("typedInterviewProvider", provider)}
          onModelChange={(model) => patch("chatgptPlanModel", model)}
        />

        <section className="settings-section">
          <div className="settings-section-heading">
            <Cpu size={14} />
            <span>Models</span>
          </div>
          <div className="settings-field">
            Audio transcription model
            <Input
              value={form.audioModel}
              onChange={(e) => patch("audioModel", e.target.value)}
            />
            <span className="settings-field-hint">Gemini model for audio → text</span>
          </div>
          <label className="settings-field">
            Smart model (reasoning)
            <Input
              value={form.smartModel}
              onChange={(e) => patch("smartModel", e.target.value)}
            />
            <span className="settings-field-hint">Used for judge evaluation and the tutor</span>
          </label>
          <label className="settings-field">
            Live voice model
            <Input
              value={form.realtimeModel}
              onChange={(e) => patch("realtimeModel", e.target.value)}
            />
            <span className="settings-field-hint">OpenAI Realtime model, used when Speak is set to OpenAI (Gemini Live uses gemini-3.8-live)</span>
          </label>
          <label className="settings-field">
            Fast model (quick tasks)
            <Input
              value={form.fastModel}
              onChange={(e) => patch("fastModel", e.target.value)}
            />
            <span className="settings-field-hint">Used for question gen and chatbot</span>
          </label>
        </section>

        <section className="settings-section">
          <div className="settings-section-heading">
            <ToggleLeft size={14} />
            <span>Features</span>
          </div>
          <div className="settings-toggles">
            <button
              type="button"
              className={`settings-toggle ${form.enableAudioRecording ? "settings-toggle--on" : ""}`}
              onClick={() => patch("enableAudioRecording", !form.enableAudioRecording)}
            >
              <span className="settings-toggle-dot" />
              Audio Recording
            </button>
            <button
              type="button"
              className={`settings-toggle ${form.enableAudioTranscription ? "settings-toggle--on" : ""}`}
              onClick={() => patch("enableAudioTranscription", !form.enableAudioTranscription)}
            >
              <span className="settings-toggle-dot" />
              Audio Transcription
            </button>
            <button
              type="button"
              className={`settings-toggle ${form.enableJudge ? "settings-toggle--on" : ""}`}
              onClick={() => patch("enableJudge", !form.enableJudge)}
            >
              <span className="settings-toggle-dot" />
              Judge
            </button>
            <button
              type="button"
              className={`settings-toggle ${form.enableQuestionGen ? "settings-toggle--on" : ""}`}
              onClick={() => patch("enableQuestionGen", !form.enableQuestionGen)}
            >
              <span className="settings-toggle-dot" />
              Question Gen
            </button>
            <button
              type="button"
              className={`settings-toggle ${form.enableChatbot ? "settings-toggle--on" : ""}`}
              onClick={() => patch("enableChatbot", !form.enableChatbot)}
            >
              <span className="settings-toggle-dot" />
              Chatbot
            </button>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-heading">
            <Info size={14} />
            <span>Version</span>
          </div>
          <div className="settings-version">
            <span>{buildName}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onShowWhatsNew();
              }}
            >
              What’s new
            </Button>
          </div>
          {updates.status && <UpdatePanel status={updates.status} onCheck={updates.check} />}
        </section>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
