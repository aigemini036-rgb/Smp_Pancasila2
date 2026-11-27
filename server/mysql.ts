import mysql, { Pool, RowDataPacket } from 'mysql2/promise';

export interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
}

export const REQUIRED_TABLES = [
  'school_settings',
  'people',
  'news',
  'announcements',
  'achievements',
  'galleries',
  'gallery_images',
  'facilities',
  'agendas',
  'admin_users',
  'media_files',
] as const;

export type AllowedTable = (typeof REQUIRED_TABLES)[number];

const TABLE_COLUMNS: Record<AllowedTable, string[]> = {
  school_settings: [
    'id',
    'school_name',
    'logo',
    'address',
    'phone',
    'email',
    'description',
    'vision',
    'mission',
    'history',
    'operating_hours',
    'npsn',
    'accreditation',
    'accreditation_label',
    'total_students',
    'stat_students_label',
    'total_teachers',
    'stat_teachers_label',
    'total_achievements',
    'stat_achievements_label',
    'social_links',
    'contact_other',
    'headmaster_section_background',
    'headmaster_background_position',
    'headmaster_background_opacity',
    'website_title',
    'website_tagline',
    'meta_description',
    'meta_keywords',
    'banner_announcement_enabled',
    'banner_announcement_text',
    'banner_announcement_link',
    'whatsapp_number',
    'whatsapp_chat_widget_enabled',
    'google_maps_embed',
    'footer_copyright',
    'maintenance_mode',
    'updated_at',
  ],
  people: [
    'id',
    'name',
    'slug',
    'photo',
    'position',
    'category',
    'nip_nuptk',
    'education',
    'subject',
    'education_history',
    'work_history',
    'short_bio',
    'contact',
    'website',
    'achievements_note',
    'status',
    'published',
    'created_at',
    'updated_at',
  ],
  news: [
    'id',
    'title',
    'slug',
    'thumbnail',
    'content',
    'author_id',
    'author_name',
    'category',
    'status',
    'created_at',
    'updated_at',
    'published_at',
  ],
  announcements: [
    'id',
    'slug',
    'title',
    'content',
    'status',
    'start_date',
    'end_date',
    'attachment_url',
    'created_at',
    'updated_at',
  ],
  achievements: [
    'id',
    'slug',
    'title',
    'description',
    'category',
    'level',
    'recipient_name',
    'recipient_id',
    'year',
    'documentation',
    'status',
    'created_at',
    'updated_at',
  ],
  galleries: [
    'id',
    'title',
    'description',
    'cover_image',
    'status',
    'created_at',
    'updated_at',
  ],
  gallery_images: [
    'id',
    'gallery_id',
    'image',
    'caption',
    'date',
    'status',
    'created_at',
  ],
  facilities: [
    'id',
    'name',
    'description',
    'photo',
    'image',
    'location',
    'condition',
    'specifications',
    'status',
    'published',
    'created_at',
    'updated_at',
  ],
  agendas: ['id', 'title', 'date', 'location', 'status'],
  admin_users: [
    'id',
    'full_name',
    'email',
    'password',
    'role',
    'avatar',
    'phone',
    'linked_person_id',
    'status',
    'last_login',
    'created_at',
    'updated_at',
  ],
  media_files: [
    'id',
    'file_name',
    'file_path',
    'file_type',
    'file_size',
    'alt_text',
    'uploaded_by',
    'created_at',
  ],
};

// Map frontend store keys to MySQL table names
export function resolveTableName(input: string): AllowedTable | null {
  const normalized = (input || '').trim().toLowerCase();
  if (normalized === 'settings' || normalized === 'school_settings') return 'school_settings';
  if (normalized === 'users' || normalized === 'admin_users') return 'admin_users';
  if (normalized === 'media' || normalized === 'media_files') return 'media_files';
  if ((REQUIRED_TABLES as readonly string[]).includes(normalized)) {
    return normalized as AllowedTable;
  }
  return null;
}

// Runtime in-memory config (overrides or complements process.env without saving plaintext secrets to disk)
let runtimeMysqlConfig: MysqlConfig | null = null;
let activePool: Pool | null = null;

export function getEnvMysqlConfig(): MysqlConfig | null {
  const host = (process.env.MYSQL_HOST || '').trim();
  const user = (process.env.MYSQL_USER || '').trim();
  const password = process.env.MYSQL_PASSWORD ?? '';
  const database = (process.env.MYSQL_DATABASE || '').trim();
  const port = parseInt(process.env.MYSQL_PORT || '3306', 10) || 3306;
  const ssl = (process.env.MYSQL_SSL || '').toLowerCase() === 'true';

  if (host && user && database) {
    return { host, port, user, password, database, ssl };
  }
  return null;
}

export function getActiveMysqlConfig(): { config: MysqlConfig | null; source: 'env' | 'runtime' | 'none' } {
  if (runtimeMysqlConfig && runtimeMysqlConfig.host && runtimeMysqlConfig.user && runtimeMysqlConfig.database) {
    return { config: runtimeMysqlConfig, source: 'runtime' };
  }
  const envCfg = getEnvMysqlConfig();
  if (envCfg) {
    return { config: envCfg, source: 'env' };
  }
  return { config: null, source: 'none' };
}

export function isMysqlConfigured(): boolean {
  return getActiveMysqlConfig().config !== null;
}

function buildPoolOptions(cfg: MysqlConfig): mysql.PoolOptions {
  return {
    host: cfg.host,
    port: cfg.port || 3306,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    connectTimeout: 8000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    charset: 'utf8mb4',
    ...(cfg.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

export async function getMysqlPool(): Promise<Pool | null> {
  const { config } = getActiveMysqlConfig();
  if (!config) return null;
  if (!activePool) {
    activePool = mysql.createPool(buildPoolOptions(config));
  }
  return activePool;
}

export async function setRuntimeMysqlConfig(cfg: MysqlConfig): Promise<void> {
  if (activePool) {
    try {
      await activePool.end();
    } catch {
      // ignore pool close error
    }
    activePool = null;
  }
  runtimeMysqlConfig = {
    host: cfg.host.trim(),
    port: Number(cfg.port) || 3306,
    user: cfg.user.trim(),
    password: cfg.password ?? '',
    database: cfg.database.trim(),
    ssl: Boolean(cfg.ssl),
  };
  activePool = mysql.createPool(buildPoolOptions(runtimeMysqlConfig));
}

export async function clearRuntimeMysqlConfig(): Promise<void> {
  if (activePool) {
    try {
      await activePool.end();
    } catch {
      // ignore
    }
    activePool = null;
  }
  runtimeMysqlConfig = null;
}

export async function testMysqlConnection(override?: Partial<MysqlConfig>): Promise<{
  success: boolean;
  message: string;
  version?: string;
  latencyMs?: number;
  tables?: string[];
  missingTables?: string[];
}> {
  const active = getActiveMysqlConfig().config;
  const target: MysqlConfig | null =
    override && override.host && override.user && override.database
      ? {
          host: String(override.host).trim(),
          port: Number(override.port) || 3306,
          user: String(override.user).trim(),
          password: override.password !== undefined ? String(override.password) : (active?.password ?? ''),
          database: String(override.database).trim(),
          ssl: Boolean(override.ssl),
        }
      : active;

  if (!target || !target.host || !target.user || !target.database) {
    return {
      success: false,
      message: 'Host, Username, dan Nama Database MySQL wajib diisi.',
    };
  }

  const start = Date.now();
  let conn: mysql.Connection | null = null;
  try {
    conn = await mysql.createConnection({
      host: target.host,
      port: target.port || 3306,
      user: target.user,
      password: target.password,
      database: target.database,
      connectTimeout: 8000,
      charset: 'utf8mb4',
      ...(target.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
    });

    const [verRows] = await conn.query<RowDataPacket[]>('SELECT VERSION() AS version');
    const version = verRows?.[0]?.version ? String(verRows[0].version) : 'MySQL';

    const [tableRows] = await conn.query<RowDataPacket[]>('SHOW TABLES');
    const existingTables = tableRows.map((row) => String(Object.values(row)[0]));
    const missingTables = REQUIRED_TABLES.filter((t) => !existingTables.includes(t));
    const latencyMs = Date.now() - start;

    return {
      success: true,
      message:
        missingTables.length === 0
          ? `Terhubung ke MySQL ${version} (${latencyMs}ms). Semua ${REQUIRED_TABLES.length} tabel sekolah sudah siap!`
          : `Terhubung ke MySQL ${version} (${latencyMs}ms). Ditemukan ${existingTables.length} tabel (${missingTables.length} tabel belum dibuat).`,
      version,
      latencyMs,
      tables: existingTables,
      missingTables,
    };
  } catch (err: any) {
    const code = err?.code || '';
    const rawMsg = String(err?.message || '');
    let friendly = rawMsg || 'Gagal terhubung ke server MySQL.';
    if (code === 'ECONNREFUSED') {
      if (target.host === 'localhost' || target.host === '127.0.0.1') {
        friendly = `Koneksi ditolak ke ${target.host}:${target.port}. Jika database berada di hosting (misal Hostinger/cPanel) sementara aplikasi dijalankan di luar server hosting tersebut, jangan gunakan "localhost" — isi dengan Host/IP Remote MySQL dari panel hosting Anda dan izinkan Remote MySQL (%).`;
      } else {
        friendly = `Koneksi ditolak (${target.host}:${target.port}). Pastikan MySQL aktif & akses Remote MySQL / port dibuka di hosting.`;
      }
    } else if (code === 'ER_ACCESS_DENIED_ERROR') {
      friendly = `Username atau password database MySQL salah untuk user "${target.user}".`;
    } else if (code === 'ER_BAD_DB_ERROR') {
      friendly = `Database "${target.database}" tidak ditemukan di server MySQL hosting Anda.`;
    } else if (code === 'ENOTFOUND') {
      friendly = `Host server MySQL "${target.host}" tidak ditemukan.`;
    } else if (code === 'ETIMEDOUT') {
      friendly = `Koneksi timeout ke ${target.host}:${target.port}. Periksa firewall atau whitelist IP Remote MySQL (%) di cPanel/hPanel hosting.`;
    } else if (code === 'HANDSHAKE_SSL_ERROR' || rawMsg.toLowerCase().includes('ssl')) {
      friendly = `Server MySQL hosting tidak mendukung koneksi SSL tersebut. Silakan matikan centang "Gunakan Koneksi SSL / TLS" lalu coba hubungkan kembali.`;
    } else if (code === 'ER_HOST_NOT_PRIVILEGED' || rawMsg.toLowerCase().includes('not allowed to connect')) {
      friendly = `IP server aplikasi belum diizinkan mengakses MySQL hosting Anda. Buka menu Remote MySQL di cPanel/hPanel lalu tambahkan host "%" (Any Host).`;
    }
    return {
      success: false,
      message: friendly,
      latencyMs: Date.now() - start,
    };
  } finally {
    if (conn) {
      await conn.end().catch(() => {});
    }
  }
}

const CREATE_TABLE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS \`school_settings\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`school_name\` VARCHAR(255) NOT NULL DEFAULT 'SMP Pancasila Ponokawan',
    \`logo\` LONGTEXT,
    \`address\` TEXT,
    \`phone\` VARCHAR(255),
    \`email\` VARCHAR(255),
    \`description\` LONGTEXT,
    \`vision\` LONGTEXT,
    \`mission\` LONGTEXT,
    \`history\` LONGTEXT,
    \`operating_hours\` TEXT,
    \`npsn\` VARCHAR(64) DEFAULT '20501234',
    \`accreditation\` VARCHAR(128) DEFAULT 'Akreditasi A',
    \`accreditation_label\` VARCHAR(255) DEFAULT 'Status Akreditasi Unggul',
    \`total_students\` VARCHAR(64) DEFAULT '450+',
    \`stat_students_label\` VARCHAR(255) DEFAULT 'Peserta Didik Aktif',
    \`total_teachers\` VARCHAR(64) DEFAULT '28+',
    \`stat_teachers_label\` VARCHAR(255) DEFAULT 'Guru & Tenaga Kependidikan',
    \`total_achievements\` VARCHAR(64) DEFAULT '50+',
    \`stat_achievements_label\` VARCHAR(255) DEFAULT 'Prestasi & Kejuaraan',
    \`social_links\` LONGTEXT,
    \`contact_other\` TEXT,
    \`headmaster_section_background\` LONGTEXT,
    \`headmaster_background_position\` VARCHAR(32) DEFAULT 'center',
    \`headmaster_background_opacity\` DECIMAL(4,2) DEFAULT 0.15,
    \`website_title\` VARCHAR(255) DEFAULT 'SMP Pancasila Ponokawan - Krian, Sidoarjo',
    \`website_tagline\` TEXT,
    \`meta_description\` TEXT,
    \`meta_keywords\` TEXT,
    \`banner_announcement_enabled\` TINYINT(1) DEFAULT 0,
    \`banner_announcement_text\` TEXT,
    \`banner_announcement_link\` TEXT,
    \`whatsapp_number\` VARCHAR(64) DEFAULT '6281234567890',
    \`whatsapp_chat_widget_enabled\` TINYINT(1) DEFAULT 1,
    \`google_maps_embed\` LONGTEXT,
    \`footer_copyright\` TEXT,
    \`maintenance_mode\` TINYINT(1) DEFAULT 0,
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`people\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`name\` VARCHAR(255) NOT NULL,
    \`slug\` VARCHAR(255) NOT NULL,
    \`photo\` LONGTEXT,
    \`position\` VARCHAR(255) NOT NULL,
    \`category\` VARCHAR(64) NOT NULL,
    \`nip_nuptk\` VARCHAR(128),
    \`education\` VARCHAR(255),
    \`subject\` VARCHAR(255),
    \`education_history\` LONGTEXT,
    \`work_history\` LONGTEXT,
    \`short_bio\` LONGTEXT,
    \`contact\` VARCHAR(255),
    \`website\` TEXT,
    \`achievements_note\` LONGTEXT,
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'active',
    \`published\` TINYINT(1) NOT NULL DEFAULT 1,
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`news\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`title\` VARCHAR(500) NOT NULL,
    \`slug\` VARCHAR(255) NOT NULL,
    \`thumbnail\` LONGTEXT,
    \`content\` LONGTEXT NOT NULL,
    \`author_id\` VARCHAR(128) DEFAULT 'admin',
    \`author_name\` VARCHAR(255) DEFAULT 'Humas SMP Pancasila',
    \`category\` VARCHAR(128) DEFAULT 'Berita Sekolah',
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'published',
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64),
    \`published_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`announcements\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`slug\` VARCHAR(255) NOT NULL,
    \`title\` VARCHAR(500) NOT NULL,
    \`content\` LONGTEXT NOT NULL,
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'active',
    \`start_date\` VARCHAR(64),
    \`end_date\` VARCHAR(64),
    \`attachment_url\` LONGTEXT,
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`achievements\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`slug\` VARCHAR(255) NOT NULL,
    \`title\` VARCHAR(500) NOT NULL,
    \`description\` LONGTEXT,
    \`category\` VARCHAR(128) NOT NULL,
    \`level\` VARCHAR(64) NOT NULL,
    \`recipient_name\` VARCHAR(255),
    \`recipient_id\` VARCHAR(128),
    \`year\` INT NOT NULL DEFAULT 2026,
    \`documentation\` LONGTEXT,
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'published',
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`galleries\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`title\` VARCHAR(255) NOT NULL,
    \`description\` LONGTEXT,
    \`cover_image\` LONGTEXT,
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'published',
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`gallery_images\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`gallery_id\` VARCHAR(128) NOT NULL,
    \`image\` LONGTEXT NOT NULL,
    \`caption\` TEXT,
    \`date\` VARCHAR(64),
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'published',
    \`created_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`facilities\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`name\` VARCHAR(255) NOT NULL,
    \`description\` LONGTEXT,
    \`photo\` LONGTEXT,
    \`image\` LONGTEXT,
    \`location\` VARCHAR(255),
    \`condition\` VARCHAR(255),
    \`specifications\` LONGTEXT,
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'published',
    \`published\` TINYINT(1) DEFAULT 1,
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`agendas\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`title\` VARCHAR(500) NOT NULL,
    \`date\` VARCHAR(128),
    \`location\` VARCHAR(255),
    \`status\` VARCHAR(64) DEFAULT 'Akan Datang'
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`admin_users\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`full_name\` VARCHAR(255) NOT NULL,
    \`email\` VARCHAR(255) NOT NULL,
    \`password\` VARCHAR(255),
    \`role\` VARCHAR(32) NOT NULL DEFAULT 'editor',
    \`avatar\` LONGTEXT,
    \`phone\` VARCHAR(64),
    \`linked_person_id\` VARCHAR(128),
    \`status\` VARCHAR(32) NOT NULL DEFAULT 'active',
    \`last_login\` VARCHAR(64),
    \`created_at\` VARCHAR(64),
    \`updated_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`media_files\` (
    \`id\` VARCHAR(128) PRIMARY KEY,
    \`file_name\` VARCHAR(255) NOT NULL,
    \`file_path\` LONGTEXT NOT NULL,
    \`file_type\` VARCHAR(128) NOT NULL,
    \`file_size\` INT NOT NULL DEFAULT 0,
    \`alt_text\` TEXT,
    \`uploaded_by\` VARCHAR(255) DEFAULT 'Admin',
    \`created_at\` VARCHAR(64)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export async function setupMysqlTables(): Promise<{ success: boolean; message: string; createdCount: number }> {
  const pool = await getMysqlPool();
  if (!pool) {
    return {
      success: false,
      message: 'MySQL belum terhubung. Silakan isi kredensial MySQL hosting Anda terlebih dahulu.',
      createdCount: 0,
    };
  }

  try {
    for (const stmt of CREATE_TABLE_STATEMENTS) {
      await pool.query(stmt);
    }
    return {
      success: true,
      message: `Semua ${CREATE_TABLE_STATEMENTS.length} tabel database sekolah berhasil dibuat / diverifikasi di MySQL!`,
      createdCount: CREATE_TABLE_STATEMENTS.length,
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal membuat tabel di MySQL: ${err.message || 'Error tidak diketahui'}`,
      createdCount: 0,
    };
  }
}

function serializeValue(table: AllowedTable, col: string, val: any): any {
  if (val === undefined) return null;
  if (col === 'social_links') {
    return typeof val === 'string' ? val : JSON.stringify(val || {});
  }
  if (
    col === 'published' ||
    col === 'banner_announcement_enabled' ||
    col === 'whatsapp_chat_widget_enabled' ||
    col === 'maintenance_mode'
  ) {
    return val ? 1 : 0;
  }
  if (col === 'headmaster_background_opacity') {
    const num = Number(val);
    return isNaN(num) ? 0.15 : num;
  }
  if (col === 'year' || col === 'file_size') {
    const num = parseInt(String(val), 10);
    return isNaN(num) ? 0 : num;
  }
  if (val === null) return null;
  if (typeof val === 'object') return JSON.stringify(val);
  return val;
}

function deserializeRow(table: AllowedTable, row: RowDataPacket): Record<string, any> {
  const result: Record<string, any> = { ...row };
  if (table === 'school_settings') {
    if (typeof result.social_links === 'string') {
      try {
        result.social_links = JSON.parse(result.social_links);
      } catch {
        result.social_links = {};
      }
    } else if (!result.social_links) {
      result.social_links = {};
    }
    result.banner_announcement_enabled = Boolean(result.banner_announcement_enabled);
    result.whatsapp_chat_widget_enabled = result.whatsapp_chat_widget_enabled === null ? true : Boolean(result.whatsapp_chat_widget_enabled);
    result.maintenance_mode = Boolean(result.maintenance_mode);
    if (result.headmaster_background_opacity !== undefined && result.headmaster_background_opacity !== null) {
      result.headmaster_background_opacity = Number(result.headmaster_background_opacity);
    }
  }
  if (table === 'people' || table === 'facilities') {
    result.published = result.published === null ? true : Boolean(result.published);
  }
  return result;
}

export async function upsertMysqlRows(table: AllowedTable, rowsInput: any | any[]): Promise<number> {
  const pool = await getMysqlPool();
  if (!pool) return 0;

  const rows = Array.isArray(rowsInput) ? rowsInput : [rowsInput];
  if (rows.length === 0) return 0;

  const allowedCols = TABLE_COLUMNS[table];
  let affected = 0;

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = row.id || (table === 'school_settings' ? 'set-001' : '');
    if (!id) continue;

    const record = { ...row, id };
    const colsToUse = allowedCols.filter((c) => record[c] !== undefined);
    if (!colsToUse.includes('id')) colsToUse.unshift('id');

    const colNamesSql = colsToUse.map((c) => `\`${c}\``).join(', ');
    const placeholdersSql = colsToUse.map(() => '?').join(', ');
    const updateCols = colsToUse.filter((c) => c !== 'id');
    const updateSql =
      updateCols.length > 0
        ? updateCols.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(', ')
        : '`id` = VALUES(`id`)';

    const values = colsToUse.map((c) => serializeValue(table, c, record[c]));
    const sql = `INSERT INTO \`${table}\` (${colNamesSql}) VALUES (${placeholdersSql}) ON DUPLICATE KEY UPDATE ${updateSql}`;

    await pool.execute(sql, values);
    affected++;
  }

  return affected;
}

export async function replaceMysqlTableRows(table: AllowedTable, rows: any[]): Promise<number> {
  const pool = await getMysqlPool();
  if (!pool) return 0;

  await upsertMysqlRows(table, rows);

  // Clean up rows removed from the array
  const ids = rows.map((r) => r?.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(', ');
    await pool.execute(`DELETE FROM \`${table}\` WHERE \`id\` NOT IN (${placeholders})`, ids);
  } else {
    await pool.execute(`DELETE FROM \`${table}\``);
  }

  return rows.length;
}

export async function deleteMysqlRow(table: AllowedTable, id: string): Promise<boolean> {
  const pool = await getMysqlPool();
  if (!pool || !id) return false;

  await pool.execute(`DELETE FROM \`${table}\` WHERE \`id\` = ?`, [id]);
  return true;
}

export async function readAdminUsersFromMysql(): Promise<any[] | null> {
  const attempt = async (): Promise<any[] | null> => {
    const pool = await getMysqlPool();
    if (!pool) return null;
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM `admin_users`');
    return rows.map((r) => deserializeRow('admin_users', r));
  };

  try {
    return await attempt();
  } catch (err: any) {
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    const transient = new Set(['ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'EPIPE', 'ETIMEDOUT']);
    if (transient.has(err?.code || '')) {
      // Reset stale pool once and retry cleanly
      if (activePool) {
        try {
          await activePool.end();
        } catch {
          // ignore close error
        }
        activePool = null;
      }
      try {
        return await attempt();
      } catch (retryErr: any) {
        console.warn('[MySQL Read admin_users Retry Error]:', retryErr?.message || retryErr);
        return null;
      }
    }
    console.warn('[MySQL Read admin_users Error]:', err?.message || err);
    return null;
  }
}

export async function readAllFromMysql(): Promise<Record<string, any> | null> {
  const pool = await getMysqlPool();
  if (!pool) return null;

  try {
    const store: Record<string, any> = {};

    const readTable = async (table: AllowedTable): Promise<any[]> => {
      try {
        const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM \`${table}\``);
        return rows.map((r) => deserializeRow(table, r));
      } catch (err: any) {
        if (err?.code === 'ER_NO_SUCH_TABLE') {
          return [];
        }
        throw err;
      }
    };

    const [
      settingsRows,
      people,
      news,
      announcements,
      achievements,
      galleries,
      galleryImages,
      facilities,
      agendas,
      users,
      media,
    ] = await Promise.all([
      readTable('school_settings'),
      readTable('people'),
      readTable('news'),
      readTable('announcements'),
      readTable('achievements'),
      readTable('galleries'),
      readTable('gallery_images'),
      readTable('facilities'),
      readTable('agendas'),
      readTable('admin_users'),
      readTable('media_files'),
    ]);

    if (settingsRows.length > 0) {
      store.settings = settingsRows[0];
      store.school_settings = settingsRows[0];
    }
    if (people.length > 0) store.people = people;
    if (news.length > 0) store.news = news;
    if (announcements.length > 0) store.announcements = announcements;
    if (achievements.length > 0) store.achievements = achievements;
    if (galleries.length > 0) store.galleries = galleries;
    if (galleryImages.length > 0) store.gallery_images = galleryImages;
    if (facilities.length > 0) store.facilities = facilities;
    if (agendas.length > 0) store.agendas = agendas;
    if (users.length > 0) store.users = users;
    if (media.length > 0) store.media = media;

    store.mysql_connected = true;
    store.updated_at = new Date().toISOString();

    return store;
  } catch (err) {
    console.warn('[MySQL Read Error]:', (err as Error).message);
    return null;
  }
}
