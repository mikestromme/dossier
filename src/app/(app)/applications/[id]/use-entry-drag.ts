"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** Where a dragged entry would land: a line across the page, in the window's own coordinates. */
export type DropLine = { top: number; left: number; width: number };

const frameOf = (unitId: string) => document.querySelector<HTMLElement>(`[data-unit="${CSS.escape(unitId)}"]`);

/**
 * Dragging an entry of a tailored resume to another place in its section
 * (E36-6). The page is laid out on sheets and scaled, so nothing is moved
 * while dragging: a line shows where the entry would land, among the entries
 * of its section, and letting go there moves it. Escape, or letting go where
 * it already is, changes nothing.
 */
export function useEntryDrag(onDrop: (unitId: string, before: string | null) => void) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [line, setLine] = useState<DropLine | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  /** For the handle's onPointerDown: `siblings` are the units of the entry's section, in order, itself included. */
  const start = useCallback(
    (unitId: string, siblings: readonly string[]) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || siblings.length < 2) return;
      event.preventDefault();
      /** The place the pointer is at: before `siblings[index]`, or after the last one. */
      const placeAt = (y: number) => {
        const rects = siblings.map((id) => frameOf(id)?.getBoundingClientRect() ?? null);
        const found = rects.findIndex((rect) => rect !== null && y < rect.top + rect.height / 2);
        const index = found < 0 ? siblings.length : found;
        const rect = rects[Math.min(index, siblings.length - 1)];
        return { index, line: rect && { top: (index < siblings.length ? rect.top : rect.bottom) - 1, left: rect.left, width: rect.width } };
      };
      let place = placeAt(event.clientY);
      const move = (moved: PointerEvent) => {
        place = placeAt(moved.clientY);
        setLine(place.line);
      };
      const end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", drop);
        window.removeEventListener("pointercancel", end);
        window.removeEventListener("keydown", cancel);
        stop.current = null;
        delete document.body.dataset.draggingEntry;
        setDragging(null);
        setLine(null);
      };
      const drop = () => {
        end();
        const before = siblings[place.index] ?? null;
        // Before itself or the entry after it is where it already is.
        const at = siblings.indexOf(unitId);
        if (before !== unitId && before !== (siblings[at + 1] ?? null)) onDrop(unitId, before);
      };
      const cancel = (key: KeyboardEvent) => {
        if (key.key === "Escape") end();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", drop);
      window.addEventListener("pointercancel", end);
      window.addEventListener("keydown", cancel);
      stop.current = end;
      // The page knows, so only the dragged entry keeps its toolbar (unit-frame.module.css).
      document.body.dataset.draggingEntry = "";
      setDragging(unitId);
      setLine(place.line);
    },
    [onDrop],
  );

  return { dragging, line, start };
}
