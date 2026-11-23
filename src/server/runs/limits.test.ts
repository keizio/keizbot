import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUN_TIMEOUT_MS,
  MAX_RUN_TIMEOUT_MS,
  MIN_RUN_TIMEOUT_MS,
  runTimeoutMs,
  startDeadline,
  timeoutMessage,
} from './limits';

describe('runTimeoutMs', () => {
  it('defaults when unset or invalid', () => {
    expect(runTimeoutMs(undefined)).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(runTimeoutMs('')).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(runTimeoutMs('soon')).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(runTimeoutMs('-5')).toBe(DEFAULT_RUN_TIMEOUT_MS);
  });

  it('clamps a typo to the safe range', () => {
    expect(runTimeoutMs('1')).toBe(MIN_RUN_TIMEOUT_MS);
    expect(runTimeoutMs(String(24 * 60 * 60_000))).toBe(MAX_RUN_TIMEOUT_MS);
  });

  it('accepts an operator value', () => {
    expect(runTimeoutMs('300000')).toBe(300_000);
  });
});

describe('timeoutMessage', () => {
  it('names minutes and the setting', () => {
    expect(timeoutMessage(15 * 60_000)).toContain('15 minutes');
    expect(timeoutMessage(15 * 60_000)).toContain('KEIZBOT_RUN_TIMEOUT_MS');
    expect(timeoutMessage(60_000)).toContain('1 minute');
  });
});

describe('startDeadline', () => {
  it('fires once and reports the timeout', async () => {
    let fired = 0;
    const deadline = startDeadline(10, () => {
      fired += 1;
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fired).toBe(1);
    expect(deadline.timedOut).toBe(true);
    deadline.clear();
  });

  it('does not fire after clear', async () => {
    let fired = 0;
    const deadline = startDeadline(10, () => {
      fired += 1;
    });
    deadline.clear();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fired).toBe(0);
    expect(deadline.timedOut).toBe(false);
  });
});
