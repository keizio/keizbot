import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The Tauri shell launches this server as a sidecar. Standalone output keeps
  // the bundled Node runtime free of dev dependencies.
  output: 'standalone',
  reactStrictMode: true,
  // node:sqlite and native Mastra internals must stay outside the bundler.
  serverExternalPackages: ['@mastra/core', '@mastra/schema-compat'],
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          // Web wallet popups need the opener relationship while they are open.
          { key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' },
        ],
      },
    ];
  },
};

export default nextConfig;
