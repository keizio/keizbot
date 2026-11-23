'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Fingerprint,
  FolderTree,
  KeyRound,
  ListChecks,
  Loader2,
  ShieldCheck,
  TerminalSquare,
  Wallet,
} from 'lucide-react';
import { api } from '@/lib/client/api';
import { BotAvatar } from '@/lib/avatar';
import { KeizMark } from '@/components/app-shell';
import {
  deriveNearKey,
  fromB64,
  randomSeed,
  signNep413,
  storeUnlockedSeed,
  unwrapSeed,
  wrapSeed,
} from '@/lib/passkey/crypto';
import { authenticatePasskey, createPasskey, passkeysSupported } from '@/lib/passkey/client';

type Busy = 'signup' | 'passkey' | 'wallet' | 'dev' | null;

interface WalletAccount {
  accountId: string;
}

interface WalletLike {
  getAccounts: () => Promise<WalletAccount[]>;
  signMessage: (payload: {
    message: string;
    recipient: string;
    nonce: Uint8Array;
    signerId?: string;
  }) => Promise<{ signature: unknown; publicKey: unknown }>;
}

function normalizeSignature(value: unknown): string {
  if (typeof value === 'string') {
    if (/^[0-9a-f]{128}$/i.test(value)) {
      const bytes = new Uint8Array(value.match(/.{2}/g)!.map((byte) => parseInt(byte, 16)));
      return btoa(String.fromCharCode(...bytes));
    }
    return value;
  }
  if (value instanceof Uint8Array) return btoa(String.fromCharCode(...value));
  if (Array.isArray(value)) return btoa(String.fromCharCode(...Uint8Array.from(value as number[])));
  if (value && typeof value === 'object' && 'data' in value) {
    return normalizeSignature((value as { data: unknown }).data);
  }
  throw new Error('Wallet returned an unsupported signature format');
}

function normalizePublicKey(value: unknown): string {
  if (typeof value === 'string') return value;
  throw new Error('Wallet returned an unsupported public key format');
}

export default function LoginPage() {
  const router = useRouter();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState('');
  const [supported, setSupported] = useState(true);
  const [devLogin, setDevLogin] = useState(true);
  const [walletAvailable, setWalletAvailable] = useState(false);

  useEffect(() => {
    setSupported(passkeysSupported());
    void api<{ settings: { devLogin: boolean } }>('/api/settings')
      .then((result) => setDevLogin(result.settings.devLogin))
      .catch(() => undefined);
    void api<{ authenticated: boolean }>('/api/auth/session')
      .then((result) => {
        if (result.authenticated) router.replace('/');
      })
      .catch(() => undefined);
  }, [router]);

  const run = async (kind: Busy, task: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    try {
      await task();
      router.replace('/');
      router.refresh();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Sign-in failed';
      if (/cancel|denied|dismiss|abort/i.test(message)) setError('Sign-in was cancelled.');
      else setError(message);
    } finally {
      setBusy(null);
    }
  };

  const createAccount = () =>
    run('signup', async () => {
      const seed = randomSeed();
      const key = deriveNearKey(seed);
      const { options } = await api<{ options: Record<string, unknown> & { challenge: string } }>(
        '/api/auth/passkey/register/options',
        {
          method: 'POST',
          body: JSON.stringify({ accountId: key.accountId, nearPublicKey: key.nearPublicKey }),
        },
      );
      const { credential, credentialId, prfOutput } = await createPasskey(options);
      const wrappedSeed = await wrapSeed(seed, prfOutput, key.accountId, credentialId);
      const proof = signNep413({
        seed,
        message: `Link this passkey to ${key.accountId}`,
        recipient: window.location.origin,
      });
      await api('/api/auth/passkey/register/verify', {
        method: 'POST',
        body: JSON.stringify({
          accountId: key.accountId,
          nearPublicKey: key.nearPublicKey,
          challenge: options.challenge,
          credential,
          wrappedSeed,
          proof,
        }),
      });
      storeUnlockedSeed(seed, key.accountId);
    });

  const signInPasskey = () =>
    run('passkey', async () => {
      const { options } = await api<{ options: Record<string, unknown> & { challenge: string } }>(
        '/api/auth/passkey/login/options',
        { method: 'POST', body: '{}' },
      );
      const { credential, prfOutput } = await authenticatePasskey(options);
      const result = await api<{
        user: { accountId: string };
        wrappedSeed: { v: 1; nonce: string; ciphertext: string };
        credentialId: string;
      }>('/api/auth/passkey/login/verify', {
        method: 'POST',
        body: JSON.stringify({ challenge: options.challenge, credential }),
      });
      const seed = await unwrapSeed(
        result.wrappedSeed,
        prfOutput,
        result.user.accountId,
        result.credentialId,
      );
      storeUnlockedSeed(seed, result.user.accountId);
    });

  const signInWallet = () =>
    run('wallet', async () => {
      const challenge = await api<{ message: string; nonce: string; recipient: string }>(
        '/api/auth/wallet/challenge',
      );
      const { NearConnector } = await import('@hot-labs/near-connect');
      const connector = new NearConnector({
        network: (process.env.NEXT_PUBLIC_NEAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet') as never,
        features: { signMessage: true } as never,
        autoConnect: false,
        footerBranding: null,
      } as never);
      const wallet = (await connector.connect()) as unknown as WalletLike;
      setWalletAvailable(true);
      const accounts = await wallet.getAccounts();
      if (!accounts[0]?.accountId) throw new Error('The wallet returned no account');
      const accountId = accounts[0].accountId;
      const signed = await wallet.signMessage({
        message: challenge.message,
        recipient: challenge.recipient,
        nonce: fromB64(challenge.nonce),
        signerId: accountId,
      });
      await api('/api/auth/wallet/verify', {
        method: 'POST',
        body: JSON.stringify({
          accountId,
          publicKey: normalizePublicKey(signed.publicKey),
          signature: normalizeSignature(signed.signature),
          message: challenge.message,
          nonce: challenge.nonce,
          recipient: challenge.recipient,
        }),
      });
    });

  const devSignIn = () =>
    run('dev', async () => {
      await api('/api/auth/dev', { method: 'POST', body: '{}' });
    });

  return (
    <div className="relative z-10 flex min-h-screen w-full items-stretch overflow-y-auto bg-ink-900">
      <section className="relative hidden min-h-screen flex-1 flex-col justify-between overflow-hidden border-r border-line-soft p-8 lg:flex xl:p-12">
        <div className="flex items-center gap-2.5">
          <KeizMark size={24} />
          <span className="text-[14px] font-semibold tracking-[-0.02em] text-fog">keizbot</span>
          <span className="chip ml-1">local</span>
        </div>

        <div className="mx-auto flex w-full max-w-[500px] flex-col gap-4 py-10">
          <div>
            <p className="font-mono text-[11px] text-dim">local-first · NEAR AI · Tauri</p>
            <h1 className="mt-2 text-[25px] font-semibold leading-[1.14] tracking-[-0.035em] text-fog xl:text-[29px]">
              Local teammates.
              <br />
              One desk.
            </h1>
            <p className="mt-2 max-w-[420px] text-[12.5px] leading-relaxed text-muted">
              Every agent has a role, a workspace, a task board and a queue. Writes and
              commands wait for your approval.
            </p>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-ink-850">
            <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2">
              <span className="text-[12px] font-medium text-fog">Agents</span>
              <span className="text-[11px] text-dim">3 teammates · 1 working</span>
              <span className="chip chip-accent ml-auto">local</span>
            </div>
            <div className="p-1.5">
              {[
                { seed: 'keiz-chief-01', name: 'Keiz', role: 'Chief of staff', status: 'running' },
                { seed: 'patch-engineer-04', name: 'Patch', role: 'Software engineer', status: 'idle' },
                { seed: 'scout-research-06', name: 'Scout', role: 'Researcher', status: 'idle' },
              ].map((agent) => (
                <div key={agent.name} className="flex items-center gap-2 rounded-md px-1.5 py-1.5">
                  <BotAvatar seed={agent.seed} size={22} className="rounded-[5px]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11.5px] text-fog">{agent.name}</p>
                    <p className="truncate text-[11px] text-dim">{agent.role}</p>
                  </div>
                  <span className="flex items-center gap-1 text-[11px] text-dim">
                    <span
                      className={
                        agent.status === 'running'
                          ? 'status-dot status-running'
                          : 'status-dot status-idle'
                      }
                    />
                    {agent.status === 'running' ? 'working' : 'idle'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-ink-850 p-3">
            <div className="flex items-center gap-1.5 border-b border-line-soft pb-2">
              <BotAvatar seed="keiz-chief-01" size={18} className="rounded-[4px]" />
              <span className="text-[11.5px] font-medium text-fog">Keiz</span>
              <span className="text-[11px] text-ok">done</span>
              <span className="ml-auto font-mono text-[11px] text-dim">run_8f2c</span>
            </div>
            <div className="mt-2 space-y-1.5">
              <p className="ml-auto w-fit max-w-[86%] rounded-[12px] rounded-br-[4px] bg-accent/[0.12] px-2.5 py-1.5 text-[11.5px] leading-snug text-fog">
                Draft a launch checklist and put it on the board.
              </p>
              <p className="max-w-[92%] text-[11.5px] leading-relaxed text-muted">
                Added five tasks. The first write needs your approval.
              </p>
            </div>
            <div className="mt-2 flex items-center gap-1.5 rounded-md border border-warn/20 bg-warn/[0.05] px-2 py-1.5 text-[11px] text-warn">
              <ShieldCheck size={10} />
              approval · write notes/launch.md
              <span className="ml-auto rounded bg-fog px-1.5 py-0.5 text-[11px] font-medium text-ink-950">
                review
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-3">
            {[
              { icon: TerminalSquare, title: 'Terminal + files', text: 'tools jailed per bot' },
              { icon: ListChecks, title: 'Task board', text: 'state, blockers, approvals' },
              { icon: FolderTree, title: 'Own workspace', text: 'one directory per bot' },
              { icon: ShieldCheck, title: 'Approval gate', text: 'writes ask first' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex gap-2">
                  <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded border border-line bg-ink-950">
                    <Icon size={12} className="text-muted" />
                  </div>
                  <div>
                    <p className="text-[11.5px] font-medium text-fog">{item.title}</p>
                    <p className="text-[11px] leading-snug text-dim">{item.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="text-[11px] text-dim">
          Tauri, Next.js, Mastra and NEAR AI. Everything stays on this machine.
        </p>
      </section>

      <section className="flex min-h-screen w-full flex-col items-center justify-center p-5 lg:w-[440px] lg:border-l lg:border-line-soft lg:bg-ink-900 lg:p-8">
        <div className="w-full max-w-[350px]">
          <div className="mb-7 flex items-center gap-2.5 lg:hidden">
            <KeizMark />
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-fog">keizbot</span>
            <span className="chip ml-1">local</span>
          </div>

          <h2 className="text-[22px] font-semibold tracking-[-0.025em] text-fog">
            Sign in to keizbot
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Passkeys keep the NEAR key wrapped in the browser. Wallet sign-in proves
            ownership with NEP-413.
          </p>

          <div className="mt-6 space-y-2">
            <button
              type="button"
              onClick={signInPasskey}
              disabled={Boolean(busy) || !supported}
              className="btn btn-primary h-9 w-full"
            >
              {busy === 'passkey' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Fingerprint size={14} />
              )}
              Sign in with a passkey
              <ArrowRight size={13} className="ml-auto opacity-50" />
            </button>
            <button
              type="button"
              onClick={createAccount}
              disabled={Boolean(busy) || !supported}
              className="btn btn-ghost h-9 w-full"
            >
              {busy === 'signup' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <KeyRound size={14} />
              )}
              Create a passkey account
            </button>
            {!supported && (
              <p className="px-1 text-[11.5px] text-warn">
                This webview does not expose WebAuthn. Use a wallet or the local operator login.
              </p>
            )}
          </div>

          <div className="my-5 flex items-center gap-3">
            <span className="hairline flex-1" />
            <span className="text-[11px] text-dim">or</span>
            <span className="hairline flex-1" />
          </div>

          <button
            type="button"
            onClick={signInWallet}
            disabled={Boolean(busy)}
            className="btn btn-ghost h-9 w-full"
          >
            {busy === 'wallet' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Wallet size={14} />
            )}
            Connect a NEAR wallet
          </button>
          {walletAvailable && (
            <p className="mt-2 text-center text-[11.5px] text-dim">
              Wallet popups work in the browser; the packaged app opens them externally.
            </p>
          )}

          {devLogin && (
            <>
              <div className="my-5 flex items-center gap-3">
                <span className="hairline flex-1" />
                <span className="text-[11px] text-dim">local dev</span>
                <span className="hairline flex-1" />
              </div>
              <button
                type="button"
                onClick={devSignIn}
                disabled={Boolean(busy)}
                className="btn btn-soft h-9 w-full"
              >
                {busy === 'dev' ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <TerminalSquare size={14} />
                )}
                Continue as local operator
              </button>
            </>
          )}

          {error && (
            <div className="mt-4 rounded-md border border-danger/30 bg-danger/[0.08] px-3 py-2.5 text-[11.5px] leading-relaxed text-danger">
              {error}
            </div>
          )}

          <div className="mt-7 flex items-start gap-2 rounded-md border border-line-soft bg-ink-950 px-3 py-2.5">
            <ShieldCheck size={12} className="mt-0.5 shrink-0 text-ok" />
            <p className="text-[11px] leading-relaxed text-dim">
              The PRF output never reaches the server. Only an AES-GCM wrap of the 32-byte
              ed25519 seed is stored, and only your authenticator can unlock it.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
