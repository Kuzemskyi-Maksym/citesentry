import type { NextConfig } from 'next';

const config: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ['@citation-js/core', '@citation-js/plugin-csl', '@retorquere/bibtex-parser'],
  outputFileTracingIncludes: { '/api/**': ['./node_modules/@retorquere/bibtex-parser/dist/**'] },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};
export default config;
