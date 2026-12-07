import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Settings } from "../../entities/settings";
import { defaultSettings, loadSettings, saveSettings } from "../../entities/settings";

type SettingsContextValue = {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
};

const SettingsContext = createContext<SettingsContextValue>({
  settings: defaultSettings,
  updateSettings: () => {},
});

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings>(defaultSettings);

  useEffect(() => {
    void loadSettings().then((loaded) => {
      setSettings(loaded);
    });
  }, []);

  // The main process changes Size from the keys and the View menu; this keeps the form's copy current without a save.
  useEffect(
    () => window.windowAPI?.onSizeChanged((size) => setSettings((current) => ({ ...current, size }))),
    [],
  );

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      void saveSettings(next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ settings, updateSettings }), [settings, updateSettings]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  return useContext(SettingsContext);
}
