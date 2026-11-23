/**
 * Deterministic SVG avatars. Every bot stores only an `avatarSeed`; the drawing is
 * derived from it. Nothing here is user-supplied markup, so there is no SVG
 * injection surface. Keep it that way. This module is intentionally server-safe:
 * the API route calls `newAvatarSeed()`.
 */

const PALETTES = [
  { bg: ['#1a1110', '#2a1713'], shell: '#ff8a66', face: '#1a0d08', accent: '#ffd2c2', ink: '#1a0d08' },
  { bg: ['#1a150d', '#2a2110'], shell: '#e8c37a', face: '#1a1206', accent: '#f6e2b0', ink: '#1a1206' },
  { bg: ['#101710', '#1a2418'], shell: '#a8c9a4', face: '#0a140c', accent: '#d6e8d2', ink: '#0a140c' },
  { bg: ['#0e131c', '#151f2e'], shell: '#8fb4e8', face: '#070d16', accent: '#c9dcf7', ink: '#070d16' },
  { bg: ['#191216', '#291a20'], shell: '#d8a6b0', face: '#170b10', accent: '#f2d3d8', ink: '#170b10' },
  { bg: ['#141311', '#221f1a'], shell: '#e8e1d2', face: '#12100c', accent: '#fff8ea', ink: '#12100c' },
] as const;

function hashSeed(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface AvatarSpec {
  palette: (typeof PALETTES)[number];
  body: number;
  eyes: number;
  mouth: number;
  accessory: number;
  pattern: number;
  tilt: number;
}

export function avatarSpec(seed: string): AvatarSpec {
  const rand = hashSeed(seed || 'keizbot');
  const pick = (n: number) => Math.floor(rand() * n);
  return {
    palette: PALETTES[pick(PALETTES.length)],
    body: pick(4),
    eyes: pick(4),
    mouth: pick(3),
    accessory: pick(5),
    pattern: pick(3),
    tilt: Math.round((rand() * 14 - 7) * 10) / 10,
  };
}

function Body({ shape, fill }: { shape: number; fill: string }) {
  if (shape === 0) return <rect x="22" y="24" width="56" height="56" rx="20" fill={fill} />;
  if (shape === 1) return <circle cx="50" cy="52" r="28" fill={fill} />;
  if (shape === 2) {
    return <path d="M50 20c18 0 31 12 31 30 0 17-13 30-31 30S19 67 19 50c0-18 13-30 31-30Z" fill={fill} />;
  }
  return <path d="M27 30c0-8 6-14 14-14h18c8 0 14 6 14 14v22c0 14-10 24-23 24S27 66 27 52V30Z" fill={fill} />;
}

function Accessory({ kind, accent, ink }: { kind: number; accent: string; ink: string }) {
  if (kind === 0) {
    return (
      <g>
        <line x1="50" y1="29" x2="50" y2="14" stroke={accent} strokeWidth="3" strokeLinecap="round" />
        <circle cx="50" cy="12" r="4" fill={accent} />
      </g>
    );
  }
  if (kind === 1) {
    return <ellipse cx="50" cy="22" rx="22" ry="5" fill="none" stroke={accent} strokeWidth="2.5" opacity="0.9" />;
  }
  if (kind === 2) {
    return (
      <g fill={accent}>
        <circle cx="17" cy="50" r="6" />
        <circle cx="83" cy="50" r="6" />
      </g>
    );
  }
  if (kind === 3) {
    return <path d="M50 22c8 0 14 4 16 10H34c2-6 8-10 16-10Z" fill={accent} opacity="0.9" />;
  }
  return <circle cx="50" cy="50" r="33" fill="none" stroke={ink} strokeWidth="1.5" opacity="0.25" />;
}

function Eyes({ kind, ink, accent }: { kind: number; ink: string; accent: string }) {
  if (kind === 0) {
    return (
      <g fill={ink}>
        <circle cx="39" cy="48" r="4.2" />
        <circle cx="61" cy="48" r="4.2" />
      </g>
    );
  }
  if (kind === 1) {
    return (
      <g>
        <rect x="31" y="43" width="38" height="11" rx="5.5" fill={ink} />
        <circle cx="40" cy="48.5" r="2.2" fill={accent} />
        <circle cx="60" cy="48.5" r="2.2" fill={accent} />
      </g>
    );
  }
  if (kind === 2) {
    return (
      <g fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round">
        <circle cx="39" cy="48" r="5" />
        <circle cx="61" cy="48" r="5" />
        <circle cx="39" cy="48" r="1.4" fill={ink} />
        <circle cx="61" cy="48" r="1.4" fill={ink} />
      </g>
    );
  }
  return (
    <g fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round">
      <path d="M34 49c3-4 7-4 10 0" />
      <path d="M56 49c3-4 7-4 10 0" />
    </g>
  );
}

function Mouth({ kind, ink }: { kind: number; ink: string }) {
  if (kind === 0) return <path d="M44 62c2 3 10 3 12 0" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />;
  if (kind === 1) return <rect x="43" y="60" width="14" height="4" rx="2" fill={ink} />;
  return <circle cx="50" cy="63" r="2.6" fill={ink} />;
}

function Pattern({ kind, accent }: { kind: number; accent: string }) {
  if (kind === 0) {
    return (
      <g fill={accent} opacity="0.18">
        <circle cx="20" cy="20" r="2" />
        <circle cx="32" cy="14" r="1.5" />
        <circle cx="78" cy="22" r="2" />
        <circle cx="84" cy="34" r="1.4" />
        <circle cx="16" cy="70" r="1.6" />
        <circle cx="86" cy="72" r="2.2" />
      </g>
    );
  }
  if (kind === 1) {
    return (
      <g stroke={accent} strokeWidth="1" opacity="0.16">
        <path d="M8 82c16-10 30-10 46 0s30 10 46 0" fill="none" />
        <path d="M8 90c16-10 30-10 46 0s30 10 46 0" fill="none" />
      </g>
    );
  }
  return <circle cx="50" cy="50" r="42" fill="none" stroke={accent} strokeWidth="1" opacity="0.14" />;
}

export function BotAvatar({
  seed,
  size = 56,
  className,
}: {
  seed: string;
  size?: number;
  className?: string;
}) {
  const spec = avatarSpec(seed);
  const { palette } = spec;
  const gradientId = `av-${seed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'bot'}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={className}
      role="img"
      aria-label="Bot avatar"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.bg[0]} />
          <stop offset="100%" stopColor={palette.bg[1]} />
        </linearGradient>
        <radialGradient id={`${gradientId}-gloss`} cx="0.3" cy="0.2" r="0.8">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="100" height="100" rx="24" fill={`url(#${gradientId})`} />
      <Pattern kind={spec.pattern} accent={palette.accent} />
      <g transform={`rotate(${spec.tilt} 50 52)`}>
        <Accessory kind={spec.accessory} accent={palette.accent} ink={palette.ink} />
        <Body shape={spec.body} fill={palette.shell} />
        <ellipse cx="50" cy="42" rx="24" ry="16" fill={`url(#${gradientId}-gloss)`} />
        <Eyes kind={spec.eyes} ink={palette.face} accent={palette.accent} />
        <Mouth kind={spec.mouth} ink={palette.face} />
      </g>
    </svg>
  );
}

export function newAvatarSeed(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}
