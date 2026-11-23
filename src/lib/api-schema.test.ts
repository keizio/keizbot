import { describe, expect, it } from 'vitest';
import { baseUrlSchema } from './api-schema';

describe('baseUrlSchema', () => {
  it('accepts an empty value (the default)', () => {
    expect(baseUrlSchema.parse('')).toBe('');
  });

  it('accepts http and https endpoints, including loopback for Ollama', () => {
    expect(baseUrlSchema.parse('https://api.example.com/v1')).toBe('https://api.example.com/v1');
    expect(baseUrlSchema.parse('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1');
  });

  it('rejects embedded credentials, which would store a secret in the config', () => {
    expect(baseUrlSchema.safeParse('https://user:pass@api.example.com/v1').success).toBe(false);
    expect(baseUrlSchema.safeParse('https://token@api.example.com/v1').success).toBe(false);
  });

  it('rejects non-http schemes and junk', () => {
    expect(baseUrlSchema.safeParse('file:///etc/passwd').success).toBe(false);
    expect(baseUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(baseUrlSchema.safeParse('not a url').success).toBe(false);
  });
});
