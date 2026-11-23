import { describe, expect, it } from 'vitest';
import { forbiddenOrigin } from './http';

function request(origin?: string): Request {
  return new Request('http://localhost:43117/api/auth/logout', {
    method: 'POST',
    headers: origin ? { origin } : {},
  });
}

describe('forbiddenOrigin', () => {
  it('allows a request with no Origin header', () => {
    expect(forbiddenOrigin(request())).toBeNull();
  });

  it('allows the app origin on localhost', () => {
    expect(forbiddenOrigin(request('http://localhost:43117'))).toBeNull();
  });

  it('allows 127.0.0.1 on the app port', () => {
    expect(forbiddenOrigin(request('http://127.0.0.1:43117'))).toBeNull();
  });

  it('ignores a trailing slash', () => {
    expect(forbiddenOrigin(request('http://localhost:43117/'))).toBeNull();
  });

  it('rejects a foreign origin', () => {
    const response = forbiddenOrigin(request('https://evil.example'));
    expect(response?.status).toBe(403);
  });

  it('rejects a look-alike origin on another port', () => {
    expect(forbiddenOrigin(request('http://localhost:3000'))?.status).toBe(403);
  });
});
