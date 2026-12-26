import { describe, expect, it } from "vitest";
import { nextTabIndex, tabPanelProps, tabProps } from "@/components/tabs";

describe("tab keyboard order", () => {
  it("moves with the arrow keys and wraps at both ends", () => {
    expect(nextTabIndex("ArrowRight", 0, 4)).toBe(1);
    expect(nextTabIndex("ArrowRight", 3, 4)).toBe(0);
    expect(nextTabIndex("ArrowLeft", 0, 4)).toBe(3);
    expect(nextTabIndex("Home", 2, 4)).toBe(0);
    expect(nextTabIndex("End", 0, 4)).toBe(3);
  });

  it("leaves every other key to the browser", () => {
    expect(nextTabIndex("Tab", 0, 4)).toBeNull();
    expect(nextTabIndex("1", 0, 4)).toBeNull();
    expect(nextTabIndex("ArrowRight", 0, 0)).toBeNull();
  });

  it("links the selected tab and its panel, and keeps one Tab stop", () => {
    const selected = tabProps("analysis", "shift", true);
    const other = tabProps("analysis", "utility", false);
    const panel = tabPanelProps("analysis", "shift");
    expect(panel["aria-labelledby"]).toBe(selected.id);
    expect(selected["aria-controls"]).toBe(panel.id);
    expect([selected.tabIndex, other.tabIndex]).toEqual([0, -1]);
  });
});
