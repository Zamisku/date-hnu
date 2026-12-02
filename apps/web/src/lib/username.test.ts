import { describe, expect, it } from 'vitest';
import { USERNAME_RULE } from './username';

describe('USERNAME_RULE', () => {
  it('accepts 3–32 letters, digits, underscore, or CJK characters, counting Unicode characters', () => {
    expect(USERNAME_RULE.test('林毅晨')).toBe(true);
    expect(USERNAME_RULE.test('user_01')).toBe(true);
    expect(USERNAME_RULE.test('张三_01')).toBe(true);
    expect(USERNAME_RULE.test('林'.repeat(32))).toBe(true);
  });

  it('rejects too-short, too-long, or disallowed characters', () => {
    expect(USERNAME_RULE.test('林林')).toBe(false);
    expect(USERNAME_RULE.test('ab')).toBe(false);
    expect(USERNAME_RULE.test('林'.repeat(33))).toBe(false);
    expect(USERNAME_RULE.test('bad-name')).toBe(false);
    expect(USERNAME_RULE.test('name space')).toBe(false);
  });
});
