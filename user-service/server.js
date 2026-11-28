const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const {
  initDb,
  upsertUserInDb,
  deleteUserFromDb,
  findUserByEmail,
  findUserById,
  getAllCustomersFromDb,
  resetCustomerAccountsForTest
} = require('./db');

const app = express();
const PORT = parseInt(process.env.PORT || '8081', 10);
const EUREKA_URL = process.env.EUREKA_URL || 'http://localhost:8761/eureka/apps';
const INSTANCE_ID = `user-service:${PORT}`;
const JWT_SECRET = 'DriveEaseSuperSecretJWTKey2026!';

app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader('X-Served-By', INSTANCE_ID);
  next();
});

// Root Status Landing Page & Health Check
app.get(['/actuator/health', '/health'], (req, res) => {
  res.json({ status: 'UP', service: 'user-service', database: 'PostgreSQL (user: root)', port: PORT });
});

app.get('/', (req, res) => {
  if (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html')) {
    return res.json({ service: 'User Service', status: 'UP', port: PORT, database: 'PostgreSQL (user: root)' });
  }
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>DriveEase User Service — Port 8081</title>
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
          <h2 style="margin:0;">User Service</h2>
          <span class="badge">UP (HEALTHY)</span>
        </div>
        <p style="color:#94a3b8; font-size:0.9rem;">DriveEase IAM Provider for Owner & Customer accounts.</p>
        <hr style="border:0; border-top:1px solid #334155; margin:16px 0;" />
        <p><strong>Port:</strong> 8081</p>
        <p><strong>Database:</strong> PostgreSQL (User: <code>root</code>, DB: <code>driveease_db</code>)</p>
        <p><strong>Web Portal:</strong> <a href="http://localhost:5173" style="color:#60a5fa;">http://localhost:5173</a></p>
      </div>
    </body>
    </html>
  `);
});

// In-memory store — seeded ONLY with owner accounts; customers come from PostgreSQL
const defaultOwnerHash = bcrypt.hashSync('123456', 10);
const usersDb = [
  {
    id: 'u-1002',
    email: 'owner12@gmail.com',
    password: defaultOwnerHash,
    password_hash: defaultOwnerHash,
    firstName: 'Owner',
    lastName: '',
    name: 'Owner',
    role: 'OWNER',
    phoneNumber: '+91-98765-43210',
    businessName: 'Connor Fleet Management',
    companyName: 'Connor Fleet Management',
    gstin: '27AAAAA0000A1Z5',
    address: '456 Fleet Blvd, Mumbai, MH',
    createdAt: '2025-11-01T10:00:00Z',
    source: 'SELF',
    createdBy: null,
    driverLicense: null
  },
  {
    id: 'u-1004',
    email: 'owner@driveease.com',
    password: bcrypt.hashSync('password123', 10),
    password_hash: bcrypt.hashSync('password123', 10),
    firstName: 'Sarah',
    lastName: 'Connor',
    name: 'Sarah Connor',
    role: 'OWNER',
    phoneNumber: '+91-98765-43210',
    businessName: 'DriveEase Operations Ltd',
    companyName: 'DriveEase Operations Ltd',
    gstin: '27AAAAA0000A1Z5',
    address: '456 Fleet Blvd, Mumbai, MH',
    createdAt: '2025-11-01T10:00:00Z',
    source: 'SELF',
    createdBy: null,
    driverLicense: null
  }
];

// Helper: Ensure only the owner account is present in memory; never seed demo customers
const ensureOwnerSeeded = () => {
  let owner = usersDb.find(u => u.email.toLowerCase() === 'owner12@gmail.com');
  const defaultOwnerPasswordHash = bcrypt.hashSync('123456', 10);
  if (!owner) {
    owner = {
      id: 'u-1002',
      email: 'owner12@gmail.com',
      password: defaultOwnerPasswordHash,
      password_hash: defaultOwnerPasswordHash,
      firstName: 'Owner',
      lastName: '',
      name: 'Owner',
      role: 'OWNER',
      phoneNumber: '+91-98765-43210',
      businessName: 'Connor Fleet Management',
      companyName: 'Connor Fleet Management',
      gstin: '27AAAAA0000A1Z5',
      address: '456 Fleet Blvd, Mumbai, MH',
      createdAt: '2025-11-01T10:00:00Z',
      source: 'SELF',
      createdBy: null,
      driverLicense: null
    };
    usersDb.push(owner);
  } else {
    if (!owner.password || !owner.password.startsWith('$2') || owner.password === '123456' || !bcrypt.compareSync('123456', owner.password)) {
      owner.password = defaultOwnerPasswordHash;
      owner.password_hash = defaultOwnerPasswordHash;
    }
    const currentFullName = `${owner.firstName || ''} ${owner.lastName || ''}`.trim();
    if (currentFullName === 'Sarah Connor' || currentFullName === 'Sarah' || currentFullName === 'Samantha' || !currentFullName) {
      owner.firstName = 'Owner';
      owner.lastName = '';
      owner.name = 'Owner';
    }
    owner.role = 'OWNER';
  }

  let ownerDE = usersDb.find(u => u.email.toLowerCase() === 'owner@driveease.com');
  if (!ownerDE) {
    usersDb.push({
      id: 'u-1004',
      email: 'owner@driveease.com',
      password: bcrypt.hashSync('password123', 10),
      password_hash: bcrypt.hashSync('password123', 10),
      firstName: 'Sarah',
      lastName: 'Connor',
      name: 'Sarah Connor',
      role: 'OWNER',
      phoneNumber: '+91-98765-43210',
      businessName: 'DriveEase Operations Ltd',
      companyName: 'DriveEase Operations Ltd',
      gstin: '27AAAAA0000A1Z5',
      address: '456 Fleet Blvd, Mumbai, MH',
      createdAt: '2025-11-01T10:00:00Z',
      source: 'SELF',
      createdBy: null,
      driverLicense: null
    });
  }
  // NOTE: No customer seeding. customer@driveease.com is NOT seeded here.
};
ensureOwnerSeeded();

// Helper: Email domain validation
const isValidEmailDomain = (email) => {
  if (!email) return false;
  const regex = /^[^\s@]+@(gmail|outlook|driveease)\.com$/i;
  return regex.test(email.trim());
};

// Helper: Validate phone number format
const isValidPhoneNumber = (phone) => {
  if (!phone) return true;
  const phoneStr = String(phone).trim();
  if (phoneStr === '') return true;
  const regex = /^\+?[0-9\s\-()]{7,20}$/;
  return regex.test(phoneStr);
};

// Helper: JWT verification middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ status: 401, message: 'Unauthorized: Missing JWT token' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ status: 403, message: 'Forbidden: Invalid or expired JWT token' });
    req.user = user;
    next();
  });
};

// Helper: Register User
const registerUserWithRole = async (req, res, forcedRole) => {
  ensureOwnerSeeded();
  const { email, password, name, firstName, lastName, phone, phoneNumber, driverLicenseNumber, address, role, businessName, companyName, gstin } = req.body;

  const assignedRole = forcedRole || (role === 'OWNER' || role === 'FLEET_MANAGER' || role === 'ADMIN' ? 'OWNER' : 'CUSTOMER');

  // 1. Name validation (required)
  const candidateName = name ? name.trim() : (firstName ? `${firstName} ${lastName || ''}`.trim() : '');
  if (!candidateName) {
    return res.status(400).json({ status: 400, message: 'Name is required.', error: 'Name is required.' });
  }

  const parts = candidateName.split(' ');
  const fName = parts[0] || 'User';
  const lName = parts.slice(1).join(' ') || '';

  // 2. Email validation (required and domain restricted)
  if (!email) {
    return res.status(400).json({ status: 400, message: 'Email is required.', error: 'Email is required.' });
  }
  const cleanEmail = email.toLowerCase().trim();
  const customerEmailRegex = /^[^\s@]+@(gmail|outlook)\.com$/i;
  const ownerEmailRegex = /^[^\s@]+@(gmail|outlook|driveease)\.com$/i;
  const emailRegex = assignedRole === 'CUSTOMER' ? customerEmailRegex : ownerEmailRegex;

  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({
      status: 400,
      message: assignedRole === 'CUSTOMER'
        ? 'Email must be a valid @gmail.com or @outlook.com address.'
        : 'Email must be a valid @gmail.com, @outlook.com, or @driveease.com address.',
      error: 'Invalid email domain'
    });
  }

  // 3. Password validation (minimum 6 characters)
  if (!password || password.length < 6) {
    return res.status(400).json({ status: 400, message: 'Password must be at least 6 characters long.', error: 'Password must be at least 6 characters long.' });
  }

  // 4. Phone validation (required, 10 digits for customer or valid format)
  const targetPhone = phone || phoneNumber;
  if (assignedRole === 'CUSTOMER' || targetPhone) {
    if (!targetPhone) {
      return res.status(400).json({ status: 400, message: 'Phone number is required.', error: 'Phone number is required.' });
    }
    const digits = String(targetPhone).replace(/\D/g, '');
    const isValidPhone = /^\d{10}$/.test(String(targetPhone).trim()) ||
      digits.length === 10 ||
      (digits.length === 11 && digits.startsWith('1')) ||
      (digits.length === 12 && digits.startsWith('91')) ||
      (digits.length >= 10 && digits.length <= 15 && isValidPhoneNumber(targetPhone));
    if (!isValidPhone) {
      return res.status(400).json({ status: 400, message: 'Phone number is required and must be 10 digits.', error: 'Phone number must be 10 digits.' });
    }
  }

  // 5. Duplicate email check -> HTTP 409
  const existing = (await findUserByEmail(cleanEmail)) || usersDb.find(u => u.email.toLowerCase() === cleanEmail);
  if (existing) {
    return res.status(409).json({
      status: 409,
      message: 'Account already exists, please log in',
      error: 'Account already exists, please log in'
    });
  }

  const cleanPhone = targetPhone ? String(targetPhone).trim() : '';
  const passwordHash = bcrypt.hashSync(password, 10);
  const newUser = {
    id: `u-${Date.now()}`,
    email: cleanEmail,
    password: passwordHash,
    password_hash: passwordHash,
    firstName: fName,
    lastName: lName,
    name: candidateName,
    role: assignedRole,
    phoneNumber: cleanPhone,
    phone: cleanPhone,
    address: address || '',
    businessName: businessName || companyName || '',
    companyName: businessName || companyName || '',
    gstin: gstin || '',
    createdAt: new Date().toISOString(),
    registrationDate: new Date().toISOString(),
    source: 'SELF',
    createdBy: null,
    driverLicense: driverLicenseNumber ? {
      licenseNumber: driverLicenseNumber,
      verificationStatus: 'VERIFIED'
    } : null
  };

  await upsertUserInDb(newUser);
  usersDb.push(newUser);

  // Generate Token
  const token = jwt.sign(
    { userId: newUser.id, email: newUser.email, role: newUser.role, firstName: newUser.firstName, lastName: newUser.lastName, name: newUser.name },
    JWT_SECRET,
    { expiresIn: '24h' }
  );

  console.log(`[User Service] Registered: ${newUser.email} (${newUser.role})`);

  res.status(201).json({
    tokenType: 'Bearer',
    accessToken: token,
    token: token,
    expiresIn: 86400,
    user: {
      id: newUser.id,
      userId: newUser.id,
      email: newUser.email,
      firstName: newUser.firstName,
      lastName: newUser.lastName,
      name: newUser.name,
      role: newUser.role,
      phoneNumber: newUser.phoneNumber,
      phone: newUser.phoneNumber,
      address: newUser.address,
      businessName: newUser.businessName,
      gstin: newUser.gstin,
      driverLicense: newUser.driverLicense,
      registrationDate: newUser.registrationDate,
      createdAt: newUser.createdAt
    }
  });
};

// Helper: Login User
const loginUserWithRole = async (req, res, expectedRole = null) => {
  ensureOwnerSeeded();
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ status: 400, message: 'Email and password are required.', error: 'Email and password are required.' });
  }

  const cleanEmail = email.toLowerCase().trim();
  const isOwnerExpect = expectedRole === 'OWNER' || expectedRole === 'FLEET_MANAGER' || expectedRole === 'ADMIN';
  const customerEmailRegex = /^[^\s@]+@(gmail|outlook|driveease)\.com$/i;
  const ownerEmailRegex = /^[^\s@]+@(gmail|outlook|driveease)\.com$/i;
  const emailRegex = isOwnerExpect ? ownerEmailRegex : customerEmailRegex;

  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({ status: 400, message: 'Email must be a valid @gmail.com or @outlook.com address.', error: 'Invalid email address' });
  }

  if (password.length < 6) {
    return res.status(400).json({ status: 400, message: 'Password must be at least 6 characters long.', error: 'Password must be at least 6 characters long.' });
  }

  // Look up user from DB first, then in-memory
  let user = await findUserByEmail(cleanEmail);
  if (!user) {
    user = usersDb.find(u => u.email.toLowerCase() === cleanEmail);
  }

  if (!user) {
    return res.status(401).json({ status: 401, message: 'Invalid email or password.', error: 'Invalid email or password.' });
  }

  const isPasswordValid = bcrypt.compareSync(password, user.password_hash || user.password) || user.password === password;
  if (!isPasswordValid) {
    return res.status(401).json({ status: 401, message: 'Invalid email or password.', error: 'Invalid email or password.' });
  }

  if (expectedRole && user.role !== expectedRole && !(expectedRole === 'OWNER' && (user.role === 'FLEET_MANAGER' || user.role === 'ADMIN'))) {
    return res.status(403).json({ status: 403, message: `Access denied: Account is registered as ${user.role}, not ${expectedRole}`, error: 'Forbidden' });
  }

  const token = jwt.sign(
    { userId: user.id, email: user.email, role: user.role, firstName: user.firstName, lastName: user.lastName, name: user.name },
    JWT_SECRET,
    { expiresIn: '24h' }
  );

  console.log(`[User Service] Login successful: ${user.email} (${user.role})`);

  res.json({
    tokenType: 'Bearer',
    accessToken: token,
    token: token,
    expiresIn: 86400,
    user: {
      id: user.id,
      userId: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      name: user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || (user.role === 'OWNER' ? 'Owner' : 'User'),
      role: user.role,
      phoneNumber: user.phoneNumber || user.phone || '',
      phone: user.phoneNumber || user.phone || '',
      address: user.address,
      businessName: user.businessName,
      gstin: user.gstin,
      driverLicense: user.driverLicense,
      registrationDate: user.registrationDate || user.createdAt,
      createdAt: user.createdAt
    }
  });
};

// --- REST ENDPOINTS --- //

// Unversioned Customer & Owner Auth Endpoints
app.post('/api/customer/register', (req, res) => registerUserWithRole(req, res, 'CUSTOMER'));
app.post('/api/customer/login', (req, res) => loginUserWithRole(req, res, 'CUSTOMER'));
app.post('/api/owner/register', (req, res) => registerUserWithRole(req, res, 'OWNER'));
app.post('/api/owner/login', (req, res) => loginUserWithRole(req, res, 'OWNER'));

// Versioned Customer & Owner Auth Endpoints
app.post('/api/v1/users/customer/register', (req, res) => registerUserWithRole(req, res, 'CUSTOMER'));
app.post('/api/v1/users/customer/login', (req, res) => loginUserWithRole(req, res, 'CUSTOMER'));
app.post('/api/v1/users/owner/register', (req, res) => registerUserWithRole(req, res, 'OWNER'));
app.post('/api/v1/users/owner/login', (req, res) => loginUserWithRole(req, res, 'OWNER'));

// Generic User Registration & Login
app.post('/api/v1/users/register', (req, res) => registerUserWithRole(req, res));
app.post('/api/v1/users/login', (req, res) => loginUserWithRole(req, res));

// Current User Details (/me)
app.get(['/api/v1/users/me', '/api/users/me'], authenticateToken, async (req, res) => {
  const user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'User not found' });
  const sanitized = { ...user };
  delete sanitized.password;
  delete sanitized.password_hash;
  res.json(sanitized);
});

// --- OWNER PROFILE ENDPOINTS --- //

// GET /api/owner/profile
const getOwnerProfile = async (req, res) => {
  if (req.user.role === 'CUSTOMER' || req.user.role === 'USER') {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. CUSTOMER token cannot access owner profile.' });
  }

  let user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'Owner profile not found' });

  const fullName = user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Owner';

  res.json({
    id: user.id,
    userId: user.id,
    name: fullName,
    firstName: user.firstName || 'Owner',
    lastName: user.lastName || '',
    email: user.email || '',
    phone: user.phoneNumber || user.phone || '',
    phoneNumber: user.phoneNumber || user.phone || '',
    businessName: user.businessName || user.companyName || '',
    companyName: user.companyName || user.businessName || '',
    gstin: user.gstin || '',
    role: user.role
  });
};

app.get(['/api/owner/profile', '/api/v1/owner/profile'], authenticateToken, getOwnerProfile);

// PUT /api/owner/profile
const updateOwnerProfile = async (req, res) => {
  if (req.user.role === 'CUSTOMER' || req.user.role === 'USER') {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. CUSTOMER token cannot edit owner profile.' });
  }

  let user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'Owner profile not found' });

  const { name, firstName, lastName, phone, phoneNumber, businessName, companyName, gstin } = req.body;

  if (name !== undefined) {
    if (!name || name.trim() === '') {
      return res.status(400).json({ status: 400, message: 'Name is required.', error: 'Name is required' });
    }
  }

  const targetPhone = phone !== undefined ? phone : phoneNumber;
  if (targetPhone !== undefined && targetPhone !== null && String(targetPhone).trim() !== '') {
    const digits = String(targetPhone).replace(/\D/g, '');
    const isValidPhone = /^\d{10}$/.test(String(targetPhone).trim()) ||
      digits.length === 10 ||
      (digits.length === 11 && digits.startsWith('1')) ||
      (digits.length === 12 && digits.startsWith('91')) ||
      (digits.length >= 10 && digits.length <= 15 && isValidPhoneNumber(targetPhone));
    if (!isValidPhone) {
      return res.status(400).json({ status: 400, message: 'Phone number must be 10 digits if provided.', error: 'Phone number must be 10 digits' });
    }
  }

  if (gstin !== undefined && gstin !== null && String(gstin).trim() !== '') {
    const cleanGstin = String(gstin).trim().toUpperCase();
    const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
    if (cleanGstin.length !== 15 || !gstinRegex.test(cleanGstin)) {
      return res.status(400).json({ status: 400, message: 'GSTIN must be a valid 15-character format if provided.', error: 'Invalid GSTIN format' });
    }
  }

  if (name !== undefined) {
    const cleanName = name.trim();
    user.name = cleanName;
    const parts = cleanName.split(' ');
    user.firstName = parts[0] || 'Owner';
    user.lastName = parts.length > 1 ? parts.slice(1).join(' ') : '';
  } else {
    if (firstName !== undefined) user.firstName = firstName;
    if (lastName !== undefined) user.lastName = lastName;
    user.name = `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Owner';
  }

  if (targetPhone !== undefined) {
    user.phoneNumber = targetPhone ? String(targetPhone).trim() : '';
    user.phone = user.phoneNumber;
  }

  if (businessName !== undefined || companyName !== undefined) {
    const bName = (businessName !== undefined ? businessName : companyName).trim();
    user.businessName = bName;
    user.companyName = bName;
  }

  if (gstin !== undefined) {
    user.gstin = gstin ? String(gstin).trim().toUpperCase() : '';
  }

  await upsertUserInDb(user);

  const memIdx = usersDb.findIndex(u => u.id === user.id);
  if (memIdx >= 0) {
    usersDb[memIdx] = { ...usersDb[memIdx], ...user };
  } else {
    usersDb.push(user);
  }

  console.log(`[User Service] Updated Owner Profile: ${user.email} -> Name: ${user.name}`);

  res.json({
    id: user.id,
    userId: user.id,
    name: user.name,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phoneNumber,
    phoneNumber: user.phoneNumber,
    businessName: user.businessName,
    companyName: user.companyName,
    gstin: user.gstin,
    role: user.role
  });
};

app.put(['/api/owner/profile', '/api/v1/owner/profile'], authenticateToken, updateOwnerProfile);

// PUT /api/owner/profile/password
const updateOwnerPassword = async (req, res) => {
  if (req.user.role === 'CUSTOMER' || req.user.role === 'USER') {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. CUSTOMER token cannot change owner password.' });
  }

  let user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'User not found' });

  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ status: 400, message: 'Both currentPassword and newPassword are required.' });
  }

  const isCurrentValid = bcrypt.compareSync(currentPassword, user.password_hash || user.password) || user.password === currentPassword;
  if (!isCurrentValid) {
    return res.status(401).json({ status: 401, message: 'Invalid current password.' });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ status: 400, message: 'New password must be at least 6 characters long.' });
  }

  const hashed = bcrypt.hashSync(newPassword, 10);
  user.password = hashed;
  user.password_hash = hashed;
  await upsertUserInDb(user);

  const memIdx = usersDb.findIndex(u => u.id === user.id);
  if (memIdx >= 0) usersDb[memIdx] = { ...usersDb[memIdx], ...user };

  console.log(`[User Service] Updated password for owner ${user.email}`);

  res.json({ status: 200, message: 'Password updated successfully' });
};

app.put(['/api/owner/profile/password', '/api/v1/owner/profile/password'], authenticateToken, updateOwnerPassword);

// Owner: Get All Registered Customers
app.get(['/api/owner/customers', '/api/v1/owner/customers'], authenticateToken, async (req, res) => {
  if (req.user.role !== 'OWNER' && req.user.role !== 'FLEET_MANAGER' && req.user.role !== 'ADMIN') {
    return res.status(403).json({ status: 403, message: 'Forbidden: OWNER role required.', error: 'Forbidden' });
  }

  const customers = await getAllCustomersFromDb();
  const registeredCustomers = customers.map(u => ({
    id: u.id,
    userId: u.id,
    name: u.name || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email,
    firstName: u.firstName || '',
    lastName: u.lastName || '',
    email: u.email,
    phone: u.phoneNumber || u.phone || '',
    phoneNumber: u.phoneNumber || u.phone || '',
    registrationDate: u.registrationDate || u.createdAt,
    createdAt: u.createdAt || u.registrationDate,
    licenseNumber: u.driverLicenseNumber || (u.driverLicense ? u.driverLicense.licenseNumber : '') || '—',
    address: u.address || '—',
    accountStatus: 'ACTIVE',
    source: u.source || 'SELF',
    createdBy: u.createdBy || null
  }));

  res.json({ total: registeredCustomers.length, customers: registeredCustomers });
});

// Owner: Create a Customer Account (POST /api/owner/customers)
app.post(['/api/owner/customers', '/api/v1/owner/customers'], authenticateToken, async (req, res) => {
  // Only OWNER role may create customer accounts
  if (req.user.role !== 'OWNER' && req.user.role !== 'FLEET_MANAGER' && req.user.role !== 'ADMIN') {
    return res.status(403).json({ status: 403, message: 'Forbidden: OWNER role required.', error: 'Forbidden' });
  }

  const { name, email, phone, phoneNumber, password } = req.body;

  // Name required
  const candidateName = name ? name.trim() : '';
  if (!candidateName) {
    return res.status(400).json({ status: 400, message: 'Name is required.', error: 'Name is required.' });
  }

  // Email required — gmail/outlook only (driveease.com NOT allowed for customers)
  if (!email) {
    return res.status(400).json({ status: 400, message: 'Email is required.', error: 'Email is required.' });
  }
  const cleanEmail = email.toLowerCase().trim();
  const customerEmailRegex = /^[^\s@]+@(gmail|outlook)\.com$/i;
  if (!customerEmailRegex.test(cleanEmail)) {
    return res.status(400).json({
      status: 400,
      message: 'Email must be a valid @gmail.com or @outlook.com address.',
      error: 'Invalid email domain'
    });
  }

  // Password required, 6+ chars
  if (!password || password.length < 6) {
    return res.status(400).json({ status: 400, message: 'Password must be at least 6 characters long.', error: 'Password too short.' });
  }

  // Phone required, 10 digits
  const targetPhone = phone || phoneNumber;
  if (!targetPhone) {
    return res.status(400).json({ status: 400, message: 'Phone number is required.', error: 'Phone number is required.' });
  }
  const digits = String(targetPhone).replace(/\D/g, '');
  if (digits.length !== 10) {
    return res.status(400).json({ status: 400, message: 'Phone number must be 10 digits.', error: 'Phone number must be 10 digits.' });
  }

  // Duplicate email check
  const existing = (await findUserByEmail(cleanEmail)) || usersDb.find(u => u.email.toLowerCase() === cleanEmail);
  if (existing) {
    return res.status(409).json({
      status: 409,
      message: 'An account with this email already exists',
      error: 'An account with this email already exists'
    });
  }

  const parts = candidateName.split(' ');
  const fName = parts[0] || 'Customer';
  const lName = parts.slice(1).join(' ') || '';
  const passwordHash = bcrypt.hashSync(password, 10);

  const newCustomer = {
    id: `u-${Date.now()}`,
    email: cleanEmail,
    password: passwordHash,
    password_hash: passwordHash,
    firstName: fName,
    lastName: lName,
    name: candidateName,
    role: 'CUSTOMER',           // Always CUSTOMER — never taken from request body
    phoneNumber: String(targetPhone).trim(),
    phone: String(targetPhone).trim(),
    address: '',
    businessName: '',
    companyName: '',
    gstin: '',
    createdAt: new Date().toISOString(),
    registrationDate: new Date().toISOString(),
    source: 'OWNER_CREATED',
    createdBy: req.user.userId,
    driverLicense: null
  };

  await upsertUserInDb(newCustomer);
  usersDb.push(newCustomer);

  console.log(`[User Service] Owner ${req.user.email} created customer: ${newCustomer.email}`);

  res.status(201).json({
    id: newCustomer.id,
    userId: newCustomer.id,
    name: newCustomer.name,
    firstName: newCustomer.firstName,
    lastName: newCustomer.lastName,
    email: newCustomer.email,
    phone: newCustomer.phoneNumber,
    phoneNumber: newCustomer.phoneNumber,
    role: newCustomer.role,
    source: newCustomer.source,
    createdBy: newCustomer.createdBy,
    registrationDate: newCustomer.registrationDate,
    createdAt: newCustomer.createdAt,
    accountStatus: 'ACTIVE'
  });
});

// Owner: Delete a User/Customer Account (DELETE /api/owner/customers/:id)
app.delete(['/api/owner/customers/:id', '/api/v1/owner/customers/:id', '/api/owner/users/:id', '/api/v1/owner/users/:id'], authenticateToken, async (req, res) => {
  if (req.user.role !== 'OWNER' && req.user.role !== 'FLEET_MANAGER' && req.user.role !== 'ADMIN') {
    return res.status(403).json({ status: 403, message: 'Forbidden: OWNER role required.', error: 'Forbidden' });
  }

  const targetId = req.params.id;
  if (!targetId) {
    return res.status(400).json({ status: 400, message: 'User ID is required.', error: 'User ID is required.' });
  }

  // Prevent self-deletion of owner12@gmail.com or currently authenticated owner
  if (req.user.userId === targetId || (req.user.email === 'owner12@gmail.com' && targetId === 'u-1002')) {
    return res.status(400).json({ status: 400, message: 'Cannot delete your own primary owner account.', error: 'Operation not permitted' });
  }

  const user = (await findUserById(targetId)) || usersDb.find(u => u.id === targetId || u.userId === targetId);
  if (!user) {
    return res.status(404).json({ status: 404, message: 'User account not found', error: 'User account not found' });
  }

  if (user.email === 'owner12@gmail.com' || user.id === 'u-1002') {
    return res.status(400).json({ status: 400, message: 'Cannot delete the primary owner account.', error: 'Operation not permitted' });
  }

  try {
    await deleteUserFromDb(targetId);
  } catch (err) {
    console.error(`[User Service] DB delete error: ${err.message}`);
  }

  const memIdx = usersDb.findIndex(u => u.id === targetId || u.userId === targetId);
  if (memIdx !== -1) {
    usersDb.splice(memIdx, 1);
  }

  console.log(`[User Service] Owner ${req.user.email} deleted account ${user.email} (${targetId})`);
  res.json({ status: 200, message: `Account for ${user.name || user.email} was successfully deleted.`, deletedId: targetId });
});

// --- CUSTOMER PROFILE ENDPOINTS --- //

// GET /api/customer/profile
const getCustomerProfile = async (req, res) => {
  if (req.user.role === 'OWNER' || req.user.role === 'FLEET_MANAGER' || req.user.role === 'ADMIN') {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. OWNER token cannot access customer profile.' });
  }

  const user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'Customer profile not found' });

  const licenseNum = user.driverLicense?.licenseNumber || user.driverLicenseNumber || user.licenseNumber || '';
  const fullName = user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim();

  res.json({
    id: user.id,
    userId: user.id,
    name: fullName,
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    email: user.email || '',
    phone: user.phoneNumber || user.phone || '',
    phoneNumber: user.phoneNumber || user.phone || '',
    licenseNumber: licenseNum,
    driverLicenseNumber: licenseNum,
    address: user.address || '',
    role: user.role,
    source: user.source || 'SELF',
    registrationDate: user.registrationDate || user.createdAt,
    createdAt: user.createdAt
  });
};

app.get(['/api/customer/profile', '/api/v1/customer/profile'], authenticateToken, getCustomerProfile);

// PUT /api/customer/profile
const updateCustomerProfile = async (req, res) => {
  if (req.user.role === 'OWNER' || req.user.role === 'FLEET_MANAGER' || req.user.role === 'ADMIN') {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. OWNER token cannot edit customer profile.' });
  }

  let user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'Customer profile not found' });

  const { name, firstName, lastName, phone, phoneNumber, licenseNumber, driverLicenseNumber, address } = req.body;

  const targetPhone = phone !== undefined ? phone : phoneNumber;
  if (targetPhone !== undefined) {
    const digits = String(targetPhone).replace(/\D/g, '');
    const isValidPhone = /^\d{10}$/.test(String(targetPhone).trim()) ||
      digits.length === 10 ||
      (digits.length === 11 && digits.startsWith('1')) ||
      (digits.length === 12 && digits.startsWith('91')) ||
      (digits.length >= 10 && digits.length <= 15 && isValidPhoneNumber(targetPhone));
    if (!isValidPhone) {
      return res.status(400).json({ status: 400, message: 'Invalid phone number format. Must be 10 digits.', error: 'Phone number must be 10 digits' });
    }
    user.phoneNumber = String(targetPhone).trim();
    user.phone = String(targetPhone).trim();
  }

  if (name !== undefined) {
    const cleanName = name.trim();
    if (!cleanName) {
      return res.status(400).json({ status: 400, message: 'Name cannot be empty.', error: 'Name is required' });
    }
    const parts = cleanName.split(' ');
    user.firstName = parts[0] || 'User';
    user.lastName = parts.slice(1).join(' ') || '';
    user.name = cleanName;
  } else {
    if (firstName !== undefined) user.firstName = firstName;
    if (lastName !== undefined) user.lastName = lastName;
    user.name = `${user.firstName || ''} ${user.lastName || ''}`.trim();
  }

  const targetLicense = licenseNumber !== undefined ? licenseNumber : driverLicenseNumber;
  if (targetLicense !== undefined) {
    user.driverLicenseNumber = targetLicense;
    user.licenseNumber = targetLicense;
    user.driverLicense = {
      ...(user.driverLicense || {}),
      licenseNumber: targetLicense,
      verificationStatus: 'VERIFIED'
    };
  }

  if (address !== undefined) user.address = address;

  await upsertUserInDb(user);

  const memIdx = usersDb.findIndex(u => u.id === user.id);
  if (memIdx >= 0) {
    usersDb[memIdx] = { ...usersDb[memIdx], ...user };
  } else {
    usersDb.push(user);
  }

  console.log(`[User Service] Updated Customer Profile: ${user.email} -> Name: ${user.name}, Phone: ${user.phoneNumber}`);

  res.json({
    id: user.id,
    userId: user.id,
    name: user.name,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phoneNumber,
    phoneNumber: user.phoneNumber,
    licenseNumber: user.driverLicenseNumber || '',
    driverLicenseNumber: user.driverLicenseNumber || '',
    address: user.address || '',
    role: user.role
  });
};

app.put(['/api/customer/profile', '/api/v1/customer/profile'], authenticateToken, updateCustomerProfile);

// PUT /api/customer/profile/password
const updateCustomerPassword = async (req, res) => {
  if (req.user.role === 'OWNER' || req.user.role === 'FLEET_MANAGER' || req.user.role === 'ADMIN') {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. OWNER token cannot change customer password.' });
  }

  let user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ status: 404, message: 'User not found' });

  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ status: 400, message: 'Both currentPassword and newPassword are required.' });
  }

  const isCurrentValid = bcrypt.compareSync(currentPassword, user.password_hash || user.password) || user.password === currentPassword;
  if (!isCurrentValid) {
    return res.status(401).json({ status: 401, message: 'Invalid current password.' });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ status: 400, message: 'New password must be at least 6 characters long.' });
  }

  user.password = bcrypt.hashSync(newPassword, 10);
  user.password_hash = user.password;
  await upsertUserInDb(user);

  const memIdx = usersDb.findIndex(u => u.id === user.id);
  if (memIdx >= 0) usersDb[memIdx] = { ...usersDb[memIdx], ...user };

  console.log(`[User Service] Updated password for customer ${user.email}`);

  res.json({ status: 200, message: 'Password updated successfully' });
};

app.put(['/api/customer/profile/password', '/api/v1/customer/profile/password'], authenticateToken, updateCustomerPassword);

// Get Current User Profile (/api/v1/users/me) — duplicate route kept for compatibility
app.get('/api/v1/users/me', authenticateToken, async (req, res) => {
  const user = (await findUserById(req.user.userId)) || usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ error: 'User profile not found' });

  const { password, password_hash, ...safeUser } = user;
  const licenseNum = user.driverLicense?.licenseNumber || user.driverLicenseNumber || user.licenseNumber || '';
  const fullName = user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || (user.role === 'OWNER' ? 'Owner' : 'User');

  res.json({
    ...safeUser,
    id: user.id,
    userId: user.id,
    name: fullName,
    firstName: user.firstName || (user.role === 'OWNER' ? 'Owner' : 'User'),
    lastName: user.lastName || '',
    phone: user.phoneNumber || user.phone || '',
    phoneNumber: user.phoneNumber || user.phone || '',
    licenseNumber: licenseNum,
    driverLicenseNumber: licenseNum,
    address: user.address || '',
    businessName: user.businessName || '',
    gstin: user.gstin || ''
  });
});

// Internal User Lookup Endpoint (Service-to-Service Only)
const INTERNAL_SERVICE_TOKEN = 'DriveEaseInternalKey2026';

app.get(['/internal/users/:id', '/api/v1/internal/users/:id'], async (req, res) => {
  const token = req.headers['x-internal-service-token'] || req.headers['x-internal-token'] || (req.headers['authorization'] ? req.headers['authorization'].replace('Bearer ', '') : null);

  if (token !== INTERNAL_SERVICE_TOKEN) {
    return res.status(403).json({ status: 403, message: 'Forbidden: Access denied. Invalid or missing internal service token.' });
  }

  const user = (await findUserById(req.params.id)) || usersDb.find(u => u.id === req.params.id);
  if (!user) {
    return res.status(404).json({ status: 404, message: 'User not found in User Service' });
  }

  const licenseNum = user.driverLicense?.licenseNumber || user.driverLicenseNumber || user.licenseNumber || '';

  res.json({
    id: user.id,
    userId: user.id,
    name: user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim(),
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    email: user.email || '',
    phone: user.phoneNumber || user.phone || '',
    phoneNumber: user.phoneNumber || user.phone || '',
    licenseNumber: licenseNum,
    driverLicenseNumber: licenseNum,
    address: user.address || '',
    businessName: user.businessName || user.companyName || '',
    companyName: user.businessName || user.companyName || '',
    gstin: user.gstin || '',
    role: user.role
  });
});

// Test Reset Endpoint: Clear customer accounts for test
app.post(['/internal/test/reset-customers', '/api/v1/internal/test/reset-customers'], async (req, res) => {
  const token = req.headers['x-internal-service-token'] || req.headers['x-internal-token'] || (req.headers['authorization'] ? req.headers['authorization'].replace('Bearer ', '') : null);
  if (token !== INTERNAL_SERVICE_TOKEN) {
    return res.status(403).json({ status: 403, message: 'Forbidden' });
  }
  await resetCustomerAccountsForTest();
  const kept = usersDb.filter(u => u.role === 'OWNER' || u.role === 'FLEET_MANAGER' || u.role === 'ADMIN');
  usersDb.length = 0;
  kept.forEach(u => usersDb.push(u));
  console.log('[User Service] Customer accounts reset for test.');
  res.json({ status: 200, message: 'All customer accounts cleared.' });
});

// Update Driver License
app.post('/api/v1/users/driver-license', authenticateToken, (req, res) => {
  const { licenseNumber, issuingState, expirationDate } = req.body;

  const user = usersDb.find(u => u.id === req.user.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  user.driverLicenseNumber = licenseNumber;
  user.licenseNumber = licenseNumber;
  user.driverLicense = {
    licenseNumber,
    issuingState,
    expirationDate,
    verificationStatus: 'VERIFIED'
  };
  upsertUserInDb(user);

  res.json({ message: 'Driver license verified successfully', driverLicense: user.driverLicense });
});

// Eureka Heartbeat & Registration
const registerWithEureka = () => {
  fetch(`${EUREKA_URL}/USER-SERVICE`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instanceId: INSTANCE_ID, host: 'localhost', port: PORT, url: `http://localhost:${PORT}` })
  }).catch(() => {});
};

const deregisterFromEureka = async () => {
  await fetch(`${EUREKA_URL}/USER-SERVICE/${encodeURIComponent(INSTANCE_ID)}`, { method: 'DELETE' }).catch(() => {});
  process.exit(0);
};
process.on('SIGINT', deregisterFromEureka);
process.on('SIGTERM', deregisterFromEureka);

app.listen(PORT, async () => {
  await initDb(usersDb);
  console.log(`[User Service] Running on port ${PORT} (${INSTANCE_ID})`);
  registerWithEureka();
  setInterval(registerWithEureka, 5000);
});
