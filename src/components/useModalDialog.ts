import { useEffect, useRef } from "react";

const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]";

function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length > 0
  );
}

/**
 * Keyboard behaviour of a modal dialog: focus moves in, stays in, and goes back to the control that
 * opened it. Escape closes, and the page behind does not scroll. `fallbackFocusId` takes the focus
 * when that control is gone or a link opened the dialog. Put the ref on the element with role="dialog".
 */
export function useModalDialog(onClose: () => void, fallbackFocusId: string) {
  const ref = useRef<HTMLDivElement>(null);
  const latestOnClose = useRef(onClose);
  useEffect(() => {
    latestOnClose.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.focus();
    // Hiding the scrollbar must not widen the page behind the dialog.
    const page = document.documentElement;
    page.style.setProperty("--scrollbar-width", `${window.innerWidth - page.clientWidth}px`);
    page.classList.add("dialog-open");

    // On the document: a control that gets disabled while focused drops the focus out of the dialog.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        latestOnClose.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusableIn(dialog);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const isOutside = !dialog.contains(active);
      if (e.shiftKey && (isOutside || active === first || active === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (isOutside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      page.classList.remove("dialog-open");
      const target =
        opener instanceof HTMLElement &&
        opener !== document.body &&
        opener.isConnected &&
        !opener.closest("[inert]")
          ? opener
          : document.getElementById(fallbackFocusId);
      target?.focus({ preventScroll: true });
    };
  }, [fallbackFocusId]);

  return ref;
}
