export interface WebAuthnConfig {
  rpId: string;
  rpName: string;
  origins: string[];
}

export function appPort(): number {
  return Number(process.env.KEIZBOT_PORT || 43117);
}

export function appOrigin(): string {
  const configured = process.env.WEBAUTHN_ORIGINS?.split(',')[0]?.trim();
  return (configured || `http://localhost:${appPort()}`).replace(/\/$/, '');
}

/**
 * Passkeys are bound to the RP ID forever. The desktop webview loads
 * http://localhost:<port>, so the RP ID must be `localhost` (an IP address is
 * not a valid RP ID and `tauri://localhost` is not a secure origin).
 */
export function webauthnConfig(): WebAuthnConfig {
  const rpId = process.env.WEBAUTHN_RP_ID || 'localhost';
  const origins = (process.env.WEBAUTHN_ORIGINS || `http://localhost:${appPort()}`)
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return {
    rpId,
    rpName: process.env.WEBAUTHN_RP_NAME || 'keizbot',
    origins,
  };
}

export function assertOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const allowed = new Set([
    ...webauthnConfig().origins,
    `http://127.0.0.1:${appPort()}`,
    `http://localhost:${appPort()}`,
  ]);
  return allowed.has(origin.replace(/\/$/, ''));
}

export function devLoginEnabled(): boolean {
  return process.env.KEIZBOT_DEV_LOGIN !== '0';
}
