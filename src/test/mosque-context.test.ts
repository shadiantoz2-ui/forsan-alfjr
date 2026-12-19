import { describe, expect, it } from "vitest";
import {
  ALL_MOSQUES_ID,
  isAllMosquesId,
  resolveSpecificMosqueId,
  setActiveMosqueId,
  getActiveMosqueId,
} from "@/lib/mosque-context";

describe("mosque-context All Mosques helpers", () => {
  it("identifies the ALL_MOSQUES_ID sentinel accurately", () => {
    expect(isAllMosquesId(ALL_MOSQUES_ID)).toBe(true);
    expect(isAllMosquesId("mosque-1")).toBe(false);
    expect(isAllMosquesId("")).toBe(false);
    expect(isAllMosquesId(null)).toBe(false);
    expect(isAllMosquesId(undefined)).toBe(false);
  });

  it("returns null from resolveSpecificMosqueId when All Mosques or empty", () => {
    expect(resolveSpecificMosqueId(ALL_MOSQUES_ID)).toBeNull();
    expect(resolveSpecificMosqueId("")).toBeNull();
    expect(resolveSpecificMosqueId("   ")).toBeNull();
    expect(resolveSpecificMosqueId(null)).toBeNull();
    expect(resolveSpecificMosqueId(undefined)).toBeNull();
    expect(resolveSpecificMosqueId(" mosque-123 ")).toBe("mosque-123");
  });

  it("persists and clears ALL_MOSQUES_ID in memory state", () => {
    setActiveMosqueId(ALL_MOSQUES_ID);
    expect(getActiveMosqueId()).toBe(ALL_MOSQUES_ID);
    expect(isAllMosquesId(getActiveMosqueId())).toBe(true);
    expect(resolveSpecificMosqueId(getActiveMosqueId())).toBeNull();

    setActiveMosqueId("khansa");
    expect(getActiveMosqueId()).toBe("khansa");
    expect(resolveSpecificMosqueId(getActiveMosqueId())).toBe("khansa");

    setActiveMosqueId(null);
    expect(getActiveMosqueId()).toBeNull();
  });
});
