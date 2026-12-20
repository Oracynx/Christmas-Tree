#!/usr/bin/env node
// Production launcher: `npm start` defaults to NODE_ENV=production.
// Use `npm run dev` for local development, or set NODE_ENV explicitly.
process.env.NODE_ENV ||= 'production';
await import('../apps/server/dist/index.js');
