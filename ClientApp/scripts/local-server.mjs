#!/usr/bin/env node
/**
 * Runs the whole app on your computer the way Vercel runs it: the built React app (dist/) plus the
 * API function (api/index.js) on one address. Useful for trying changes and for the end-to-end tests.
 *
 *   npm run build:vercel
 *   MONGODB_URI="mongodb+srv://..." npm run serve      (PowerShell: $env:MONGODB_URI = "..."; npm run serve)
 *
 * PORT (default 3000) and MONGODB_DB (default PartyPlotBooking) are optional.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from '../api/index.js';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

if (!existsSync(join(root, 'index.html'))) {
  console.error('dist/ not found: run "npm run build:vercel" first.');
  process.exit(1);
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    void handler(req, res);
    return;
  }
  // Static file, or index.html for app routes (like the vercel.json fallback).
  const file = normalize(join(root, decodeURIComponent(url.pathname)));
  const path = file.startsWith(root) && existsSync(file) && statSync(file).isFile() ? file : join(root, 'index.html');
  res.setHeader('Content-Type', types[/** @type {keyof typeof types} */ (extname(path))] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', path.includes(`${join(root, 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
  createReadStream(path).pipe(res);
}).listen(port, () => console.log(`Party Plot Booking: http://localhost:${port}`));
