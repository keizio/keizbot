import { NextResponse } from 'next/server';
import { appOrigin } from './auth/config';

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function error(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export function unauthorized(): NextResponse {
  return error('Sign in to continue', 401);
}

export function forbiddenOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  const expected = new Set([appOrigin(), `http://localhost:${process.env.KEIZBOT_PORT || 43117}`, `http://127.0.0.1:${process.env.KEIZBOT_PORT || 43117}`]);
  if (!expected.has(origin.replace(/\/$/, ''))) {
    return error('Origin not allowed', 403);
  }
  return null;
}

export function sseHeaders(): Record<string, string> {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
}

export function sseFrame(event: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

export function friendlyAgentError(raw: unknown): string {
  const message = raw instanceof Error ? raw.message : String(raw);
  if (/401|unauthorized|api key|invalid_api_key/i.test(message)) {
    return 'The model provider rejected the request. Check the API key in Settings, or switch this bot to the offline provider.';
  }
  if (/ENOTFOUND|ECONNREFUSED|fetch failed/i.test(message)) {
    return `Could not reach the model provider. Check the base URL and your network. (${message.slice(0, 160)})`;
  }
  if (/404|model.*not found/i.test(message)) {
    return `The provider does not recognise this model id. Check the model name in the bot settings. (${message.slice(0, 160)})`;
  }
  return message;
}
