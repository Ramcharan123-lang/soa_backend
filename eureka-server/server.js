const express = require('express');
const cors = require('cors');

const app = express();
const PORT = parseInt(process.env.PORT || '8761', 10);
const INSTANCE_TTL_MS = 20000; // Evict instances that miss heartbeats for >20s
const startTime = new Date();

app.use(cors());
app.use(express.json());

// Multi-instance service registry: { [serviceName]: Map<instanceId, instanceInfo> }
const registry = new Map();

function getActiveInstances(serviceName) {
  const map = registry.get(serviceName.toUpperCase());
  if (!map) return [];
  const now = Date.now();
  const active = [];
  for (const [id, inst] of map.entries()) {
    if (now - inst.lastHeartbeatMs <= INSTANCE_TTL_MS) {
      active.push(inst);
    } else {
      map.delete(id);
      console.log(`[Eureka Registry] Evicted expired instance ${id} (${serviceName})`);
    }
  }
  return active;
}

function getAllServicesSummary() {
  const apps = [];
  for (const serviceName of registry.keys()) {
    const instances = getActiveInstances(serviceName);
    if (instances.length > 0) {
      apps.push({
        name: serviceName,
        status: 'UP',
        instanceCount: instances.length,
        port: instances[0].port,
        url: instances[0].url,
        lastHeartbeat: instances[0].lastHeartbeat,
        instances
      });
    }
  }
  return apps;
}

// Health check
app.get(['/actuator/health', '/health'], (req, res) => {
  res.json({
    status: 'UP',
    service: 'eureka-server',
    implementation: 'custom-nodejs-eureka-compatible',
    port: PORT,
    registeredServices: getAllServicesSummary().length
  });
});

// Eureka Dashboard UI & JSON Endpoint
app.get(['/', '/eureka', '/eureka/'], (req, res) => {
  const apps = getAllServicesSummary();
  if (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html')) {
    return res.json({
      service: 'DriveEase Eureka Discovery Server (Custom Node.js Implementation)',
      environment: 'development',
      status: 'EMERGENCY MODE NOT ACTIVE',
      registeredApps: apps
    });
  }

  const now = new Date();
  const uptimeMs = now - startTime;
  const uptimeMin = Math.floor(uptimeMs / 60000);
  const uptimeSec = Math.floor((uptimeMs % 60000) / 1000);

  const rows = apps.map(appEntry => {
    const links = appEntry.instances.map(inst =>
      `<span style="background-color: #d4edda; color: #155724; border: 1px solid #c3e6cb; padding: 3px 8px; border-radius: 4px; font-weight: 600; font-size: 12px; margin-right: 6px; display: inline-block; margin-bottom: 4px;">
        UP (${inst.instanceId}) — <a href="${inst.url}" target="_blank" style="color: #155724; text-decoration: underline;">${inst.url}</a>
      </span>`
    ).join('');
    const ports = appEntry.instances.map(i => i.port).join(', ');
    return `
      <tr>
        <td style="font-weight: 700; color: #2c3e50;">
          <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background-color:#2ecc71; margin-right:8px;"></span>
          ${appEntry.name}
        </td>
        <td><span style="background:#e0f2fe; color:#0369a1; padding:2px 8px; border-radius:4px; font-weight:600; font-size:12px;">Standalone</span></td>
        <td>(${appEntry.instanceCount})</td>
        <td>${links}</td>
        <td style="font-family: monospace; color: #555;">${ports}</td>
        <td style="font-size: 12px; color: #666;">${new Date(appEntry.lastHeartbeat).toLocaleTimeString()}</td>
      </tr>
    `;
  }).join('');

  res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>DriveEase Eureka Discovery Server</title>
  <meta http-equiv="refresh" content="5">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background-color: #f4f6f9; color: #333; margin: 0; }
    header { background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); color: #fff; padding: 16px 32px; display: flex; justify-content: space-between; align-items: center; border-bottom: 4px solid #6db33f; }
    .container { max-width: 1280px; margin: 28px auto; padding: 0 20px; }
    .card { background: white; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); border: 1px solid #e2e8f0; overflow: hidden; margin-bottom: 24px; }
    .card-header { background: #fafafa; padding: 16px 24px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th { background: #f8fafc; color: #64748b; font-size: 12px; text-transform: uppercase; padding: 12px 20px; border-bottom: 1px solid #e2e8f0; }
    td { padding: 14px 20px; border-bottom: 1px solid #f1f5f9; font-size: 14px; }
  </style>
</head>
<body>
  <header>
    <div>
      <strong style="font-size: 20px;">DriveEase Eureka Service Discovery Server</strong>
      <div style="font-size: 12px; color: #94a3b8;">Custom Node.js Eureka-Compatible Registry • Uptime: ${uptimeMin}m ${uptimeSec}s</div>
    </div>
    <div>Registered Services: <strong>${apps.length}</strong></div>
  </header>
  <div class="container">
    <div class="card">
      <div class="card-header">
        <h2 style="margin:0; font-size: 15px;">INSTANCES CURRENTLY REGISTERED WITH EUREKA</h2>
        <span style="background:#6db33f; color:#fff; padding:2px 10px; border-radius:12px; font-size:12px; font-weight:700;">${apps.reduce((s, a) => s + a.instanceCount, 0)} Instances</span>
      </div>
      <table>
        <thead>
          <tr><th>Application</th><th>AMIs</th><th>Count</th><th>Instances</th><th>Ports</th><th>Last Heartbeat</th></tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:#64748b;">Waiting for service registrations...</td></tr>'}</tbody>
      </table>
    </div>
  </div>
</body>
</html>
  `);
});

// Eureka Discovery REST APIs
app.get('/eureka/apps', (req, res) => {
  res.json({ applications: { application: getAllServicesSummary() } });
});

app.get('/eureka/apps/:serviceName', (req, res) => {
  const name = req.params.serviceName.toUpperCase();
  const instances = getActiveInstances(name);
  if (instances.length > 0) {
    res.json({
      name,
      status: 'UP',
      instanceCount: instances.length,
      port: instances[0].port,
      url: instances[0].url,
      instances
    });
  } else {
    res.status(404).json({ error: 'Service not registered in Eureka' });
  }
});

// Heartbeat / Registration endpoint (supports multiple instances per serviceName)
app.post('/eureka/apps/:serviceName', (req, res) => {
  const name = req.params.serviceName.toUpperCase();
  const { port, url, instanceId, host } = req.body;
  const resolvedPort = parseInt(port || '8080', 10);
  const resolvedHost = host || 'localhost';
  const resolvedUrl = url || `http://${resolvedHost}:${resolvedPort}`;
  const resolvedId = instanceId || `${name.toLowerCase()}:${resolvedPort}`;

  if (!registry.has(name)) {
    registry.set(name, new Map());
  }
  const nowIso = new Date().toISOString();
  const inst = {
    instanceId: resolvedId,
    serviceName: name,
    host: resolvedHost,
    port: resolvedPort,
    url: resolvedUrl,
    status: 'UP',
    lastHeartbeat: nowIso,
    lastHeartbeatMs: Date.now()
  };

  const isNew = !registry.get(name).has(resolvedId);
  registry.get(name).set(resolvedId, inst);
  if (isNew) {
    console.log(`[Eureka Registry] Registered ${resolvedId} (${name} at ${resolvedUrl})`);
  }
  res.status(200).json({ status: 'REGISTERED', instance: inst });
});

// Deregister instance on graceful shutdown
app.delete('/eureka/apps/:serviceName/:instanceId', (req, res) => {
  const name = req.params.serviceName.toUpperCase();
  const instanceId = req.params.instanceId;
  const map = registry.get(name);
  if (map && map.delete(instanceId)) {
    console.log(`[Eureka Registry] Deregistered ${instanceId} from ${name}`);
    return res.json({ status: 'DEREGISTERED', instanceId });
  }
  res.status(404).json({ error: 'Instance not found' });
});

app.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(`🚀 DriveEase Eureka Service Registry running on port ${PORT}`);
  console.log(`   Dashboard: http://localhost:${PORT}`);
  console.log(`   Discovery API: http://localhost:${PORT}/eureka/apps`);
  console.log(`=======================================================`);
});
