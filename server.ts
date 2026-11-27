import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  getActiveMysqlConfig,
  isMysqlConfigured,
  getMysqlPool,
  setRuntimeMysqlConfig,
  clearRuntimeMysqlConfig,
  testMysqlConnection,
  setupMysqlTables,
  upsertMysqlRows,
  replaceMysqlTableRows,
  deleteMysqlRow,
  readAdminUsersFromMysql,
  readAllFromMysql,
  resolveTableName,
  REQUIRED_TABLES,
} from './server/mysql';

import {
  ServerAdminUser,
  hashPassword,
  verifyPassword,
  timingSafeStringEqual,
  sanitizeAdminUser,
  signAuthToken,
  getEnvAdminConfig,
  buildEnvSuperAdmin,
  getClientIp,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
  createAuthMiddleware,
  requireRoles,
} from './server/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

// Body parser
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Data directory & store paths
const ROOT_DIR = path.resolve(__dirname);
const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const MYSQL_SCHEMA_PATH = path.join(PUBLIC_DIR, 'mysql-schema.sql');
const ENV_PATH = path.join(ROOT_DIR, '.env');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(PUBLIC_DIR)) {
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}

// Helper to read JSON safely
function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(content) as T;
    }
  } catch (err) {
    console.error(`[Server] Error reading ${filePath}:`, err);
  }
  return fallback;
}

// Helper to write JSON safely
function writeJsonFile<T>(filePath: string, data: T): boolean {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error(`[Server] Error writing ${filePath}:`, err);
    return false;
  }
}

// Helper: execute MySQL write with auto-table-creation on ER_NO_SUCH_TABLE
async function runMysqlWriteWithAutoSetup(fn: () => Promise<void>): Promise<{ ok: boolean; error?: string }> {
  try {
    await fn();
    return { ok: true };
  } catch (err: any) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      const setupRes = await setupMysqlTables();
      if (setupRes.success) {
        try {
          await fn();
          return { ok: true };
        } catch (retryErr: any) {
          return { ok: false, error: retryErr?.message || 'MySQL write retry failed' };
        }
      }
    }
    return { ok: false, error: err?.message || 'MySQL write failed' };
  }
}

// -----------------------------------------------------------------------------
// Server-Side Admin User Persistence (MySQL primary + store.json fallback)
// -----------------------------------------------------------------------------
// Express 4 async route safety wrapper so rejected promises never crash the server
const asyncHandler =
  (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<any>) =>
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

const VALID_ROLES = new Set<ServerAdminUser['role']>(['superadmin', 'admin', 'editor', 'operator']);

async function loadAdminUsersFromServer(): Promise<ServerAdminUser[]> {
  if (isMysqlConfigured()) {
    try {
      const mysqlUsers = await readAdminUsersFromMysql();
      if (Array.isArray(mysqlUsers) && mysqlUsers.length > 0) {
        return mysqlUsers as ServerAdminUser[];
      }
    } catch (err) {
      console.warn('[Server Auth] Failed to read admin_users from MySQL, falling back to store.json:', (err as Error).message);
    }
  }
  const store = readJsonFile<Record<string, any>>(STORE_PATH, {});
  return Array.isArray(store.users) ? (store.users as ServerAdminUser[]) : [];
}

async function saveAdminUsersToServer(users: ServerAdminUser[]): Promise<void> {
  const store = readJsonFile<Record<string, any>>(STORE_PATH, {});
  store.users = users;
  store.updated_at = new Date().toISOString();
  writeJsonFile(STORE_PATH, store);

  if (isMysqlConfigured()) {
    await runMysqlWriteWithAutoSetup(async () => {
      await replaceMysqlTableRows('admin_users', users);
    });
  }
}

async function updateSingleAdminUserOnServer(
  updatedUser: ServerAdminUser,
  allUsers: ServerAdminUser[]
): Promise<void> {
  const store = readJsonFile<Record<string, any>>(STORE_PATH, {});
  store.users = allUsers;
  store.updated_at = new Date().toISOString();
  writeJsonFile(STORE_PATH, store);

  if (isMysqlConfigured()) {
    await runMysqlWriteWithAutoSetup(async () => {
      await upsertMysqlRows('admin_users', updatedUser);
    });
  }
}

const requireAuth = createAuthMiddleware(loadAdminUsersFromServer);

// -----------------------------------------------------------------------------
// API Endpoints: Health & Status (Public)
// -----------------------------------------------------------------------------
app.get('/api/health', asyncHandler(async (req, res) => {
  const { source } = getActiveMysqlConfig();
  const mysqlConfigured = isMysqlConfigured();
  let mysqlConnected = false;

  if (mysqlConfigured) {
    try {
      const pool = await getMysqlPool();
      if (pool) {
        await pool.query('SELECT 1');
        mysqlConnected = true;
      }
    } catch {
      mysqlConnected = false;
    }
  }

  res.json({
    status: 'ok',
    runtime: 'node-express',
    timestamp: new Date().toISOString(),
    storeExists: fs.existsSync(STORE_PATH),
    mysqlConfigured,
    mysqlConnected,
    mysqlSource: source,
  });
}));

// -----------------------------------------------------------------------------
// API Endpoints: Authentication & First-Run Super Admin Setup
// -----------------------------------------------------------------------------
app.get('/api/auth/status', asyncHandler(async (_req, res) => {
  const users = await loadAdminUsersFromServer();
  const envAdmin = getEnvAdminConfig();
  res.json({
    hasAdmin: users.length > 0 || Boolean(envAdmin),
    envAdminConfigured: Boolean(envAdmin),
  });
}));

// One-time atomic bootstrap: only works when ZERO admin accounts exist
app.post('/api/auth/setup', asyncHandler(async (req, res) => {
  const existingUsers = await loadAdminUsersFromServer();
  const envAdmin = getEnvAdminConfig();

  if (existingUsers.length > 0 || envAdmin) {
    return res.status(403).json({
      success: false,
      error: 'Akun Administrator sudah dikonfigurasi. Silakan masuk menggunakan akun terdaftar.',
    });
  }

  const body = req.body || {};
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!fullName || fullName.length < 2) {
    return res.status(400).json({ success: false, error: 'Nama lengkap wajib diisi (minimal 2 karakter).' });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, error: 'Format alamat email tidak valid.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ success: false, error: 'Kata sandi wajib minimal 8 karakter.' });
  }

  const now = new Date().toISOString();
  const initialAdmin: ServerAdminUser = {
    id: `adm-${Date.now()}`,
    full_name: fullName,
    email,
    password: hashPassword(password),
    role: 'superadmin',
    phone: '',
    avatar: '',
    status: 'active',
    last_login: now,
    created_at: now,
    updated_at: now,
  };

  await saveAdminUsersToServer([initialAdmin]);
  const token = signAuthToken(initialAdmin);

  return res.status(201).json({
    success: true,
    token,
    user: sanitizeAdminUser(initialAdmin),
  });
}));

// Strict server-side login (registered accounts ONLY, no auto-registration, no admin123 fallback)
app.post('/api/auth/login', asyncHandler(async (req, res) => {
  const ip = getClientIp(req);
  const limit = checkLoginRateLimit(ip);
  if (!limit.allowed) {
    return res.status(429).json({
      success: false,
      error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${Math.ceil((limit.retryAfterSec || 60) / 60)} menit.`,
    });
  }

  const body = req.body || {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    return res.status(400).json({
      success: false,
      error: 'Email dan kata sandi wajib diisi.',
    });
  }

  // 1. Check optional server-side environment Super Admin credentials
  const envAdmin = getEnvAdminConfig();
  if (envAdmin && envAdmin.email === email && timingSafeStringEqual(password, envAdmin.password)) {
    clearLoginFailures(ip);
    const envUser = buildEnvSuperAdmin(envAdmin.email);
    const token = signAuthToken(envUser);
    return res.json({ success: true, token, user: envUser });
  }

  // 2. Strictly verify against registered accounts in server store / MySQL
  const users = await loadAdminUsersFromServer();
  const idx = users.findIndex((u) => (u.email || '').trim().toLowerCase() === email);

  if (idx === -1) {
    recordLoginFailure(ip);
    return res.status(401).json({
      success: false,
      error: 'Email atau kata sandi tidak valid. Hanya akun yang sudah terdaftar yang dapat masuk.',
    });
  }

  const matched = users[idx];
  const check = verifyPassword(password, matched.password);

  if (!check.valid) {
    recordLoginFailure(ip);
    return res.status(401).json({
      success: false,
      error: 'Email atau kata sandi tidak valid. Periksa kembali email dan kata sandi Anda.',
    });
  }

  if (matched.status === 'inactive') {
    return res.status(403).json({
      success: false,
      error: 'Akun ini sedang dinonaktifkan oleh Super Administrator. Hubungi pengelola sistem.',
    });
  }

  clearLoginFailures(ip);

  // Upgrade legacy plaintext password to scrypt hash automatically & record last_login
  const now = new Date().toISOString();
  const updatedUser: ServerAdminUser = {
    ...matched,
    password: check.needsRehash ? hashPassword(password) : matched.password,
    last_login: now,
    updated_at: now,
  };
  users[idx] = updatedUser;
  try {
    await updateSingleAdminUserOnServer(updatedUser, users);
  } catch (persistErr) {
    console.warn('[Server Auth] Non-fatal error saving last_login:', (persistErr as Error)?.message || persistErr);
  }

  const token = signAuthToken(updatedUser);
  return res.json({
    success: true,
    token,
    user: sanitizeAdminUser(updatedUser),
  });
}));

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ success: true, user: req.authUser });
});

app.post('/api/auth/profile', requireAuth, asyncHandler(async (req, res) => {
  const authUser = req.authUser!;
  if (authUser.id === 'env-superadmin') {
    return res.status(400).json({
      success: false,
      error: 'Profil akun environment diatur melalui variabel server.',
    });
  }

  const body = req.body || {};
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : authUser.full_name;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : authUser.email;
  const phone = typeof body.phone === 'string' ? body.phone.trim() : authUser.phone || '';
  const avatar = typeof body.avatar === 'string' ? body.avatar : authUser.avatar || '';

  if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, error: 'Nama lengkap dan email yang valid wajib diisi.' });
  }

  const users = await loadAdminUsersFromServer();
  const idx = users.findIndex((u) => u.id === authUser.id);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: 'Akun tidak ditemukan.' });
  }

  const duplicate = users.find((u) => u.id !== authUser.id && u.email.toLowerCase() === email);
  if (duplicate) {
    return res.status(409).json({ success: false, error: 'Email tersebut sudah digunakan oleh akun lain.' });
  }

  const updated: ServerAdminUser = {
    ...users[idx],
    full_name: fullName,
    email,
    phone,
    avatar,
    updated_at: new Date().toISOString(),
  };
  users[idx] = updated;
  await saveAdminUsersToServer(users);

  const token = signAuthToken(updated);
  return res.json({
    success: true,
    token,
    user: sanitizeAdminUser(updated),
  });
}));

app.post('/api/auth/change-password', requireAuth, asyncHandler(async (req, res) => {
  const authUser = req.authUser!;
  if (authUser.id === 'env-superadmin') {
    return res.status(400).json({
      success: false,
      error: 'Kata sandi akun environment hanya dapat diubah melalui variabel server (ADMIN_PASSWORD).',
    });
  }

  const body = req.body || {};
  const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!oldPassword) {
    return res.status(400).json({ success: false, error: 'Kata sandi saat ini wajib diisi.' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ success: false, error: 'Kata sandi baru minimal 8 karakter.' });
  }

  const users = await loadAdminUsersFromServer();
  const idx = users.findIndex((u) => u.id === authUser.id);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: 'Akun tidak ditemukan.' });
  }

  const check = verifyPassword(oldPassword, users[idx].password);
  if (!check.valid) {
    return res.status(401).json({ success: false, error: 'Kata sandi saat ini tidak cocok.' });
  }

  users[idx] = {
    ...users[idx],
    password: hashPassword(newPassword),
    updated_at: new Date().toISOString(),
  };
  await saveAdminUsersToServer(users);

  return res.json({ success: true, message: 'Kata sandi akun Anda berhasil diperbarui.' });
}));

// -----------------------------------------------------------------------------
// API Endpoints: Admin User Management (Protected & Role-Checked)
// -----------------------------------------------------------------------------
app.get('/api/admin/users', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (_req, res) => {
  const users = await loadAdminUsersFromServer();
  res.json({
    success: true,
    users: users.map(sanitizeAdminUser),
  });
}));

app.post('/api/admin/users', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (req, res) => {
  const caller = req.authUser!;
  const body = req.body || {};
  const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `adm-${Date.now()}`;
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const rawPassword = typeof body.password === 'string' ? body.password : '';
  const role = (typeof body.role === 'string' ? body.role : 'admin') as ServerAdminUser['role'];
  const status = body.status === 'inactive' ? 'inactive' : 'active';

  if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, error: 'Nama lengkap dan email yang valid wajib diisi.' });
  }
  if (!VALID_ROLES.has(role)) {
    return res.status(400).json({ success: false, error: 'Role pengguna tidak valid.' });
  }
  if (role === 'superadmin' && caller.role !== 'superadmin') {
    return res.status(403).json({
      success: false,
      error: 'Hanya Super Administrator yang dapat menetapkan peran Super Administrator.',
    });
  }

  const users = await loadAdminUsersFromServer();
  const existingIdx = users.findIndex((u) => u.id === id);
  const existing = existingIdx >= 0 ? users[existingIdx] : null;

  if (existing && existing.role === 'superadmin' && caller.role !== 'superadmin') {
    return res.status(403).json({
      success: false,
      error: 'Hanya Super Administrator yang dapat mengubah akun Super Administrator.',
    });
  }

  const emailConflict = users.find((u) => u.id !== id && u.email.toLowerCase() === email);
  if (emailConflict) {
    return res.status(409).json({
      success: false,
      error: 'Alamat email ini sudah terdaftar pada akun lain.',
    });
  }

  let finalPasswordHash: string;
  if (existing) {
    if (rawPassword.length > 0) {
      if (rawPassword.length < 8) {
        return res.status(400).json({ success: false, error: 'Kata sandi baru minimal 8 karakter.' });
      }
      finalPasswordHash = hashPassword(rawPassword);
    } else {
      finalPasswordHash = existing.password || '';
    }
  } else {
    if (rawPassword.length < 8) {
      return res.status(400).json({
        success: false,
        error: 'Kata sandi wajib diisi (minimal 8 karakter) saat menambah akun baru.',
      });
    }
    finalPasswordHash = hashPassword(rawPassword);
  }

  const now = new Date().toISOString();
  const record: ServerAdminUser = {
    id,
    full_name: fullName,
    email,
    password: finalPasswordHash,
    role,
    phone: typeof body.phone === 'string' ? body.phone.trim() : existing?.phone || '',
    avatar: typeof body.avatar === 'string' ? body.avatar : existing?.avatar || '',
    linked_person_id:
      typeof body.linked_person_id === 'string' ? body.linked_person_id : existing?.linked_person_id || '',
    status,
    last_login: existing?.last_login,
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  if (existingIdx >= 0) {
    users[existingIdx] = record;
  } else {
    users.unshift(record);
  }

  await saveAdminUsersToServer(users);
  return res.json({
    success: true,
    user: sanitizeAdminUser(record),
    users: users.map(sanitizeAdminUser),
  });
}));

app.delete('/api/admin/users/:id', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (req, res) => {
  const caller = req.authUser!;
  const targetId = req.params.id;
  if (caller.id === targetId) {
    return res.status(400).json({
      success: false,
      error: 'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif digunakan.',
    });
  }

  const users = await loadAdminUsersFromServer();
  const target = users.find((u) => u.id === targetId);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Akun tidak ditemukan.' });
  }
  if (target.role === 'superadmin' && caller.role !== 'superadmin') {
    return res.status(403).json({
      success: false,
      error: 'Hanya Super Administrator yang dapat menghapus akun Super Administrator.',
    });
  }
  if (users.length <= 1) {
    return res.status(400).json({
      success: false,
      error: 'Setidaknya harus ada minimal satu akun Administrator aktif dalam sistem.',
    });
  }

  const filtered = users.filter((u) => u.id !== targetId);
  await saveAdminUsersToServer(filtered);
  return res.json({
    success: true,
    users: filtered.map(sanitizeAdminUser),
  });
}));

// -----------------------------------------------------------------------------
// API Endpoints: MySQL Hosting Configuration & Schema Setup (Protected)
// -----------------------------------------------------------------------------
app.get('/api/mysql/config', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const { config, source } = getActiveMysqlConfig();
  res.json({
    runtime: 'node-express',
    config: config
      ? {
          host: config.host,
          port: config.port,
          user: config.user,
          database: config.database,
          ssl: config.ssl,
          hasPassword: Boolean(config.password),
        }
      : {
          host: '',
          port: 3306,
          user: '',
          database: '',
          ssl: false,
          hasPassword: false,
        },
    isConfigured: Boolean(config),
    source,
    envExists: fs.existsSync(ENV_PATH),
    schemaExists: fs.existsSync(MYSQL_SCHEMA_PATH),
    requiredTables: REQUIRED_TABLES,
  });
});

app.post('/api/mysql/test', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const hasOverride = Boolean(body.host && body.user && body.database);
  const { config: active } = getActiveMysqlConfig();

  const override = hasOverride
    ? {
        host: String(body.host).trim(),
        port: Number(body.port) || 3306,
        user: String(body.user).trim(),
        password:
          typeof body.password === 'string' && body.password.length > 0
            ? body.password
            : active &&
                active.host === String(body.host).trim() &&
                active.user === String(body.user).trim()
              ? active.password
              : String(body.password ?? ''),
        database: String(body.database).trim(),
        ssl: Boolean(body.ssl),
      }
    : undefined;

  const result = await testMysqlConnection(override);
  res.json(result);
}));

// Helper: safely update MYSQL_* keys in .env while preserving other variables
function persistMysqlEnv(cfg: {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
}): void {
  try {
    const existing = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf-8') : '';
    const lines = existing ? existing.split(/\r?\n/) : [];
    const mysqlKeys = new Set([
      'MYSQL_HOST',
      'MYSQL_PORT',
      'MYSQL_USER',
      'MYSQL_PASSWORD',
      'MYSQL_DATABASE',
      'MYSQL_SSL',
    ]);
    const filtered = lines.filter((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return true;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) return true;
      const key = trimmed.slice(0, eqIdx).trim();
      return !mysqlKeys.has(key);
    });
    const escapeEnv = (val: string) => `"${String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    const newEntries = [
      `MYSQL_HOST=${escapeEnv(cfg.host)}`,
      `MYSQL_PORT=${cfg.port}`,
      `MYSQL_USER=${escapeEnv(cfg.user)}`,
      `MYSQL_PASSWORD=${escapeEnv(cfg.password)}`,
      `MYSQL_DATABASE=${escapeEnv(cfg.database)}`,
      `MYSQL_SSL=${cfg.ssl ? 'true' : 'false'}`,
    ];
    while (filtered.length > 0 && filtered[filtered.length - 1] === '') {
      filtered.pop();
    }
    fs.writeFileSync(ENV_PATH, [...filtered, ...newEntries, ''].join('\n'), 'utf-8');
  } catch (err) {
    console.warn('[Server] Could not persist .env (using runtime config):', (err as Error).message);
  }
}

app.post('/api/mysql/connect', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const host = typeof body.host === 'string' ? body.host.trim() : '';
  const port = Number(body.port) || 3306;
  const user = typeof body.user === 'string' ? body.user.trim() : '';
  const database = typeof body.database === 'string' ? body.database.trim() : '';
  const ssl = Boolean(body.ssl);

  if (!host || !user || !database) {
    return res.status(400).json({
      success: false,
      message: 'Host, Username, dan Nama Database MySQL wajib diisi.',
    });
  }

  const { config: active } = getActiveMysqlConfig();
  const password =
    typeof body.password === 'string' && body.password.length > 0
      ? body.password
      : active && active.host === host && active.user === user
        ? active.password
        : String(body.password ?? '');

  const testRes = await testMysqlConnection({ host, port, user, password, database, ssl });
  if (!testRes.success) {
    return res.status(400).json(testRes);
  }

  await setRuntimeMysqlConfig({ host, port, user, password, database, ssl });
  persistMysqlEnv({ host, port, user, password, database, ssl });

  return res.json({
    ...testRes,
    connected: true,
    message: testRes.message,
  });
}));

app.post('/api/mysql/setup-tables', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (req, res) => {
  const result = await setupMysqlTables();
  if (!result.success) {
    return res.status(400).json(result);
  }
  return res.json(result);
}));

app.get('/api/mysql/download-sql', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  if (!fs.existsSync(MYSQL_SCHEMA_PATH)) {
    return res.status(404).json({ error: 'File skema mysql-schema.sql tidak ditemukan.' });
  }
  const sqlContent = fs.readFileSync(MYSQL_SCHEMA_PATH, 'utf-8');
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mysql-schema.sql"');
  return res.send(sqlContent);
});

app.delete('/api/mysql/config', requireAuth, requireRoles('superadmin', 'admin'), asyncHandler(async (req, res) => {
  await clearRuntimeMysqlConfig();
  res.json({
    success: true,
    message: 'Koneksi runtime MySQL berhasil diputus. Website tetap aman berjalan dengan penyimpanan cadangan server.',
  });
}));

// -----------------------------------------------------------------------------
// API Endpoints: Centralized Data Store (MySQL Hosting + JSON Fallback)
// -----------------------------------------------------------------------------
function stripSensitiveStoreFields(obj: Record<string, any>): Record<string, any> {
  const { users: _u, admin_users: _au, ...publicData } = obj;
  return publicData;
}

// Public read of website content (never exposes admin_users or passwords)
app.get('/api/data', asyncHandler(async (req, res) => {
  const fallbackStore = stripSensitiveStoreFields(readJsonFile<Record<string, any>>(STORE_PATH, {}));

  if (isMysqlConfigured()) {
    const mysqlStore = await readAllFromMysql();
    if (mysqlStore) {
      const publicMysqlStore = stripSensitiveStoreFields(mysqlStore);
      const hasAnyMysqlData = Boolean(
        publicMysqlStore.settings ||
          (Array.isArray(publicMysqlStore.people) && publicMysqlStore.people.length > 0) ||
          (Array.isArray(publicMysqlStore.news) && publicMysqlStore.news.length > 0) ||
          (Array.isArray(publicMysqlStore.announcements) && publicMysqlStore.announcements.length > 0) ||
          (Array.isArray(publicMysqlStore.achievements) && publicMysqlStore.achievements.length > 0) ||
          (Array.isArray(publicMysqlStore.galleries) && publicMysqlStore.galleries.length > 0) ||
          (Array.isArray(publicMysqlStore.facilities) && publicMysqlStore.facilities.length > 0) ||
          (Array.isArray(publicMysqlStore.agendas) && publicMysqlStore.agendas.length > 0)
      );

      if (hasAnyMysqlData) {
        return res.json({
          ...fallbackStore,
          ...publicMysqlStore,
          mysql_connected: true,
          mysql_empty: false,
        });
      }

      return res.json({
        ...fallbackStore,
        mysql_connected: true,
        mysql_empty: true,
      });
    }
  }

  return res.json(fallbackStore);
}));

// Bulk upsert/merge all public content tables (Protected — never overwrites admin_users)
app.post('/api/data', requireAuth, asyncHandler(async (req, res) => {
  const incoming = stripSensitiveStoreFields(req.body || {});
  const current = readJsonFile<Record<string, any>>(STORE_PATH, {});

  const updated = {
    ...current,
    ...incoming,
    updated_at: new Date().toISOString(),
  };

  writeJsonFile(STORE_PATH, updated);

  let mysqlSynced = false;
  let mysqlError: string | undefined;

  if (isMysqlConfigured()) {
    const writeRes = await runMysqlWriteWithAutoSetup(async () => {
      if (incoming.settings || incoming.school_settings) {
        await upsertMysqlRows('school_settings', incoming.settings || incoming.school_settings);
      }
      if (Array.isArray(incoming.people)) {
        await replaceMysqlTableRows('people', incoming.people);
      }
      if (Array.isArray(incoming.news)) {
        await replaceMysqlTableRows('news', incoming.news);
      }
      if (Array.isArray(incoming.announcements)) {
        await replaceMysqlTableRows('announcements', incoming.announcements);
      }
      if (Array.isArray(incoming.achievements)) {
        await replaceMysqlTableRows('achievements', incoming.achievements);
      }
      if (Array.isArray(incoming.galleries)) {
        await replaceMysqlTableRows('galleries', incoming.galleries);
      }
      if (Array.isArray(incoming.gallery_images)) {
        await replaceMysqlTableRows('gallery_images', incoming.gallery_images);
      }
      if (Array.isArray(incoming.facilities)) {
        await replaceMysqlTableRows('facilities', incoming.facilities);
      }
      if (Array.isArray(incoming.agendas)) {
        await replaceMysqlTableRows('agendas', incoming.agendas);
      }
      if (Array.isArray(incoming.media || incoming.media_files)) {
        await replaceMysqlTableRows('media_files', incoming.media || incoming.media_files);
      }
    });

    mysqlSynced = writeRes.ok;
    mysqlError = writeRes.error;
  }

  res.json({
    success: true,
    mysqlSynced,
    mysqlError,
    message: mysqlSynced
      ? 'Seluruh data berhasil disinkronkan ke MySQL Hosting & server pusat!'
      : 'Seluruh data berhasil disinkronkan ke server pusat.',
    updated_at: updated.updated_at,
  });
}));

// Table-specific upsert (Protected — blocks direct admin_users writes)
app.post('/api/data/:table', requireAuth, asyncHandler(async (req, res) => {
  const { table } = req.params;
  const payload = req.body;

  if (!table) {
    return res.status(400).json({ error: 'Nama tabel diperlukan' });
  }
  if (table === 'users' || table === 'admin_users') {
    return res.status(403).json({
      error: 'Pengelolaan akun administrator hanya diizinkan melalui endpoint /api/admin/users.',
    });
  }

  const store = readJsonFile<Record<string, any>>(STORE_PATH, {});

  // Handle settings / school_settings
  if (table === 'settings' || table === 'school_settings') {
    store.settings = { ...(store.settings || {}), ...payload, updated_at: new Date().toISOString() };
    store.school_settings = store.settings;
  } else if (Array.isArray(payload)) {
    store[table] = payload;
  } else if (payload && typeof payload === 'object' && payload.id) {
    const list = Array.isArray(store[table]) ? [...store[table]] : [];
    const idx = list.findIndex((item: any) => item.id === payload.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...payload, updated_at: new Date().toISOString() };
    } else {
      list.unshift({ ...payload, created_at: payload.created_at || new Date().toISOString() });
    }
    store[table] = list;
  } else {
    store[table] = payload;
  }

  store.updated_at = new Date().toISOString();
  writeJsonFile(STORE_PATH, store);

  let mysqlSynced = false;
  let mysqlError: string | undefined;

  if (isMysqlConfigured()) {
    const resolvedTable = resolveTableName(table);
    if (resolvedTable && resolvedTable !== 'admin_users') {
      const writeRes = await runMysqlWriteWithAutoSetup(async () => {
        if (resolvedTable === 'school_settings') {
          await upsertMysqlRows('school_settings', store.settings || payload);
        } else if (Array.isArray(payload)) {
          await replaceMysqlTableRows(resolvedTable, payload);
        } else if (payload && typeof payload === 'object') {
          await upsertMysqlRows(resolvedTable, payload);
        }
      });
      mysqlSynced = writeRes.ok;
      mysqlError = writeRes.error;
    }
  }

  res.json({
    success: true,
    table,
    mysqlSynced,
    mysqlError,
    message: mysqlSynced
      ? `Tabel ${table} berhasil disimpan ke MySQL Hosting.`
      : `Tabel ${table} berhasil diperbarui di server pusat.`,
    updated_at: store.updated_at,
  });
}));

// Delete item from table (Protected — blocks direct admin_users deletes)
app.delete('/api/data/:table/:id', requireAuth, asyncHandler(async (req, res) => {
  const { table, id } = req.params;
  if (table === 'users' || table === 'admin_users') {
    return res.status(403).json({
      error: 'Penghapusan akun administrator hanya diizinkan melalui endpoint /api/admin/users.',
    });
  }

  const store = readJsonFile<Record<string, any>>(STORE_PATH, {});

  if (Array.isArray(store[table])) {
    store[table] = store[table].filter((item: any) => item.id !== id);
    store.updated_at = new Date().toISOString();
    writeJsonFile(STORE_PATH, store);
  }

  let mysqlSynced = false;
  let mysqlError: string | undefined;

  if (isMysqlConfigured()) {
    const resolvedTable = resolveTableName(table);
    if (resolvedTable && resolvedTable !== 'admin_users') {
      const writeRes = await runMysqlWriteWithAutoSetup(async () => {
        await deleteMysqlRow(resolvedTable, id);
      });
      mysqlSynced = writeRes.ok;
      mysqlError = writeRes.error;
    }
  }

  res.json({
    success: true,
    table,
    id,
    mysqlSynced,
    mysqlError,
    message: `Data dengan ID ${id} berhasil dihapus dari tabel ${table}.`,
  });
}));

// Reset data store (Super Admin only)
app.post('/api/data/reset', requireAuth, requireRoles('superadmin'), (req, res) => {
  if (fs.existsSync(STORE_PATH)) {
    const store = readJsonFile<Record<string, any>>(STORE_PATH, {});
    // Preserve registered admin_users so superadmin doesn't lock out the site on content reset
    writeJsonFile(STORE_PATH, { users: Array.isArray(store.users) ? store.users : [] });
  }
  res.json({ success: true, message: 'Data store konten lokal server berhasil direset.' });
});

// Guarantee all unknown /api/* routes & unhandled errors return JSON (never HTML)
app.all('/api/*', (_req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint API tidak ditemukan.',
  });
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[Server Unhandled Error]:', err?.message || err);
  if (res.headersSent) {
    return next(err);
  }
  if (req.path.startsWith('/api/')) {
    return res.status(500).json({
      success: false,
      error: 'Terjadi kesalahan internal pada server. Silakan coba beberapa saat lagi.',
    });
  }
  return res.status(500).send('Internal Server Error');
});

// -----------------------------------------------------------------------------
// Vite Dev Middleware / Static Production Server
// -----------------------------------------------------------------------------
async function startServer() {
  const isCompiledServer = !__filename.endsWith('.ts');
  const isProduction = process.env.NODE_ENV === 'production' || isCompiledServer;

  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(['/api/storage', '*.php'], (_req, res) => {
      res.status(403).json({ error: 'Forbidden' });
    });
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SMP Pancasila Server] Running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Server Error] Failed to start:', err);
  process.exit(1);
});
