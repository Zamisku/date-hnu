import { describe, expect, it } from 'vitest';
import {
  CleanupRegistry,
  RUN_ID,
  defaultPassword,
  uniqueEmail,
  uniqueLabel,
  uniqueStudentNo,
  uniqueUsername,
} from '../src/fixtures.js';

describe('self: fixtures & CleanupRegistry', () => {
  it('RUN_ID is a 6-character lowercase hex string', () => {
    expect(RUN_ID).toMatch(/^[0-9a-f]{6}$/);
  });

  it('uniqueUsername generates 50 unique DTO-valid usernames even with tricky prefixes', () => {
    const prefixes = ['user', 'very_long_prefix_exceeding_max_length_limit', 'a-b!@#', '___'];
    const generated = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const u = uniqueUsername(prefixes[i % prefixes.length]);
      expect(u).toMatch(/^[a-zA-Z0-9_]{3,32}$/);
      generated.add(u);
    }
    expect(generated.size).toBe(50);
  });

  it('uniqueStudentNo generates 50 unique alphanumeric student numbers', () => {
    const generated = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const sno = uniqueStudentNo();
      expect(sno).toMatch(/^[A-Za-z0-9]{4,32}$/);
      generated.add(sno);
    }
    expect(generated.size).toBe(50);
  });

  it('uniqueEmail, uniqueLabel, and defaultPassword produce valid formats', () => {
    const emails = new Set<string>();
    for (let i = 0; i < 10; i += 1) {
      const e = uniqueEmail('test');
      expect(e).toMatch(/^[a-zA-Z0-9_]{3,32}@e2e\.local$/);
      emails.add(e);
    }
    expect(emails.size).toBe(10);
    expect(uniqueLabel('proj')).toContain(RUN_ID);
    expect(defaultPassword()).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{8,}$/);
  });

  it('CleanupRegistry executes callbacks in LIFO order and clears itself', async () => {
    const order: number[] = [];
    const registry = new CleanupRegistry();
    registry.register(() => {
      order.push(1);
    });
    registry.register(async () => {
      await Promise.resolve();
      order.push(2);
    });
    registry.register(() => {
      order.push(3);
    });

    await registry.runAll();
    expect(order).toEqual([3, 2, 1]);

    // Second runAll should be a no-op since tasks were drained
    await registry.runAll();
    expect(order).toEqual([3, 2, 1]);
  });

  it('CleanupRegistry continues running earlier callbacks when a later callback throws', async () => {
    const ran: string[] = [];
    const warnSpy = () => {};
    const origWarn = console.warn;
    console.warn = warnSpy;

    try {
      const registry = new CleanupRegistry();
      registry.register(() => {
        ran.push('first');
      });
      registry.register(() => {
        ran.push('failing');
        throw new Error('simulated cleanup failure');
      });
      registry.register(() => {
        ran.push('last');
      });

      await registry.runAll();
      expect(ran).toEqual(['last', 'failing', 'first']);
    } finally {
      console.warn = origWarn;
    }
  });
});
