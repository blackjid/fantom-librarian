/** Whether a key event belongs to a text field or other control that owns its keys. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  return (
    el.isContentEditable ||
    el.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=combobox]") !==
      null
  );
}

/** Whether a dialog, menu or list popup is open, so the keys are theirs. */
export function overlayOpen(): boolean {
  // The library list is itself a listbox that is always there; it is not a popup.
  return (
    document.querySelector(
      "[role=dialog], [role=alertdialog], [role=menu]:not([data-state=closed]), [role=listbox]:not([data-main-list])",
    ) !== null
  );
}

/** Whether a global shortcut may fire for this event. `typing` is left to the shortcut. */
export function shortcutFree(event: KeyboardEvent): boolean {
  return !event.defaultPrevented && !event.isComposing && !overlayOpen();
}
