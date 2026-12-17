/**
 * A gate for the Enter key that confirms a write. A held Enter (key repeat) and
 * a second Enter right after the confirm step showed do not confirm. A click
 * on the button does not go through the gate.
 */
export const CONFIRM_DELAY_MS = 400;

export interface ConfirmGate {
  /** Call when the confirm step shows. */
  arm(): void;
  /** True if this key event can confirm. */
  allows(e: { repeat?: boolean }): boolean;
}

export function confirmGate(now: () => number = Date.now): ConfirmGate {
  let since = now();
  return {
    arm() {
      since = now();
    },
    allows(e) {
      return !e.repeat && now() - since >= CONFIRM_DELAY_MS;
    },
  };
}
