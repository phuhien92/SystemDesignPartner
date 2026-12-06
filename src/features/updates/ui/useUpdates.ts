import { useCallback, useEffect, useState } from "react";
import type { UpdateStatus } from "../../../entities/updates/model/types";

/** The main process owns the check; this follows its status. Null until the first answer. */
export function useUpdates() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    let live = true;
    const api = window.updatesAPI;
    if (!api) return;
    const stop = api.onStatus((next) => {
      if (live) setStatus(next);
    });
    void api.status().then((first) => {
      if (live) setStatus((current) => current ?? first);
    });
    return () => {
      live = false;
      stop();
    };
  }, []);

  const check = useCallback(() => {
    void window.updatesAPI?.check();
  }, []);

  return { status, check };
}
