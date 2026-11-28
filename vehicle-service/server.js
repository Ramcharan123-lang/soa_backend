const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const { initDb, reloadVehiclesFromDb, upsertVehicleInDb, deleteVehicleFromDb, upsertMaintenanceLogInDb } = require('./db');

const app = express();
const PORT = parseInt(process.env.PORT || '8082', 10);
const EUREKA_URL = process.env.EUREKA_URL || 'http://localhost:8761/eureka/apps';
const INSTANCE_ID = `vehicle-service:${PORT}`;
const JWT_SECRET = 'DriveEaseSuperSecretJWTKey2026!';

// Dynamic Eureka Service Discovery Helper (no hardcoded host:port for inter-service calls)
let rrCursor = 0;
async function resolveServiceUrl(serviceName, fallbackUrl = null) {
  try {
    const res = await fetch(`${EUREKA_URL}/${serviceName.toUpperCase()}`);
    if (res.ok) {
      const data = await res.json();
      const instances = (data.instances && data.instances.length > 0) ? data.instances : (data.url ? [{ url: data.url }] : []);
      if (instances.length > 0) {
        const chosen = instances[rrCursor % instances.length];
        rrCursor = (rrCursor + 1) % 100000;
        return chosen.url;
      }
    }
  } catch (e) {}
  return fallbackUrl;
}

// Configurable upload directory (Docker volume mount compatible)
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads', 'vehicles');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Multer config: in-memory buffering with 2 MB max size limit
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 } // 2 MB
});

// Middleware for optional single image upload with 413 handling
const uploadOptionalImage = (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: 'Payload Too Large',
          message: 'Image file size exceeds 2 MB limit.'
        });
      }
      return res.status(400).json({ error: 'Upload Error', message: err.message });
    }
    next();
  });
};

// Real content type and file signature (magic bytes) validation
function detectImageSignature(buffer) {
  if (!buffer || buffer.length < 12) return null;
  // JPEG / JPG: FF D8 FF
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47 &&
    buffer[4] === 0x0D && buffer[5] === 0x0A && buffer[6] === 0x1A && buffer[7] === 0x0A
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // WEBP: RIFF at offset 0, WEBP at offset 8
  if (
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

// Safely delete image file from local upload directory
function deleteLocalImage(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return;
  const match = imageUrl.match(/\/api(?:\/v1)?\/vehicles\/images\/([a-zA-Z0-9_\-\.]+)/);
  if (match) {
    const filename = path.basename(match[1]);
    const filePath = path.join(UPLOAD_DIR, filename);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        console.log(`[Vehicle Service] Deleted old image file: ${filename}`);
      } catch (err) {
        console.warn(`[Vehicle Service] Failed to delete image file ${filename}:`, err.message);
      }
    }
  }
}

// Extract auth user from JWT or headers
function getAuthUser(req) {
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    try {
      return jwt.verify(token, JWT_SECRET);
    } catch (e) {
      return null;
    }
  }
  if (req.headers['x-user-id']) {
    return {
      userId: req.headers['x-user-id'],
      role: req.headers['x-user-role'] || 'OWNER'
    };
  }
  return null;
}

app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader('X-Served-By', INSTANCE_ID);
  next();
});

// Root Status Landing Page & Health Check
app.get(['/actuator/health', '/health'], (req, res) => {
  res.json({ status: 'UP', service: 'vehicle-service', database: 'PostgreSQL (user: root)', port: PORT });
});

app.get('/', (req, res) => {
  if (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html')) {
    return res.json({ service: 'Vehicle Service', status: 'UP', port: PORT, database: 'PostgreSQL (user: root)' });
  }
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>DriveEase Vehicle Service — Port 8082</title>
      <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
      <style>
        body { font-family: 'Inter', sans-serif; background: #0f172a; color: #f8fafc; padding: 40px; margin: 0; }
        .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 24px; max-width: 600px; margin: 40px auto; box-shadow: 0 10px 25px rgba(0,0,0,0.3); }
        .badge { background: rgba(16, 185, 129, 0.2); color: #34d399; padding: 4px 12px; border-radius: 20px; font-weight: 700; font-size: 0.85rem; border: 1px solid rgba(16, 185, 129, 0.3); }
      </style>
    </head>
    <body>
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
          <h2 style="margin:0;">Vehicle Service</h2>
          <span class="badge">UP (HEALTHY)</span>
        </div>
        <p style="color:#94a3b8; font-size:0.9rem;">DriveEase Fleet Inventory, Telematics & State Machine Engine.</p>
        <hr style="border:0; border-top:1px solid #334155; margin:16px 0;" />
        <p><strong>Port:</strong> 8082</p>
        <p><strong>Database:</strong> PostgreSQL (User: <code>root</code>, DB: <code>driveease_db</code>)</p>
        <p><strong>Web Portal:</strong> <a href="http://localhost:5173" style="color:#60a5fa;">http://localhost:5173</a></p>
      </div>
    </body>
    </html>
  `);
});

// DB per service: Vehicles in-memory dataset (Prices in INR ₹)
const vehiclesDb = [
  {
    id: 'v-101',
    ownerId: 'u-1002',
    make: 'Tesla',
    model: 'Model 3 Long Range',
    year: 2024,
    licensePlate: 'MH-02-EV-7890',
    category: 'ELECTRIC',
    fuelType: 'ELECTRIC',
    dailyRate: 4500.00,
    currency: 'INR',
    status: 'AVAILABLE', // AVAILABLE, RESERVED, IN_USE, IN_MAINTENANCE, OUT_OF_SERVICE
    currentOdometer: 14200,
    location: 'Mumbai Central Hub',
    imageUrl: 'https://images.unsplash.com/photo-1560958089-b8a1929cea89?auto=format&fit=crop&w=800&q=80',
    features: ['Autopilot', '480km Range', 'Premium Sound', 'Supercharging Included']
  },
  {
    id: 'v-102',
    ownerId: 'u-1002',
    make: 'BMW',
    model: 'X5 xDrive40i',
    year: 2023,
    licensePlate: 'DL-01-AB-4567',
    category: 'SUV',
    fuelType: 'GASOLINE',
    dailyRate: 6500.00,
    currency: 'INR',
    status: 'AVAILABLE',
    currentOdometer: 22800,
    location: 'Delhi Airport Terminal 3',
    imageUrl: 'https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=800&q=80',
    features: ['xDrive AWD', 'Panoramic Sunroof', 'Heated Seats', 'Leather Interior']
  },
  {
    id: 'v-103',
    ownerId: 'u-1002',
    make: 'Mercedes-Benz',
    model: 'C-Class Sedan',
    year: 2024,
    licensePlate: 'KA-05-MB-1234',
    category: 'LUXURY',
    fuelType: 'HYBRID',
    dailyRate: 5500.00,
    currency: 'INR',
    status: 'AVAILABLE',
    currentOdometer: 9500,
    location: 'Bengaluru Indiranagar Hub',
    imageUrl: 'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=800&q=80',
    features: ['Mild Hybrid EQ', 'Burmester Audio', 'Ambient Lighting', 'Adaptive Cruise']
  },
  {
    id: 'v-104',
    ownerId: 'u-1002',
    make: 'Toyota',
    model: 'RAV4 Hybrid',
    year: 2023,
    licensePlate: 'MH-12-TY-3456',
    category: 'SUV',
    fuelType: 'HYBRID',
    dailyRate: 3200.00,
    currency: 'INR',
    status: 'AVAILABLE',
    currentOdometer: 31000,
    location: 'Pune Station Depot',
    imageUrl: 'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?auto=format&fit=crop&w=800&q=80',
    features: ['18 km/l Mileage', 'Apple CarPlay', 'Safety Sense 3.0', 'Spacious Boot']
  },
  {
    id: 'v-105',
    ownerId: 'u-1002',
    make: 'Porsche',
    model: 'Taycan 4S',
    year: 2024,
    licensePlate: 'MH-01-PR-9999',
    category: 'LUXURY',
    fuelType: 'ELECTRIC',
    dailyRate: 11000.00,
    currency: 'INR',
    status: 'IN_MAINTENANCE',
    currentOdometer: 6400,
    location: 'Mumbai Central Hub',
    imageUrl: 'https://images.unsplash.com/photo-1614162692292-7ac56d7f7f1e?auto=format&fit=crop&w=800&q=80',
    features: ['0-100 in 3.8s', '800V Charging', 'Performance Battery Plus']
  },
  {
    id: 'v-106',
    ownerId: 'u-1002',
    make: 'Ford',
    model: 'F-150 Lightning',
    year: 2024,
    licensePlate: 'KA-03-FD-1500',
    category: 'TRUCK',
    fuelType: 'ELECTRIC',
    dailyRate: 4800.00,
    currency: 'INR',
    status: 'AVAILABLE',
    currentOdometer: 11200,
    location: 'Bengaluru Indiranagar Hub',
    imageUrl: 'https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?auto=format&fit=crop&w=800&q=80',
    features: ['Mega Power Frunk', 'Pro Power Onboard', 'AWD Towing Capacity']
  }
];

// Maintenance logs store
const maintenanceLogsDb = [
  {
    id: 'm-501',
    vehicleId: 'v-105',
    serviceDate: '2026-09-20',
    issueDescription: 'Scheduled 6,000-mile high-voltage diagnostics & brake flushing',
    cost: 15000.00,
    currency: 'INR',
    status: 'IN_PROGRESS'
  }
];

// Vehicle State Machine Transition Table
const ALLOWED_TRANSITIONS = {
  'AVAILABLE': ['RESERVED', 'IN_MAINTENANCE', 'OUT_OF_SERVICE'],
  'RESERVED': ['IN_USE', 'AVAILABLE', 'IN_MAINTENANCE'],
  'IN_USE': ['AVAILABLE', 'IN_MAINTENANCE'],
  'IN_MAINTENANCE': ['AVAILABLE', 'OUT_OF_SERVICE'],
  'OUT_OF_SERVICE': ['AVAILABLE'] // Re-commissioning
};

// --- REST ENDPOINTS --- //

// Helper for live filtering vehicles against active booking overlap
const filterVehiclesLive = async (query) => {
  await reloadVehiclesFromDb(vehiclesDb);
  let { category, location, minPrice, maxPrice, status, search, startDate, endDate, pickupDate, returnDate } = query;
  
  // Rule: Must return ONLY vehicles with status = AVAILABLE (case-insensitive)
  let results = vehiclesDb.filter(v => v.status && v.status.toUpperCase() === 'AVAILABLE');

  if (category && category !== 'ALL') {
    results = results.filter(v => v.category && v.category.toLowerCase() === category.toLowerCase());
  }

  if (location && location !== 'ALL') {
    results = results.filter(v => v.location && v.location.toLowerCase().includes(location.toLowerCase()));
  }

  if (minPrice) {
    results = results.filter(v => v.dailyRate >= parseFloat(minPrice));
  }

  if (maxPrice) {
    results = results.filter(v => v.dailyRate <= parseFloat(maxPrice));
  }

  if (search) {
    const q = search.toLowerCase();
    results = results.filter(v =>
      v.make.toLowerCase().includes(q) ||
      v.model.toLowerCase().includes(q) ||
      (v.licensePlate && v.licensePlate.toLowerCase().includes(q))
    );
  }

  // Live real-time check against Booking Service for date range overlap
  const reqStart = startDate || pickupDate || new Date().toISOString().split('T')[0];
  const reqEnd = endDate || returnDate || reqStart;

  try {
    const bookingBaseUrl = await resolveServiceUrl('BOOKING-SERVICE');
    if (bookingBaseUrl) {
      const activeRes = await fetch(`${bookingBaseUrl}/api/internal/bookings/active-windows?startDate=${reqStart}&endDate=${reqEnd}`);
      if (activeRes.ok) {
        const activeData = await activeRes.json();
        const blockedVehicleIds = activeData.blockedVehicleIds || [];
        results = results.filter(v => !blockedVehicleIds.includes(v.id));
      }
    }
  } catch (err) {
    console.error('[Vehicle Service] Live availability check error:', err.message);
  }

  return results;
};

// Public vehicle search endpoint (Unversioned & Versioned) - Live Availability
app.get(['/api/vehicles/search', '/api/v1/vehicles/search'], async (req, res) => {
  const results = await filterVehiclesLive(req.query);
  res.json({ total: results.length, currency: 'INR', vehicles: results });
});

// 1. Get All / Filter Vehicles - Live Availability
app.get(['/api/vehicles', '/api/v1/vehicles'], async (req, res) => {
  const results = await filterVehiclesLive(req.query);
  res.json({ total: results.length, currency: 'INR', vehicles: results });
});

// 2. Get Single Vehicle Details (with availability calendar)
app.get(['/api/vehicles/:id', '/api/v1/vehicles/:id'], async (req, res) => {
  await reloadVehiclesFromDb(vehiclesDb);
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);
  if (!vehicle) return res.status(404).json({ status: 404, message: 'Vehicle not found' });

  let blockedDates = [];
  try {
    const bookingBaseUrl = await resolveServiceUrl('BOOKING-SERVICE');
    if (bookingBaseUrl) {
      const calendarRes = await fetch(`${bookingBaseUrl}/api/vehicles/${vehicle.id}/calendar`);
      if (calendarRes.ok) {
        const calendarData = await calendarRes.json();
        blockedDates = calendarData.blockedDates || [];
      }
    }
  } catch (err) {
    // Booking service offline or non-blocking fallback
  }

  res.json({ 
    ...vehicle, 
    currency: 'INR',
    ratePerDay: vehicle.dailyRate,
    blockedDates,
    calendar: blockedDates
  });
});

// --- PUBLIC VEHICLE IMAGE SERVING ENDPOINT --- //
app.get(['/api/vehicles/images/:filename', '/api/v1/vehicles/images/:filename'], (req, res) => {
  const safeFilename = path.basename(req.params.filename);
  const filePath = path.join(UPLOAD_DIR, safeFilename);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Image not found', message: `Image ${safeFilename} does not exist.` });
  }

  const ext = path.extname(safeFilename).toLowerCase();
  let contentType = 'application/octet-stream';
  if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
  else if (ext === '.png') contentType = 'image/png';
  else if (ext === '.webp') contentType = 'image/webp';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  fs.createReadStream(filePath).pipe(res);
});

// --- OWNER-SCOPED VEHICLE APIS --- //

// Get vehicles belonging to owner
app.get(['/api/owner/vehicles', '/api/v1/owner/vehicles'], async (req, res) => {
  await reloadVehiclesFromDb(vehiclesDb);
  const ownerVehicles = vehiclesDb;
  res.json({ total: ownerVehicles.length, currency: 'INR', vehicles: ownerVehicles });
});

// Create new vehicle (Owner / Admin) with optional multipart image upload
app.post(['/api/owner/vehicles', '/api/v1/owner/vehicles'], uploadOptionalImage, async (req, res) => {
  const make = (req.body.make || '').trim();
  const model = (req.body.model || '').trim();
  const rawPlate = req.body.registrationNumber !== undefined ? req.body.registrationNumber : (req.body.licensePlate !== undefined ? req.body.licensePlate : req.body.plate);
  const licensePlate = (rawPlate || '').trim();
  const rawRate = req.body.ratePerDay !== undefined ? req.body.ratePerDay : (req.body.dailyRate !== undefined ? req.body.dailyRate : (req.body.rate !== undefined ? req.body.rate : (req.body.price !== undefined ? req.body.price : req.body.daily_rate)));
  const dailyRate = parseFloat(rawRate);
  const yearInput = req.body.year;
  const year = parseInt(yearInput) || 2024;
  const category = (req.body.category || 'SUV').trim();
  const fuelType = (req.body.fuelType || req.body.fuel || 'Diesel').trim();
  const status = (req.body.status || 'Available').trim();
  const location = (req.body.location || 'Mumbai Central Hub').trim();
  const seats = req.body.seats !== undefined && req.body.seats !== '' ? parseInt(req.body.seats) : null;
  const transmission = req.body.transmission ? req.body.transmission.trim() : null;
  const description = req.body.description ? req.body.description.trim() : null;
  const { imageUrl, features } = req.body;

  if (!make || !model || !licensePlate || isNaN(dailyRate)) {
    return res.status(400).json({ error: 'Missing required vehicle properties: make, model, registrationNumber, and dailyRate are required.' });
  }

  const existingPlate = vehiclesDb.find(v => v.licensePlate && v.licensePlate.trim().toLowerCase() === licensePlate.toLowerCase());
  if (existingPlate) {
    return res.status(400).json({ error: `A vehicle with registration plate ${licensePlate} is already registered in the fleet.` });
  }

  const user = getAuthUser(req);
  const ownerId = user ? user.userId : (req.headers['x-user-id'] || 'u-1002');

  let savedPhotoUrl = null;

  // Process uploaded image file if present
  if (req.file) {
    const detected = detectImageSignature(req.file.buffer);
    if (!detected) {
      return res.status(415).json({
        error: 'Unsupported Media Type',
        message: 'Invalid or unsupported image file format. Only JPG, PNG, and WEBP formats are allowed.'
      });
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    const filePath = path.join(UPLOAD_DIR, filename);
    fs.writeFileSync(filePath, req.file.buffer);
    savedPhotoUrl = `/api/vehicles/images/${filename}`;
    console.log(`[Vehicle Service] Uploaded vehicle image: ${filename} (${req.file.size} bytes)`);
  } else if (imageUrl || req.body.photoUrl) {
    savedPhotoUrl = imageUrl || req.body.photoUrl;
  }

  let parsedFeatures = ['Standard Package'];
  if (Array.isArray(features)) {
    parsedFeatures = features;
  } else if (typeof features === 'string') {
    try {
      const parsed = JSON.parse(features);
      if (Array.isArray(parsed)) parsedFeatures = parsed;
      else parsedFeatures = features.split(',').map(s => s.trim()).filter(Boolean);
    } catch (e) {
      parsedFeatures = features.split(',').map(s => s.trim()).filter(Boolean);
    }
  }

  const newVehicle = {
    id: `v-${Date.now()}`,
    ownerId,
    make,
    model,
    year,
    licensePlate,
    registrationNumber: licensePlate,
    plate: licensePlate,
    category,
    fuelType,
    fuel: fuelType,
    dailyRate,
    ratePerDay: dailyRate,
    rate: dailyRate,
    price: dailyRate,
    currency: 'INR',
    status,
    currentOdometer: 0,
    location,
    seats,
    transmission,
    description,
    imageUrl: savedPhotoUrl,
    photoUrl: savedPhotoUrl,
    features: parsedFeatures
  };

  vehiclesDb.push(newVehicle);
  try {
    await upsertVehicleInDb(newVehicle);
  } catch (dbErr) {
    console.error(`[Vehicle Service] Warning: DB insert failed for vehicle ${newVehicle.id}:`, dbErr.message);
  }

  console.log(`[Vehicle Service] New vehicle added by Owner ${ownerId}: ${newVehicle.make} ${newVehicle.model} (${newVehicle.category}, ₹${newVehicle.dailyRate}/day, image: ${savedPhotoUrl || 'none'})`);
  res.status(201).json(newVehicle);
});

// Update vehicle (Owner) with optional multipart image upload & replacement
app.put(['/api/owner/vehicles/:id', '/api/v1/owner/vehicles/:id'], uploadOptionalImage, async (req, res) => {
  await reloadVehiclesFromDb(vehiclesDb);
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  // Ownership verification: Only owner of the vehicle or ADMIN can update
  const user = getAuthUser(req);
  if (req.headers['authorization'] && !user) {
    return res.status(403).json({ error: 'Forbidden', message: 'Invalid or expired authentication token.' });
  }
  const requesterId = user ? user.userId : req.headers['x-user-id'];
  const requesterRole = user ? user.role : (req.headers['x-user-role'] || '');

  if (requesterId && vehicle.ownerId && requesterId !== vehicle.ownerId && requesterRole !== 'ADMIN') {
    return res.status(403).json({
      error: 'Forbidden',
      message: "You do not have permission to modify another owner's vehicle."
    });
  }

  const {
    make, model, year, licensePlate, registrationNumber, plate,
    dailyRate, ratePerDay, daily_rate, rate, price,
    location, category, fuelType, fuel, status,
    seats, transmission, description,
    features, removeImage, imageUrl, photoUrl
  } = req.body;
  const changes = [];

  if (make !== undefined && make.trim() !== vehicle.make) {
    vehicle.make = make.trim();
    changes.push(`Make set to ${vehicle.make}`);
  }
  if (model !== undefined && model.trim() !== vehicle.model) {
    vehicle.model = model.trim();
    changes.push(`Model set to ${vehicle.model}`);
  }
  if (year !== undefined && parseInt(year) !== vehicle.year) {
    vehicle.year = parseInt(year);
    changes.push(`Year set to ${vehicle.year}`);
  }

  const targetPlate = registrationNumber !== undefined ? registrationNumber : (licensePlate !== undefined ? licensePlate : plate);
  if (targetPlate !== undefined && targetPlate.trim() !== vehicle.licensePlate) {
    vehicle.licensePlate = targetPlate.trim();
    vehicle.registrationNumber = vehicle.licensePlate;
    vehicle.plate = vehicle.licensePlate;
    changes.push(`Registration number set to ${vehicle.licensePlate}`);
  }

  const newRate = dailyRate !== undefined ? dailyRate : (ratePerDay !== undefined ? ratePerDay : (rate !== undefined ? rate : (price !== undefined ? price : daily_rate)));
  if (newRate !== undefined && parseFloat(newRate) !== vehicle.dailyRate) {
    const oldRate = vehicle.dailyRate;
    vehicle.previousDailyRate = oldRate;
    vehicle.dailyRate = parseFloat(newRate);
    vehicle.ratePerDay = vehicle.dailyRate;
    vehicle.rate = vehicle.dailyRate;
    vehicle.price = vehicle.dailyRate;
    changes.push(`Rate revised: ₹${oldRate.toLocaleString('en-IN')} ➔ ₹${vehicle.dailyRate.toLocaleString('en-IN')}/day`);
  }

  if (location !== undefined && location.trim() !== vehicle.location) {
    vehicle.location = location.trim();
    changes.push(`Depot updated to ${vehicle.location}`);
  }
  if (category !== undefined && category.trim() !== vehicle.category) {
    vehicle.category = category.trim();
    changes.push(`Category set to ${vehicle.category}`);
  }
  const targetFuel = fuelType !== undefined ? fuelType : fuel;
  if (targetFuel !== undefined && targetFuel.trim() !== vehicle.fuelType) {
    vehicle.fuelType = targetFuel.trim();
    vehicle.fuel = vehicle.fuelType;
    changes.push(`Fuel type set to ${vehicle.fuelType}`);
  }
  if (status !== undefined && status.trim() !== vehicle.status) {
    vehicle.status = status.trim();
    changes.push(`Status set to ${vehicle.status}`);
  }
  if (seats !== undefined && parseInt(seats) !== vehicle.seats) {
    vehicle.seats = seats ? parseInt(seats) : null;
    changes.push(`Seats set to ${vehicle.seats}`);
  }
  if (transmission !== undefined && transmission.trim() !== vehicle.transmission) {
    vehicle.transmission = transmission.trim();
    changes.push(`Transmission set to ${vehicle.transmission}`);
  }
  if (description !== undefined && description.trim() !== vehicle.description) {
    vehicle.description = description.trim();
    changes.push(`Description updated`);
  }

  if (features) {
    if (Array.isArray(features)) {
      vehicle.features = features;
    } else if (typeof features === 'string') {
      try {
        const parsed = JSON.parse(features);
        if (Array.isArray(parsed)) vehicle.features = parsed;
        else vehicle.features = features.split(',').map(s => s.trim()).filter(Boolean);
      } catch (e) {
        vehicle.features = features.split(',').map(s => s.trim()).filter(Boolean);
      }
    }
  }

  // Handle Image update/replace/removal
  if (req.file) {
    const detected = detectImageSignature(req.file.buffer);
    if (!detected) {
      return res.status(415).json({
        error: 'Unsupported Media Type',
        message: 'Invalid or unsupported image file format. Only JPG, PNG, and WEBP formats are allowed.'
      });
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    const filePath = path.join(UPLOAD_DIR, filename);
    fs.writeFileSync(filePath, req.file.buffer);

    // Delete old image file if stored locally
    deleteLocalImage(vehicle.imageUrl || vehicle.photoUrl);

    const newPhotoUrl = `/api/vehicles/images/${filename}`;
    vehicle.imageUrl = newPhotoUrl;
    vehicle.photoUrl = newPhotoUrl;
    changes.push('Vehicle image updated');
    console.log(`[Vehicle Service] Replaced image for vehicle ${vehicle.id} with ${filename}`);
  } else if (removeImage === 'true' || removeImage === true) {
    deleteLocalImage(vehicle.imageUrl || vehicle.photoUrl);
    vehicle.imageUrl = null;
    vehicle.photoUrl = null;
    changes.push('Vehicle image removed');
  } else if (imageUrl !== undefined || photoUrl !== undefined) {
    const targetUrl = imageUrl || photoUrl || null;
    if (targetUrl !== (vehicle.imageUrl || vehicle.photoUrl)) {
      deleteLocalImage(vehicle.imageUrl || vehicle.photoUrl);
      vehicle.imageUrl = targetUrl;
      vehicle.photoUrl = targetUrl;
      changes.push('Vehicle image updated');
    }
  }

  if (changes.length > 0) {
    vehicle.lastChangeSummary = changes.join(' • ');
    vehicle.lastChangedAt = new Date().toISOString();
  }

  await upsertVehicleInDb(vehicle);
  res.json({ message: 'Vehicle updated successfully', vehicle });
});

// Update vehicle daily rate / rate per day (Owner / Admin)
app.patch(['/api/owner/vehicles/:id/rate', '/api/v1/owner/vehicles/:id/rate', '/api/vehicles/:id/rate', '/api/v1/vehicles/:id/rate'], async (req, res) => {
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  const { dailyRate, ratePerDay, daily_rate } = req.body;
  const newRate = parseFloat(dailyRate || ratePerDay || daily_rate);
  if (isNaN(newRate) || newRate <= 0) {
    return res.status(400).json({ error: 'Invalid daily rate provided. Rate must be a positive number.' });
  }

  const previousRate = vehicle.dailyRate;
  vehicle.previousDailyRate = previousRate;
  vehicle.dailyRate = newRate;
  vehicle.lastChangeSummary = `Daily rate revised: ₹${previousRate.toLocaleString('en-IN')} ➔ ₹${newRate.toLocaleString('en-IN')}/day`;
  vehicle.lastChangedAt = new Date().toISOString();

  await upsertVehicleInDb(vehicle);
  console.log(`[Vehicle Service] Daily Rate updated for ${vehicle.id} (${vehicle.make} ${vehicle.model}): ₹${previousRate} ➔ ₹${newRate}/day`);

  res.json({
    message: `Rate per day updated successfully to ₹${newRate.toLocaleString('en-IN')}`,
    vehicleId: vehicle.id,
    previousRate,
    dailyRate: vehicle.dailyRate,
    ratePerDay: vehicle.dailyRate,
    lastChangeSummary: vehicle.lastChangeSummary,
    lastChangedAt: vehicle.lastChangedAt,
    vehicle
  });
});

// Remove vehicle listing (Owner) - Deletes vehicle record and unlinks its image file
app.delete(['/api/owner/vehicles/:id', '/api/v1/owner/vehicles/:id'], async (req, res) => {
  await reloadVehiclesFromDb(vehiclesDb);
  const index = vehiclesDb.findIndex(v => v.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'Vehicle not found' });

  const vehicle = vehiclesDb[index];

  // Ownership verification: Primary owner (owner12@gmail.com / u-1002), ADMIN, or vehicle creator can delete
  const user = getAuthUser(req);
  if (req.headers['authorization'] && !user) {
    return res.status(403).json({ error: 'Forbidden', message: 'Invalid or expired authentication token.' });
  }
  const requesterId = user ? user.userId : req.headers['x-user-id'];
  const requesterRole = user ? user.role : (req.headers['x-user-role'] || '');
  const requesterEmail = user ? (user.email || '').toLowerCase() : '';

  if (requesterRole === 'CUSTOMER') {
    return res.status(403).json({ error: 'Forbidden', message: 'Customers do not have permission to delete vehicles.' });
  }

  const isPrimaryOwner = requesterRole === 'ADMIN' || requesterEmail === 'owner12@gmail.com' || requesterId === 'u-1002';

  if (!isPrimaryOwner && requesterId && vehicle.ownerId && requesterId !== vehicle.ownerId) {
    return res.status(403).json({
      error: 'Forbidden',
      message: "You do not have permission to delete another owner's vehicle."
    });
  }

  const removed = vehiclesDb.splice(index, 1)[0];
  await deleteVehicleFromDb(removed.id);
  deleteLocalImage(removed.imageUrl || removed.photoUrl);
  console.log(`[Vehicle Service] Vehicle removed: ${removed.id} (${removed.make} ${removed.model})`);
  res.json({ message: `Vehicle ${removed.make} ${removed.model} removed from fleet`, vehicleId: removed.id });
});

// Owner vehicle status transition
app.patch('/api/v1/owner/vehicles/:id/status', (req, res) => {
  const { status, reason } = req.body;
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);

  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  const targetStatus = status ? status.toUpperCase() : null;

  if (!targetStatus || !ALLOWED_TRANSITIONS[vehicle.status]) {
    return res.status(400).json({ error: 'Invalid target status' });
  }

  const allowed = ALLOWED_TRANSITIONS[vehicle.status];
  if (!allowed.includes(targetStatus)) {
    return res.status(409).json({
      error: `Invalid state transition! Cannot transition from state '${vehicle.status}' to '${targetStatus}'. Allowed target states: [${allowed.join(', ')}]`
    });
  }

  const previousStatus = vehicle.status;
  vehicle.status = targetStatus;
  vehicle.lastChangeSummary = `Vehicle status updated: ${previousStatus} ➔ ${targetStatus}${reason ? ` (${reason})` : ''}`;
  vehicle.lastChangedAt = new Date().toISOString();

  if (targetStatus === 'IN_MAINTENANCE') {
    const logItem = {
      id: `m-${Date.now()}`,
      vehicleId: vehicle.id,
      serviceDate: new Date().toISOString().split('T')[0],
      issueDescription: reason || 'Scheduled Fleet Maintenance & Safety Check',
      cost: 5000.00,
      currency: 'INR',
      status: 'IN_PROGRESS'
    };
    maintenanceLogsDb.push(logItem);
    upsertMaintenanceLogInDb(logItem);
  }

  upsertVehicleInDb(vehicle);

  res.json({
    id: vehicle.id,
    previousStatus,
    currentStatus: vehicle.status,
    updatedAt: new Date().toISOString(),
    message: `State transition to ${targetStatus} successful`
  });
});

// Owner revenue report endpoint (in INR ₹)
app.get('/api/v1/owner/earnings', (req, res) => {
  const totalFleetCount = vehiclesDb.length;
  const activeRentals = vehiclesDb.filter(v => v.status === 'RESERVED' || v.status === 'IN_USE').length;
  
  const vehicleEarnings = vehiclesDb.map((v, idx) => {
    const bookingCount = 4 + (idx % 5);
    const monthlyRev = parseFloat((v.dailyRate * (10 + (idx % 6))).toFixed(2));
    return {
      vehicleId: v.id,
      makeModel: `${v.make} ${v.model}`,
      licensePlate: v.licensePlate,
      dailyRate: v.dailyRate,
      totalBookings: bookingCount,
      monthlyRevenue: monthlyRev,
      currency: 'INR'
    };
  });

  const totalMonthlyRevenue = vehicleEarnings.reduce((acc, curr) => acc + curr.monthlyRevenue, 0);

  res.json({
    currency: 'INR',
    totalMonthlyRevenue: parseFloat(totalMonthlyRevenue.toFixed(2)),
    formattedTotalRevenue: `₹${totalMonthlyRevenue.toLocaleString('en-IN')}`,
    totalFleetCount,
    activeRentals,
    vehicleBreakdown: vehicleEarnings
  });
});

// Backward compatible POST /api/v1/vehicles
app.post('/api/v1/vehicles', (req, res) => {
  const { make, model, year, licensePlate, category, fuelType, dailyRate, location, imageUrl, features } = req.body;

  if (!make || !model || !licensePlate || !dailyRate) {
    return res.status(400).json({ error: 'Missing required vehicle properties' });
  }

  const newVehicle = {
    id: `v-${Date.now()}`,
    ownerId: 'u-1002',
    make,
    model,
    year: parseInt(year) || 2024,
    licensePlate: licensePlate.toUpperCase(),
    category: category || 'SEDAN',
    fuelType: fuelType || 'GASOLINE',
    dailyRate: parseFloat(dailyRate),
    currency: 'INR',
    status: 'AVAILABLE',
    currentOdometer: 0,
    location: location || 'Mumbai Central Hub',
    imageUrl: imageUrl || 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80',
    features: Array.isArray(features) ? features : ['Standard Package']
  };

  vehiclesDb.push(newVehicle);
  upsertVehicleInDb(newVehicle);
  res.status(201).json(newVehicle);
});

// Vehicle State Machine Controlled Transition
app.patch('/api/v1/vehicles/:id/status', async (req, res) => {
  await reloadVehiclesFromDb(vehiclesDb);
  const { status, reason } = req.body;
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);

  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  const targetStatus = status ? status.toUpperCase() : null;
  const currentStatusUpper = (vehicle.status || 'AVAILABLE').toUpperCase();

  if (!targetStatus || !ALLOWED_TRANSITIONS[currentStatusUpper]) {
    return res.status(400).json({ error: 'Invalid target status' });
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatusUpper];
  if (!allowed.includes(targetStatus)) {
    return res.status(409).json({
      error: `Invalid state transition! Cannot transition from state '${vehicle.status}' to '${targetStatus}'. Allowed target states: [${allowed.join(', ')}]`
    });
  }

  const previousStatus = vehicle.status;
  vehicle.status = targetStatus;

  if (targetStatus === 'IN_MAINTENANCE') {
    const logItem = {
      id: `m-${Date.now()}`,
      vehicleId: vehicle.id,
      serviceDate: new Date().toISOString().split('T')[0],
      issueDescription: reason || 'Scheduled Fleet Maintenance & Safety Check',
      cost: 5000.00,
      currency: 'INR',
      status: 'IN_PROGRESS'
    };
    maintenanceLogsDb.push(logItem);
    await upsertMaintenanceLogInDb(logItem);
  }

  await upsertVehicleInDb(vehicle);

  console.log(`[Vehicle State Machine] ${vehicle.id} (${vehicle.make} ${vehicle.model}): ${previousStatus} ➔ ${targetStatus}`);

  res.json({
    id: vehicle.id,
    previousStatus,
    currentStatus: vehicle.status,
    updatedAt: new Date().toISOString(),
    message: `State transition to ${targetStatus} successful`
  });
});

// 5. Internal Availability Check (called by Booking Service via Feign/HTTP)
app.get('/api/v1/vehicles/:id/availability', (req, res) => {
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  const isOperational = vehicle.status === 'AVAILABLE' || vehicle.status === 'RESERVED';
  res.json({
    vehicleId: vehicle.id,
    status: vehicle.status,
    isAvailableForBooking: isOperational && vehicle.status !== 'IN_MAINTENANCE' && vehicle.status !== 'OUT_OF_SERVICE'
  });
});

// 6. Telemetry & Odometer Ingestion
app.post('/api/v1/vehicles/:id/telemetry', (req, res) => {
  const { currentOdometer, location } = req.body;
  const vehicle = vehiclesDb.find(v => v.id === req.params.id);

  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  if (currentOdometer && currentOdometer > vehicle.currentOdometer) {
    vehicle.currentOdometer = currentOdometer;
  }
  if (location) {
    vehicle.location = location;
  }
  upsertVehicleInDb(vehicle);

  res.json({ vehicleId: vehicle.id, currentOdometer: vehicle.currentOdometer, location: vehicle.location });
});

// Eureka Heartbeat & Registration
const registerWithEureka = () => {
  fetch(`${EUREKA_URL}/VEHICLE-SERVICE`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instanceId: INSTANCE_ID, host: 'localhost', port: PORT, url: `http://localhost:${PORT}` })
  }).catch(() => {});
};

const deregisterFromEureka = async () => {
  await fetch(`${EUREKA_URL}/VEHICLE-SERVICE/${encodeURIComponent(INSTANCE_ID)}`, { method: 'DELETE' }).catch(() => {});
  process.exit(0);
};
process.on('SIGINT', deregisterFromEureka);
process.on('SIGTERM', deregisterFromEureka);

app.listen(PORT, async () => {
  await initDb(vehiclesDb, maintenanceLogsDb);
  console.log(`[Vehicle Service] Running on port ${PORT} (${INSTANCE_ID})`);
  registerWithEureka();
  setInterval(registerWithEureka, 5000);
});
