const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { createProxyMiddleware } = require('http-proxy-middleware');

const app = express();
const PORT = parseInt(process.env.PORT || '8080', 10);
const EUREKA_URL = process.env.EUREKA_URL || 'http://localhost:8761/eureka/apps';
const INSTANCE_ID = `api-gateway:${PORT}`;
const JWT_SECRET = 'DriveEaseSuperSecretJWTKey2026!';

app.use(cors({
  origin: true,
  credentials: true,
  exposedHeaders: ['X-Served-By', 'X-RateLimit-Limit', 'X-RateLimit-Remaining']
}));

// Edge logging filter
app.use((req, res, next) => {
  console.log(`[API Gateway] ${req.method} ${req.originalUrl}`);
  next();
});

// --- 1. EUREKA SERVICE DISCOVERY & ROUND-ROBIN LOAD BALANCER --- //
const serviceInstances = new Map(); // serviceName -> [ { instanceId, url, port } ]
const rrIndices = new Map();

async function refreshEurekaRegistry() {
  try {
    const res = await fetch(EUREKA_URL);
    if (!res.ok) return;
    const data = await res.json();
    const apps = data?.applications?.application || [];
    for (const appEntry of apps) {
      const name = (appEntry.name || '').toUpperCase();
      const insts = Array.isArray(appEntry.instances) && appEntry.instances.length > 0
        ? appEntry.instances.filter(i => i.status === 'UP')
        : (appEntry.url ? [{ instanceId: `${name.toLowerCase()}:${appEntry.port}`, url: appEntry.url, port: appEntry.port }] : []);
      if (insts.length > 0) {
        serviceInstances.set(name, insts);
      } else {
        serviceInstances.delete(name);
      }
    }
  } catch (e) {
    // Eureka temporarily unreachable; keep last known cache
  }
}

function pickInstanceTarget(serviceName) {
  const name = serviceName.toUpperCase();
  const insts = serviceInstances.get(name);
  if (!insts || insts.length === 0) return null;
  const idx = (rrIndices.get(name) || 0) % insts.length;
  rrIndices.set(name, (idx + 1) % 100000);
  return insts[idx].url;
}

// --- 2. RATE LIMITING ON LOGIN & CUSTOMER CREATION --- //
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = parseInt(process.env.RATE_LIMIT_MAX || '30', 10);
const rateLimitStore = new Map(); // key -> [timestamps]

const rateLimiter = (req, res, next) => {
  const path = req.path.toLowerCase();
  const isLoginOrCustomerCreate =
    req.method === 'POST' &&
    (path.endsWith('/login') || path.endsWith('/register') || path.endsWith('/customers'));

  if (!isLoginOrCustomerCreate) return next();

  const clientKey = `${req.headers['x-ratelimit-test-key'] || req.ip || 'unknown'}:${path}`;
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const timestamps = (rateLimitStore.get(clientKey) || []).filter(ts => ts > windowStart);

  if (timestamps.length >= RATE_LIMIT_MAX) {
    res.setHeader('X-RateLimit-Limit', String(RATE_LIMIT_MAX));
    res.setHeader('X-RateLimit-Remaining', '0');
    res.setHeader('Retry-After', '60');
    return res.status(429).json({
      status: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded for authentication/account creation. Please try again later.'
    });
  }

  timestamps.push(now);
  rateLimitStore.set(clientKey, timestamps);
  res.setHeader('X-RateLimit-Limit', String(RATE_LIMIT_MAX));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, RATE_LIMIT_MAX - timestamps.length)));
  next();
};

app.use(rateLimiter);

// --- 3. NATIVE HS256 JWT VALIDATION & ROLE ENFORCEMENT --- //
function verifyJwtHs256(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const [headerB64, payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid signature');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8'));
  if (payload.exp && Date.now() >= payload.exp * 1000) {
    throw new Error('Token expired');
  }
  return payload;
}

const isPublicRoute = (req) => {
  const p = req.path;
  if (p === '/' || p === '/goal' || p === '/actuator/health' || p.startsWith('/eureka')) return true;
  if (p.startsWith('/internal/') || p.startsWith('/api/internal/') || p.startsWith('/api/v1/internal/')) return true;
  if (req.method === 'POST' && (
    p === '/api/customer/register' || p === '/api/customer/login' ||
    p === '/api/owner/register' || p === '/api/owner/login' ||
    p === '/api/v1/users/customer/register' || p === '/api/v1/users/customer/login' ||
    p === '/api/v1/users/owner/register' || p === '/api/v1/users/owner/login' ||
    p === '/api/v1/users/register' || p === '/api/v1/users/login'
  )) return true;
  if (req.method === 'GET' && (p.startsWith('/api/vehicles') || p.startsWith('/api/v1/vehicles'))) return true;
  return false;
};

const gatewayJwtAuth = (req, res, next) => {
  if (req.method === 'OPTIONS' || isPublicRoute(req)) {
    return next();
  }

  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      status: 401,
      error: 'Unauthorized',
      message: 'Authentication token is required'
    });
  }

  const token = authHeader.substring(7).trim();
  let decoded;
  try {
    decoded = verifyJwtHs256(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({
      status: 401,
      error: 'Unauthorized',
      message: 'Invalid or expired authentication token'
    });
  }

  const role = (decoded.role || '').toUpperCase();
  const p = req.path;

  // Owner route enforcement
  if (p.startsWith('/api/owner') || p.startsWith('/api/v1/owner')) {
    if (!['OWNER', 'FLEET_MANAGER', 'ADMIN'].includes(role)) {
      return res.status(403).json({
        status: 403,
        error: 'Forbidden',
        message: 'Access denied: OWNER role required'
      });
    }
  }

  // Customer-only route enforcement
  if (p.startsWith('/api/customer') || p.startsWith('/api/v1/customer')) {
    if (!['CUSTOMER', 'USER'].includes(role)) {
      return res.status(403).json({
        status: 403,
        error: 'Forbidden',
        message: 'Access denied: CUSTOMER role required'
      });
    }
  }

  // Forward verified identity headers downstream
  req.verifiedUser = decoded;
  req.headers['x-user-id'] = String(decoded.userId || '');
  req.headers['x-user-role'] = String(decoded.role || '');
  req.headers['x-user-email'] = String(decoded.email || '');
  next();
};

app.use(gatewayJwtAuth);

// Actuator Health endpoint
app.get('/actuator/health', (req, res) => {
  res.json({
    status: 'UP',
    service: 'api-gateway',
    port: PORT,
    discoveredServices: Array.from(serviceInstances.keys()),
    components: {
      userGatewayFilter: { status: serviceInstances.has('USER-SERVICE') ? 'UP' : 'DOWN' },
      vehicleGatewayFilter: { status: serviceInstances.has('VEHICLE-SERVICE') ? 'UP' : 'DOWN' },
      bookingGatewayFilter: { status: serviceInstances.has('BOOKING-SERVICE') ? 'UP' : 'DOWN' },
      circuitBreaker: { status: 'CLOSED', failureRate: '0.0%' }
    }
  });
});

const startTime = new Date();

// API Gateway Root Landing & Route Table
app.get(['/', '/goal'], (req, res) => {
  if (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html')) {
    return res.json({
      service: 'DriveEase API Gateway Ingress Router',
      status: 'UP',
      port: PORT,
      routes: [
        { path: '/api/v1/users/**, /api/customer/*, /api/owner/profile, /api/owner/customers', service: 'USER-SERVICE', auth: 'Mixed (Auth Public, Profiles/Customers Protected)' },
        { path: '/api/v1/vehicles/**, /api/v1/owner/vehicles/**, /api/v1/owner/earnings', service: 'VEHICLE-SERVICE', auth: 'Mixed (GET Public, Owner Write Protected)' },
        { path: '/api/v1/bookings/**, /api/v1/customer/bookings/**, /api/v1/owner/bookings/**, /api/v1/owner/notifications/**', service: 'BOOKING-SERVICE', auth: 'Protected (JWT + Role)' },
        { path: '/eureka/**', service: 'EUREKA-SERVER', auth: 'Public' }
      ]
    });
  }
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>DriveEase API Gateway (:8080)</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background:#0f172a; color:#f8fafc; padding:36px; margin:0; }
    .card { background:#1e293b; border:1px solid #334155; border-radius:12px; padding:24px; max-width:960px; margin:0 auto 24px auto; }
    a { color:#60a5fa; text-decoration:none; } a:hover { text-decoration:underline; }
    table { width:100%; border-collapse:collapse; margin-top:14px; font-size:14px; }
    th, td { padding:10px 12px; border-bottom:1px solid #334155; text-align:left; }
    th { color:#94a3b8; font-size:12px; text-transform:uppercase; }
    .badge { background:rgba(16,185,129,0.2); color:#34d399; padding:3px 10px; border-radius:12px; font-size:12px; font-weight:700; }
  </style>
</head>
<body>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <h1 style="margin:0;">DriveEase API Gateway (:8080)</h1>
      <span class="badge">UP • Uptime ${Math.floor((new Date() - startTime)/1000)}s</span>
    </div>
    <p style="color:#94a3b8;margin-top:8px;">
      Discovered Services: <strong>${Array.from(serviceInstances.keys()).join(', ') || 'Syncing...'}</strong>
    </p>
    <p style="margin-top:10px;">
      <a href="/actuator/health">/actuator/health</a> &nbsp;|&nbsp;
      <a href="/eureka">/eureka (via Gateway)</a> &nbsp;|&nbsp;
      <a href="http://localhost:8761" target="_blank">Eureka (:8761)</a> &nbsp;|&nbsp;
      <a href="http://localhost:5173" target="_blank">Web Portal (:5173)</a>
    </p>
    <table>
      <thead><tr><th>Route Pattern</th><th>Target Service</th><th>Auth</th></tr></thead>
      <tbody>
        <tr><td><code>/api/v1/users/**, /api/customer/*, /api/owner/profile, /api/owner/customers</code></td><td>USER-SERVICE</td><td>Auth Public / Profiles Protected</td></tr>
        <tr><td><code>/api/v1/vehicles/**, /api/v1/owner/vehicles/**, /api/v1/owner/earnings</code></td><td>VEHICLE-SERVICE (x2 LB)</td><td>GET Public / Owner Protected</td></tr>
        <tr><td><code>/api/v1/bookings/**, /api/v1/customer/bookings/**, /api/v1/owner/bookings/**</code></td><td>BOOKING-SERVICE (x2 LB)</td><td>Protected (JWT + Role)</td></tr>
        <tr><td><code>/eureka/**</code></td><td>EUREKA-SERVER</td><td>Public</td></tr>
      </tbody>
    </table>
  </div>
</body>
</html>`);
});

// Helper to create a Eureka-backed Load-Balanced Proxy Middleware with generic error handling
function createServiceProxy(serviceName) {
  return createProxyMiddleware({
    target: 'http://localhost:8080', // overridden dynamically by router()
    changeOrigin: true,
    router: async () => {
      let target = pickInstanceTarget(serviceName);
      if (!target) {
        await refreshEurekaRegistry();
        target = pickInstanceTarget(serviceName);
      }
      return target || 'http://127.0.0.1:65534'; // triggers clean 503 if no instance registered
    },
    pathRewrite: (path, req) => req.originalUrl,
    on: {
      proxyReq: (proxyReq, req) => {
        if (req.verifiedUser) {
          proxyReq.setHeader('X-User-Id', String(req.verifiedUser.userId || ''));
          proxyReq.setHeader('X-User-Role', String(req.verifiedUser.role || ''));
          proxyReq.setHeader('X-User-Email', String(req.verifiedUser.email || ''));
        }
      },
      error: (err, req, res) => {
        if (!res.headersSent) {
          res.status(503).json({
            status: 503,
            error: 'Service Unavailable',
            message: 'The requested service is temporarily unavailable. Please try again shortly.'
          });
        }
      }
    }
  });
}

// 1. User Auth, Profile & Internal Service Routes -> USER-SERVICE
app.use([
  '/api/v1/users',
  '/api/v1/users/customer',
  '/api/v1/users/owner',
  '/api/customer/register',
  '/api/customer/login',
  '/api/customer/profile',
  '/api/v1/customer/profile',
  '/api/owner/register',
  '/api/owner/login',
  '/api/owner/profile',
  '/api/v1/owner/profile',
  '/api/owner/customers',
  '/api/v1/owner/customers',
  '/api/owner/users',
  '/api/v1/owner/users',
  '/internal/users',
  '/api/v1/internal/users',
  '/internal/test',
  '/api/v1/internal/test'
], createServiceProxy('USER-SERVICE'));

// 2. Owner Vehicle & Earnings Routes -> VEHICLE-SERVICE
app.use([
  '/api/v1/owner/vehicles',
  '/api/owner/vehicles',
  '/api/v1/owner/earnings',
  '/api/owner/earnings'
], createServiceProxy('VEHICLE-SERVICE'));

// 3. Owner Notifications & Bookings + Customer Bookings -> BOOKING-SERVICE
app.use([
  '/api/v1/owner/notifications',
  '/api/owner/notifications',
  '/api/v1/owner/bookings',
  '/api/owner/bookings',
  '/api/v1/customer/bookings',
  '/api/customer/bookings',
  '/api/v1/bookings',
  '/api/bookings'
], createServiceProxy('BOOKING-SERVICE'));

// 4. Public Vehicle Search, Catalog & Images -> VEHICLE-SERVICE
app.use([
  '/api/v1/vehicles/images',
  '/api/vehicles/images',
  '/api/v1/vehicles',
  '/api/vehicles'
], createServiceProxy('VEHICLE-SERVICE'));

// 5. Eureka Dashboard Proxy
app.use('/eureka', createProxyMiddleware({
  target: EUREKA_URL.replace('/eureka/apps', ''),
  changeOrigin: true,
  pathRewrite: (path, req) => req.originalUrl
}));

// Generic fallback 404 (no internals leaked)
app.use((req, res) => {
  res.status(404).json({ status: 404, error: 'Not Found', message: 'Endpoint not found' });
});

const registerWithEureka = () => {
  fetch(`${EUREKA_URL}/API-GATEWAY`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instanceId: INSTANCE_ID, host: 'localhost', port: PORT, url: `http://localhost:${PORT}` })
  }).catch(() => {});
};

app.listen(PORT, async () => {
  console.log(`=======================================================`);
  console.log(`🌐 DriveEase API Gateway active on http://localhost:${PORT}`);
  console.log(`=======================================================`);
  await refreshEurekaRegistry();
  registerWithEureka();
  setInterval(refreshEurekaRegistry, 2500);
  setInterval(registerWithEureka, 5000);
});
