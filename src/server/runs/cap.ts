/**
 * Daily token ceiling for unattended work. One wording, shared by the refusal
 * the manager throws and the failure it records, so the operator can search for
 * the same sentence in both places.
 */
export const DAILY_CAP_MESSAGE = 'Daily token cap reached. Raise the cap or wait until tomorrow.';

/** `0` means the cap is off. A cap is reached at the boundary, not above it. */
export function capReached(cap: number, usedTokens: number): boolean {
  return cap > 0 && usedTokens >= cap;
}
