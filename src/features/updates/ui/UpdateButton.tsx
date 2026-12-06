import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { UpdateStatus } from "../../../entities/updates/model/types";
import { Button } from "../../../shared/components/ui/button";
import { UpdatePanel } from "./UpdatePanel";

type UpdateButtonProps = {
  status: UpdateStatus | null;
  onCheck: () => void;
};

/** Beside Settings while a newer version is out; opens the popover with the step for this copy. */
export function UpdateButton({ status, onCheck }: UpdateButtonProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const offer = status?.offer ?? null;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!status || !offer) return null;

  return (
    <div className="update-anchor" ref={root}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen((value) => !value)}
        aria-label={`Version ${offer.version} is available`}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Download aria-hidden="true" size={14} />
        Update
      </Button>
      {open && (
        <div className="update-popover" role="dialog" aria-label="Update available">
          <h2>Update available</h2>
          <UpdatePanel status={status} onCheck={onCheck} />
        </div>
      )}
    </div>
  );
}
