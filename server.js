// Local Development & Preview Server for Gangaya Finance
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const zlib = require('zlib');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.resolve(__dirname);
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const PUBLIC_FILES = new Set([
  '/index.html',
  '/redirect.html',
  '/manifest.json',
  '/sw.js',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/favicon.svg',
  '/favicon.ico',
  '/icon-192.png',
  '/icon-192.webp',
  '/icon-192.avif',
  '/icon-512.png',
  '/icon-512.webp',
  '/icon-512.avif',
  '/GangayaFinance.apk'
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.apk': 'application/vnd.android.package-archive'
};

function sendCompressed(req, res, rawBuf, ext) {
  const compressible = new Set(['.html', '.js', '.json', '.css', '.txt', '.xml', '.svg']);
  if (!compressible.has(ext) || rawBuf.length < 512) {
    return res.end(rawBuf);
  }
  const ae = String((req.headers && req.headers['accept-encoding']) || '');
  res.setHeader('Vary', 'Accept-Encoding');
  if (/\bbr\b/i.test(ae)) {
    res.setHeader('Content-Encoding', 'br');
    return res.end(zlib.brotliCompressSync(rawBuf));
  }
  if (/\bgzip\b/i.test(ae)) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(zlib.gzipSync(rawBuf));
  }
  return res.end(rawBuf);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      if (req.headers['content-type']?.includes('application/json')) {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch (e) {
          reject(new Error('Invalid JSON'));
        }
      } else {
        resolve(body);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);
  let pathname = parsedUrl.pathname || '/';

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    return res.end();
  }

  if (pathname === '/.well-known/assetlinks.json') {
    pathname = '/api/assetlinks';
  }

  if (pathname.startsWith('/api/')) {
    const apiName = pathname.slice(5).split('?')[0];
    if (!/^[a-zA-Z0-9_-]+$/.test(apiName)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Invalid API endpoint name' }));
    }
    const apiFile = path.resolve(PUBLIC_DIR, 'api', `${apiName}.js`);
    if (!apiFile.startsWith(path.resolve(PUBLIC_DIR, 'api') + path.sep) || !fs.existsSync(apiFile)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Endpoint not found' }));
    }

    try {
      const handler = require(apiFile);
      req.query = parsedUrl.query;
      req.body = await parseBody(req);

      const resHelper = {
        setHeader: (k, v) => res.setHeader(k, v),
        getHeader: (k) => res.getHeader(k),
        get headersSent() { return res.headersSent; },
        flushHeaders: () => { if (typeof res.flushHeaders === 'function') res.flushHeaders(); },
        write: (chunk) => res.write(chunk),
        status: (code) => {
          res.statusCode = code;
          return resHelper;
        },
        json: (data) => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          sendCompressed(req, res, Buffer.from(JSON.stringify(data), 'utf8'), '.json');
        },
        send: (data) => {
          if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
          const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), 'utf8');
          sendCompressed(req, res, buf, '.html');
        },
        end: (data) => res.end(data)
      };

      return await handler(req, resHelper);
    } catch (err) {
      res.statusCode = err.message === 'Payload too large' ? 413 : (err.message === 'Invalid JSON' ? 400 : 500);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: false, error: res.statusCode === 500 ? 'Internal server error' : err.message }));
    }
  }

  if (pathname === '/') {
    pathname = '/index.html';
  }

  if (pathname.startsWith('/assets/') || PUBLIC_FILES.has(pathname)) {
    const filePath = path.resolve(PUBLIC_DIR, pathname.slice(1));
    if (filePath.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      if (pathname.startsWith('/assets/') || /\.(webp|avif|png|svg|ico)$/i.test(pathname)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate, max-age=0');
      }
      const raw = fs.readFileSync(filePath);
      return sendCompressed(req, res, raw, ext);
    }
  }

  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, must-revalidate, max-age=0');
  sendCompressed(req, res, fs.readFileSync(indexPath), '.html');
});

if (process.env.ENABLE_CLUSTER === '1') {
  const cluster = require('cluster');
  const os = require('os');
  if (cluster.isPrimary) {
    const workers = Math.min(4, Math.max(2, (os.cpus() || []).length || 2));
    for (let i = 0; i < workers; i += 1) cluster.fork();
    cluster.on('exit', () => cluster.fork());
  } else {
    server.listen(PORT, () => {
      console.log(`Gangaya Finance worker #${process.pid} live on http://localhost:${PORT}`);
    });
  }
} else {
  server.listen(PORT, () => {
    console.log(`Gangaya Finance server live on http://localhost:${PORT}`);
  });
}
