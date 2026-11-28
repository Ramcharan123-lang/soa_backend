const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'root',
  database: process.env.DB_NAME || 'driveease_db',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

// Helper to sanitize date strings or JSON
function mapRowToUser(row) {
  if (!row) return null;
  const fName = row.first_name || '';
  const lName = row.last_name || '';
  const fullName = `${fName} ${lName}`.trim() || (row.role === 'OWNER' ? 'Owner' : row.email);
  return {
    id: row.id,
    userId: row.id,
    email: row.email,
    password: row.password_hash || row.password,
    password_hash: row.password_hash || row.password,
    name: fullName,
    firstName: fName,
    lastName: lName,
    role: row.role,
    phoneNumber: row.phone_number || '',
    phone: row.phone_number || '',
    businessName: row.business_name || row.company_name || '',
    companyName: row.company_name || row.business_name || '',
    gstin: row.gstin || '',
    address: row.address || '',
    driverLicenseNumber: row.driver_license_number || (row.driver_license ? row.driver_license.licenseNumber : ''),
    driverLicense: row.driver_license || (row.driver_license_number ? {
      licenseNumber: row.driver_license_number,
      verificationStatus: 'VERIFIED'
    } : null),
    source: row.source || 'SELF',
    createdBy: row.created_by || null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    registrationDate: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString()
  };
}

async function initDb(usersDb) {
  try {
    const client = await pool.connect();
    console.log('[User Service DB] Connected to PostgreSQL with username "root"');

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(100) PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'CUSTOMER',
        phone_number VARCHAR(50),
        business_name VARCHAR(255),
        company_name VARCHAR(255),
        gstin VARCHAR(50),
        address TEXT,
        driver_license_number VARCHAR(50),
        driver_license JSONB,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Add source and created_by columns if not already present
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS source VARCHAR(20) DEFAULT 'SELF';`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by VARCHAR(100);`);

    // Requirement 2: Owner account seeded on startup
    // Email: owner12@gmail.com, Password: 123456 (hashed with BCrypt, never plain text), Role: OWNER, Name: Owner
    const defaultOwnerHash = bcrypt.hashSync('123456', 10);
    const ownerRes = await client.query("SELECT * FROM users WHERE LOWER(email) = 'owner12@gmail.com'");

    if (ownerRes.rows.length === 0) {
      await client.query(`
        INSERT INTO users (
          id, email, password_hash, first_name, last_name, role, phone_number,
          business_name, company_name, gstin, address, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
      `, [
        'u-1002',
        'owner12@gmail.com',
        defaultOwnerHash,
        'Owner',
        '',
        'OWNER',
        '+91-98765-43210',
        'Connor Fleet Management',
        'Connor Fleet Management',
        '27AAAAA0000A1Z5',
        '456 Fleet Blvd, Mumbai, MH'
      ]);
      console.log('[User Service DB] Seeded owner12@gmail.com with profile name "Owner" and BCrypt hash.');
    } else {
      const existingOwner = ownerRes.rows[0];
      let needsUpdate = false;
      let newHash = existingOwner.password_hash;
      let newFirstName = existingOwner.first_name;
      let newLastName = existingOwner.last_name;

      // Update password if it is plain text '123456' or not a bcrypt hash of '123456'
      if (!existingOwner.password_hash || !existingOwner.password_hash.startsWith('$2') || existingOwner.password_hash === '123456' || !bcrypt.compareSync('123456', existingOwner.password_hash)) {
        newHash = defaultOwnerHash;
        needsUpdate = true;
      }

      // Update name if from earlier testing seeds ('Sarah', 'Sarah Connor', 'Samantha', 'Samantha Connor')
      const currentFullName = `${existingOwner.first_name || ''} ${existingOwner.last_name || ''}`.trim();
      if (
        currentFullName === 'Sarah Connor' || 
        currentFullName === 'Sarah' || 
        currentFullName === 'Samantha Connor' || 
        currentFullName === 'Samantha' ||
        !currentFullName
      ) {
        newFirstName = 'Owner';
        newLastName = '';
        needsUpdate = true;
      }

      if (existingOwner.role !== 'OWNER') {
        needsUpdate = true;
      }

      if (needsUpdate) {
        await client.query(`
          UPDATE users SET
            password_hash = $1,
            first_name = $2,
            last_name = $3,
            role = 'OWNER',
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $4
        `, [newHash, newFirstName, newLastName, existingOwner.id]);
        console.log('[User Service DB] Updated existing owner12@gmail.com from earlier testing to BCrypt hash and/or name "Owner".');
      }
    }

    // Secondary owner demo if needed
    const deOwnerRes = await client.query("SELECT * FROM users WHERE LOWER(email) = 'owner@driveease.com'");
    if (deOwnerRes.rows.length === 0) {
      await client.query(`
        INSERT INTO users (
          id, email, password_hash, first_name, last_name, role, phone_number,
          business_name, company_name, gstin, address, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
      `, [
        'u-1004',
        'owner@driveease.com',
        bcrypt.hashSync('password123', 10),
        'Sarah',
        'Connor',
        'OWNER',
        '+91-98765-43210',
        'DriveEase Operations Ltd',
        'DriveEase Operations Ltd',
        '27AAAAA0000A1Z5',
        '456 Fleet Blvd, Mumbai, MH'
      ]);
    }

    // Reload all users from database into memory
    const res = await client.query('SELECT * FROM users ORDER BY created_at ASC');
    usersDb.length = 0;
    res.rows.forEach(r => usersDb.push(mapRowToUser(r)));
    console.log(`[User Service DB] Loaded ${usersDb.length} users from PostgreSQL.`);

    client.release();
  } catch (err) {
    console.error('[User Service DB] Error initializing PostgreSQL DB:', err.message);
  }
}

async function findUserByEmail(email) {
  if (!email) return null;
  const res = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email.trim()]);
  if (res.rows.length === 0) return null;
  return mapRowToUser(res.rows[0]);
}

async function findUserById(id) {
  if (!id) return null;
  const res = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  if (res.rows.length === 0) return null;
  return mapRowToUser(res.rows[0]);
}

async function getAllCustomersFromDb() {
  const res = await pool.query("SELECT * FROM users WHERE role IN ('CUSTOMER', 'USER') ORDER BY created_at ASC");
  return res.rows.map(mapRowToUser);
}

async function resetCustomerAccountsForTest() {
  await pool.query("DELETE FROM users WHERE role IN ('CUSTOMER', 'USER')");
}

async function upsertUserInDb(u) {
  try {
    const fName = u.firstName !== undefined ? u.firstName : (u.name ? u.name.split(' ')[0] : 'User');
    const lName = u.lastName !== undefined ? u.lastName : (u.name && u.name.split(' ').length > 1 ? u.name.split(' ').slice(1).join(' ') : '');
    const phone = u.phoneNumber || u.phone || null;

    await pool.query(`
      INSERT INTO users (
        id, email, password_hash, first_name, last_name, role, phone_number,
        business_name, company_name, gstin, address, driver_license_number, driver_license, source, created_by, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        password_hash = EXCLUDED.password_hash,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        role = EXCLUDED.role,
        phone_number = EXCLUDED.phone_number,
        business_name = EXCLUDED.business_name,
        company_name = EXCLUDED.company_name,
        gstin = EXCLUDED.gstin,
        address = EXCLUDED.address,
        driver_license_number = EXCLUDED.driver_license_number,
        driver_license = EXCLUDED.driver_license,
        source = EXCLUDED.source,
        created_by = EXCLUDED.created_by,
        updated_at = CURRENT_TIMESTAMP;
    `, [
      u.id,
      u.email,
      u.password_hash || u.password,
      fName,
      lName,
      u.role || 'CUSTOMER',
      phone,
      u.businessName || u.companyName || null,
      u.companyName || u.businessName || null,
      u.gstin || null,
      u.address || null,
      u.driverLicenseNumber || (u.driverLicense ? u.driverLicense.licenseNumber : null),
      u.driverLicense ? JSON.stringify(u.driverLicense) : null,
      u.source || 'SELF',
      u.createdBy || null,
      u.createdAt || new Date().toISOString()
    ]);
  } catch (err) {
    console.error('[User Service DB] Error upserting user in PostgreSQL:', err.message);
    throw err;
  }
}

async function deleteUserFromDb(id) {
  try {
    await pool.query('DELETE FROM users WHERE id = $1', [id]);
    console.log(`[User Service DB] Deleted user ${id} from PostgreSQL.`);
  } catch (err) {
    console.error(`[User Service DB] Error deleting user ${id}:`, err.message);
    throw err;
  }
}

module.exports = {
  pool,
  initDb,
  upsertUserInDb,
  deleteUserFromDb,
  mapRowToUser,
  findUserByEmail,
  findUserById,
  getAllCustomersFromDb,
  resetCustomerAccountsForTest
};
