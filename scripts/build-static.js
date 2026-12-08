#!/usr/bin/env node
// Build-Time Static Optimization & Pre-Render Verification (v29)
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const requiredAssets = [
  'assets/theme-boot.js',
  'assets/app.css',
  'assets/app.js',
  'assets/pn-studio.js',
  'assets/ai-assistant.js',
  'assets/rum.js',
  'assets/qrcode.min.js',
  'assets/fonts/plus-jakarta-sans.woff2',
  'assets/fonts/bebas-neue-400.woff2',
  'assets/fonts/noto-sans-telugu-400.woff2',
  'icon-192.avif',
  'icon-192.webp',
  'icon-512.avif',
  'icon-512.webp'
];

for (const rel of requiredAssets) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    console.error('[BUILD_ERROR] Missing static asset:', rel);
    process.exit(1);
  }
  if (rel.endsWith('.js')) {
    new vm.Script(fs.readFileSync(full, 'utf8'), { filename: rel });
  }
}

const idxPath = path.join(ROOT, 'index.html');
let html = fs.readFileSync(idxPath, 'utf8');
if (!html.includes('nf-skeleton-grid') || !html.includes('application/ld+json')) {
  console.error('[BUILD_ERROR] index.html missing pre-rendered SSR/skeleton shell or JSON-LD');
  process.exit(1);
}

console.log(`[BUILD_OK] Pre-rendered landing shell + ${requiredAssets.length} self-hosted CDN assets verified for v29.`);
