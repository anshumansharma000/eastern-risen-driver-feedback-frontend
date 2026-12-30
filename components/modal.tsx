"use client";

import { type ReactNode, useEffect, useRef } from "react";

const focusableSelector = [
  "button", "a[href]", "summary", 'input:not([type="hidden"])', "select", "textarea", "[tabindex]",
].join(",");

function tabStops(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(focusableSelector)).filter(element =>
    element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[inert]") &&
    element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible"
  );
}

export function Modal({ children, onDismiss }: { children: ReactNode; onDismiss: () => void }) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef(onDismiss);
  useEffect(() => { dismissRef.current = onDismiss; }, [onDismiss]);

  useEffect(() => {
    const root = backdropRef.current;
    if (!root) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const isTop = () => Array.from(document.querySelectorAll(".dialog-backdrop")).at(-1) === root;

    function focusInside() {
      if (!root || !isTop()) return;
      const initial = root.querySelector<HTMLElement>('[autofocus], [tabindex="-1"]');
      if (initial?.getClientRects().length && !initial.matches(":disabled")) initial.focus();
      if (!root.contains(document.activeElement)) (tabStops(root)[0] ?? root).focus();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (!root || !isTop() || event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        dismissRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const stops = tabStops(root);
      const current = stops.findIndex(element => element === document.activeElement);
      if (current < 0 || (event.shiftKey ? current === 0 : current === stops.length - 1)) {
        event.preventDefault();
        (stops[event.shiftKey ? stops.length - 1 : 0] ?? root).focus();
      }
    }

    function handleFocus(event: FocusEvent) {
      if (root && !root.contains(event.target as Node)) focusInside();
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocus);
    const frame = requestAnimationFrame(focusInside);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocus);
      document.body.style.overflow = previousOverflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return <div ref={backdropRef} className="dialog-backdrop" role="presentation" tabIndex={-1} onMouseDown={event => {
    if (event.currentTarget === event.target) onDismiss();
  }}>{children}</div>;
}
