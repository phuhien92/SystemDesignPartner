// Intent source: SYST-165 (captain: "Allow to adjust font size. The default one is too small") — Size steps through
// 100, 110, 125 and 150 percent with the keys, stops at both ends, reads a bad stored value as 100, and a save from
// the settings form never changes the size the main process stored.
import { describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/entities/settings/model/types";
import { keepStoredSize, normalizeSize, stepSize } from "../../src/entities/settings/model/size";

describe("Size steps", () => {
  it("steps up through 110, 125 and 150, and stops at 150", () => {
    expect(stepSize(100, 1)).toBe(110);
    expect(stepSize(110, 1)).toBe(125);
    expect(stepSize(125, 1)).toBe(150);
    expect(stepSize(150, 1)).toBe(150);
  });

  it("steps down to 100 and stops there", () => {
    expect(stepSize(150, -1)).toBe(125);
    expect(stepSize(125, -1)).toBe(110);
    expect(stepSize(110, -1)).toBe(100);
    expect(stepSize(100, -1)).toBe(100);
  });
});

describe("Size from settings.json", () => {
  it("keeps the four sizes", () => {
    for (const size of [100, 110, 125, 150]) expect(normalizeSize(size)).toBe(size);
  });

  it("reads a missing or invalid value as 100", () => {
    for (const bad of [undefined, null, 90, 200, "125", NaN, {}]) expect(normalizeSize(bad)).toBe(100);
  });

  it("defaults to 100 percent", () => {
    expect(defaultSettings.size).toBe(100);
  });
});

describe("Saving the settings form", () => {
  it("keeps the stored size, not the form's older copy", () => {
    const form = { ...defaultSettings, size: 100 as const, openRouterApiKey: "sk-or-new" };
    const saved = keepStoredSize(form, 150);
    expect(saved.size).toBe(150);
    expect(saved.openRouterApiKey).toBe("sk-or-new");
  });
});
