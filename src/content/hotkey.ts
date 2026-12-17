/** True for Ctrl+K (Windows/Linux) or Cmd+K (macOS), with no other modifiers. */
export function isPaletteHotkey(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== 'k' || e.shiftKey || e.altKey) return false;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}
