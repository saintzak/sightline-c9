import type { KeyboardEvent } from "react";

/** Attributes of one tab. Only the selected tab is a Tab stop; arrow keys reach the others. */
export function tabProps(group: string, id: string, isSelected: boolean) {
  return {
    role: "tab" as const,
    id: `${group}-tab-${id}`,
    "aria-selected": isSelected,
    "aria-controls": `${group}-panel`,
    tabIndex: isSelected ? 0 : -1,
  };
}

/** Attributes of the panel that shows the selected tab. */
export function tabPanelProps(group: string, selectedId: string) {
  return {
    role: "tabpanel" as const,
    id: `${group}-panel`,
    "aria-labelledby": `${group}-tab-${selectedId}`,
  };
}

/** Index an arrow, Home or End key moves to, wrapping at both ends. Null for any other key. */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Key handler for the element with role="tablist": moves the focus and selects that tab. */
export function handleTabKeys(e: KeyboardEvent<HTMLElement>) {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]:not(:disabled)")];
  const current = tabs.findIndex((tab) => tab === document.activeElement);
  const next = current === -1 ? null : nextTabIndex(e.key, current, tabs.length);
  if (next === null) return;
  e.preventDefault();
  tabs[next]!.focus();
  tabs[next]!.click();
}
