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
  readAllFromMysql,
  resolveTableName,
  REQUIRED_TABLES,
} from './server/mysql';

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
// API Endpoints: Health & Status
// -----------------------------------------------------------------------------
app.get('/api/health', async (req, res) => {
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
});

// -----------------------------------------------------------------------------
// API Endpoints: MySQL Hosting Configuration & Schema Setup
// -----------------------------------------------------------------------------
app.get('/api/mysql/config', (req, res) => {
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

app.post('/api/mysql/test', async (req, res) => {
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
});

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

app.post('/api/mysql/connect', async (req, res) => {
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
});

app.post('/api/mysql/setup-tables', async (req, res) => {
  const result = await setupMysqlTables();
  if (!result.success) {
    return res.status(400).json(result);
  }
  return res.json(result);
});

app.get('/api/mysql/download-sql', (req, res) => {
  if (!fs.existsSync(MYSQL_SCHEMA_PATH)) {
    return res.status(404).json({ error: 'File skema mysql-schema.sql tidak ditemukan.' });
  }
  const sqlContent = fs.readFileSync(MYSQL_SCHEMA_PATH, 'utf-8');
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mysql-schema.sql"');
  return res.send(sqlContent);
});

app.delete('/api/mysql/config', async (req, res) => {
  await clearRuntimeMysqlConfig();
  res.json({
    success: true,
    message: 'Koneksi runtime MySQL berhasil diputus. Website tetap aman berjalan dengan penyimpanan cadangan server.',
  });
});

// -----------------------------------------------------------------------------
// API Endpoints: Centralized Data Store (MySQL Hosting + JSON Fallback)
// -----------------------------------------------------------------------------
app.get('/api/data', async (req, res) => {
  const fallbackStore = readJsonFile<Record<string, any>>(STORE_PATH, {});

  if (isMysqlConfigured()) {
    const mysqlStore = await readAllFromMysql();
    if (mysqlStore) {
      const hasAnyMysqlData = Boolean(
        mysqlStore.settings ||
          (Array.isArray(mysqlStore.people) && mysqlStore.people.length > 0) ||
          (Array.isArray(mysqlStore.news) && mysqlStore.news.length > 0) ||
          (Array.isArray(mysqlStore.announcements) && mysqlStore.announcements.length > 0) ||
          (Array.isArray(mysqlStore.achievements) && mysqlStore.achievements.length > 0) ||
          (Array.isArray(mysqlStore.galleries) && mysqlStore.galleries.length > 0) ||
          (Array.isArray(mysqlStore.facilities) && mysqlStore.facilities.length > 0) ||
          (Array.isArray(mysqlStore.agendas) && mysqlStore.agendas.length > 0) ||
          (Array.isArray(mysqlStore.users) && mysqlStore.users.length > 0)
      );

      if (hasAnyMysqlData) {
        return res.json({
          ...fallbackStore,
          ...mysqlStore,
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
});

// Bulk upsert/merge all tables
app.post('/api/data', async (req, res) => {
  const incoming = req.body || {};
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
      if (Array.isArray(incoming.users || incoming.admin_users)) {
        await replaceMysqlTableRows('admin_users', incoming.users || incoming.admin_users);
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
});

// Table-specific upsert
app.post('/api/data/:table', async (req, res) => {
  const { table } = req.params;
  const payload = req.body;
  const store = readJsonFile<Record<string, any>>(STORE_PATH, {});

  if (!table) {
    return res.status(400).json({ error: 'Nama tabel diperlukan' });
  }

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
    if (resolvedTable) {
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
});

// Delete item from table
app.delete('/api/data/:table/:id', async (req, res) => {
  const { table, id } = req.params;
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
    if (resolvedTable) {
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
});

// Reset data store
app.post('/api/data/reset', (req, res) => {
  if (fs.existsSync(STORE_PATH)) {
    fs.unlinkSync(STORE_PATH);
  }
  res.json({ success: true, message: 'Data store lokal server berhasil direset.' });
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
