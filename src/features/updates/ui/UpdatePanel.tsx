import { useEffect, useState } from "react";
import type { UpdateStatus } from "../../../entities/updates/model/types";
import { Button } from "../../../shared/components/ui/button";
import { updateStep } from "../model/steps";

type UpdatePanelProps = {
  status: UpdateStatus;
  onCheck: () => void;
};

/** The same lines and step in the top bar popover and in Settings. */
export function UpdatePanel({ status, onCheck }: UpdatePanelProps) {
  const [copied, setCopied] = useState(false);
  const step = updateStep(status, Date.now());

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function copy(command: string) {
    void navigator.clipboard.writeText(command).then(() => setCopied(true));
  }

  const { primary } = step;
  return (
    <div className="update-panel">
      <p className="update-summary">
        {step.summary.before}
        {step.summary.linkText && status.offer && (
          <a href={status.offer.releasePage} target="_blank" rel="noreferrer">
            {step.summary.linkText}
          </a>
        )}
        {step.summary.after}
      </p>
      {step.instruction && <p className="update-summary">{step.instruction}</p>}
      {step.command && <pre className="update-command">{step.command}</pre>}
      {step.note && <p className="update-meta">{step.note}</p>}
      {step.installed && <p className="update-meta">{step.installed}</p>}
      <div className="update-actions">
        {step.checkLabel && (
          <Button variant="outline" size="sm" onClick={onCheck} disabled={step.checkDisabled}>
            {step.checkLabel}
          </Button>
        )}
        {primary?.kind === "copy" && (
          <Button size="sm" onClick={() => copy(primary.command)}>
            {copied ? "Copied" : primary.label}
          </Button>
        )}
        {primary?.kind === "download" && (
          <Button size="sm" asChild>
            <a href={primary.href} target="_blank" rel="noreferrer">
              {primary.label}
            </a>
          </Button>
        )}
        {primary?.kind === "retry" && (
          <Button size="sm" onClick={onCheck} disabled={step.checkDisabled}>
            {primary.label}
          </Button>
        )}
      </div>
    </div>
  );
}
