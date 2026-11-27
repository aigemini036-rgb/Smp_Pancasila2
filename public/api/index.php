<?php
declare(strict_types=1);

define('SMP_API', true);
ini_set('display_errors', '0');
error_reporting(E_ALL);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

const STORAGE_DIR = __DIR__ . '/storage';
const CONFIG_FILE = STORAGE_DIR . '/mysql-config.php';
const STORE_FILE = STORAGE_DIR . '/store.json';
const SCHEMA_FILE = __DIR__ . '/../mysql-schema.sql';

const REQUIRED_TABLES = [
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
];

const TABLE_COLUMNS = [
    'school_settings' => [
        'id', 'school_name', 'logo', 'address', 'phone', 'email', 'description',
        'vision', 'mission', 'history', 'operating_hours', 'npsn', 'accreditation',
        'accreditation_label', 'total_students', 'stat_students_label', 'total_teachers',
        'stat_teachers_label', 'total_achievements', 'stat_achievements_label',
        'social_links', 'contact_other', 'headmaster_section_background',
        'headmaster_background_position', 'headmaster_background_opacity',
        'website_title', 'website_tagline', 'meta_description', 'meta_keywords',
        'banner_announcement_enabled', 'banner_announcement_text',
        'banner_announcement_link', 'whatsapp_number', 'whatsapp_chat_widget_enabled',
        'google_maps_embed', 'footer_copyright', 'maintenance_mode', 'updated_at',
    ],
    'people' => [
        'id', 'name', 'slug', 'photo', 'position', 'category', 'nip_nuptk',
        'education', 'subject', 'education_history', 'work_history', 'short_bio',
        'contact', 'website', 'achievements_note', 'status', 'published',
        'created_at', 'updated_at',
    ],
    'news' => [
        'id', 'title', 'slug', 'thumbnail', 'content', 'author_id', 'author_name',
        'category', 'status', 'created_at', 'updated_at', 'published_at',
    ],
    'announcements' => [
        'id', 'slug', 'title', 'content', 'status', 'start_date', 'end_date',
        'attachment_url', 'created_at', 'updated_at',
    ],
    'achievements' => [
        'id', 'slug', 'title', 'description', 'category', 'level', 'recipient_name',
        'recipient_id', 'year', 'documentation', 'status', 'created_at', 'updated_at',
    ],
    'galleries' => [
        'id', 'title', 'description', 'cover_image', 'status', 'created_at', 'updated_at',
    ],
    'gallery_images' => [
        'id', 'gallery_id', 'image', 'caption', 'date', 'status', 'created_at',
    ],
    'facilities' => [
        'id', 'name', 'description', 'photo', 'image', 'location', 'condition',
        'specifications', 'status', 'published', 'created_at', 'updated_at',
    ],
    'agendas' => [
        'id', 'title', 'date', 'location', 'status',
    ],
    'admin_users' => [
        'id', 'full_name', 'email', 'password', 'role', 'avatar', 'phone',
        'linked_person_id', 'status', 'last_login', 'created_at', 'updated_at',
    ],
    'media_files' => [
        'id', 'file_name', 'file_path', 'file_type', 'file_size', 'alt_text',
        'uploaded_by', 'created_at',
    ],
];

if (!is_dir(STORAGE_DIR)) {
    @mkdir(STORAGE_DIR, 0755, true);
}

function sendJson(array $payload, int $status = 200): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function getJsonBody(): array {
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function readJsonStore(): array {
    if (!file_exists(STORE_FILE)) {
        return [];
    }
    $content = @file_get_contents(STORE_FILE);
    if (!$content) {
        return [];
    }
    $decoded = json_decode($content, true);
    return is_array($decoded) ? $decoded : [];
}

function writeJsonStore(array $data): bool {
    if (!is_dir(STORAGE_DIR)) {
        @mkdir(STORAGE_DIR, 0755, true);
    }
    $encoded = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return @file_put_contents(STORE_FILE, $encoded) !== false;
}

function getSavedMysqlConfig(): ?array {
    if (!file_exists(CONFIG_FILE)) {
        return null;
    }
    $cfg = @include CONFIG_FILE;
    if (!is_array($cfg)) {
        return null;
    }
    $host = trim((string)($cfg['host'] ?? ''));
    $user = trim((string)($cfg['user'] ?? ''));
    $database = trim((string)($cfg['database'] ?? ''));
    if ($host === '' || $user === '' || $database === '') {
        return null;
    }
    return [
        'host' => $host,
        'port' => (int)($cfg['port'] ?? 3306) ?: 3306,
        'user' => $user,
        'password' => (string)($cfg['password'] ?? ''),
        'database' => $database,
        'ssl' => !empty($cfg['ssl']),
    ];
}

function saveMysqlConfig(array $cfg): bool {
    if (!is_dir(STORAGE_DIR)) {
        @mkdir(STORAGE_DIR, 0755, true);
    }
    $clean = [
        'host' => trim((string)($cfg['host'] ?? 'localhost')),
        'port' => (int)($cfg['port'] ?? 3306) ?: 3306,
        'user' => trim((string)($cfg['user'] ?? '')),
        'password' => (string)($cfg['password'] ?? ''),
        'database' => trim((string)($cfg['database'] ?? '')),
        'ssl' => !empty($cfg['ssl']),
    ];
    $php = "<?php\nif (!defined('SMP_API')) { http_response_code(403); exit; }\nreturn " . var_export($clean, true) . ";\n";
    return @file_put_contents(CONFIG_FILE, $php) !== false;
}

function createPdo(array $cfg): PDO {
    $host = $cfg['host'];
    $port = (int)($cfg['port'] ?? 3306) ?: 3306;
    $db = $cfg['database'];
    $dsn = "mysql:host={$host};port={$port};dbname={$db};charset=utf8mb4";

    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_TIMEOUT => 8,
    ];

    if (defined('PDO::MYSQL_ATTR_INIT_COMMAND')) {
        $options[PDO::MYSQL_ATTR_INIT_COMMAND] = 'SET NAMES utf8mb4';
    }

    if (!empty($cfg['ssl'])) {
        if (defined('PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT')) {
            $options[PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT] = false;
        }
    }

    return new PDO($dsn, $cfg['user'], $cfg['password'], $options);
}

function getActivePdo(): ?PDO {
    $cfg = getSavedMysqlConfig();
    if (!$cfg) {
        return null;
    }
    try {
        return createPdo($cfg);
    } catch (Throwable $e) {
        return null;
    }
}

function friendlyMysqlError(Throwable $e, array $target): string {
    $msg = $e->getMessage();
    $lower = strtolower($msg);

    if (strpos($lower, 'access denied') !== false || strpos($lower, '1045') !== false) {
        return 'Username atau password database MySQL salah untuk user "' . $target['user'] . '".';
    }
    if (strpos($lower, 'unknown database') !== false || strpos($lower, '1049') !== false) {
        return 'Database "' . $target['database'] . '" tidak ditemukan di MySQL Hostinger Anda.';
    }
    if (strpos($lower, 'not allowed to connect') !== false || strpos($lower, '1130') !== false) {
        return 'IP server belum diizinkan mengakses MySQL. Tambahkan "%" di menu Remote MySQL hPanel.';
    }
    if (strpos($lower, 'ssl') !== false) {
        return 'Server MySQL tidak mendukung opsi SSL tersebut. Matikan centang "Gunakan Koneksi SSL / TLS" lalu coba lagi.';
    }
    if (strpos($lower, 'connection refused') !== false || strpos($lower, 'timed out') !== false || strpos($lower, '2002') !== false) {
        if ($target['host'] !== 'localhost' && $target['host'] !== '127.0.0.1') {
            return 'Koneksi ke ' . $target['host'] . ':' . $target['port'] . ' ditolak/timeout. Karena file PHP ini berjalan di server Hostinger, coba ubah Host MySQL menjadi "localhost" atau pastikan Remote MySQL (%) aktif.';
        }
        return 'Koneksi ke MySQL ditolak (' . $target['host'] . ':' . $target['port'] . '). Pastikan Host MySQL benar (gunakan "localhost" di shared hosting Hostinger).';
    }
    if (strpos($lower, 'getaddrinfo') !== false || strpos($lower, 'name or service not known') !== false) {
        return 'Host server MySQL "' . $target['host'] . '" tidak ditemukan.';
    }
    return $msg ?: 'Gagal terhubung ke server MySQL.';
}

function testMysqlConnectionPhp(?array $override = null): array {
    $active = getSavedMysqlConfig();
    $target = null;

    if ($override && !empty($override['host']) && !empty($override['user']) && !empty($override['database'])) {
        $host = trim((string)$override['host']);
        $user = trim((string)$override['user']);
        $pass = array_key_exists('password', $override) && $override['password'] !== ''
            ? (string)$override['password']
            : (($active && $active['host'] === $host && $active['user'] === $user) ? $active['password'] : (string)($override['password'] ?? ''));

        $target = [
            'host' => $host,
            'port' => (int)($override['port'] ?? 3306) ?: 3306,
            'user' => $user,
            'password' => $pass,
            'database' => trim((string)$override['database']),
            'ssl' => !empty($override['ssl']),
        ];
    } else {
        $target = $active;
    }

    if (!$target || empty($target['host']) || empty($target['user']) || empty($target['database'])) {
        return [
            'success' => false,
            'message' => 'Host, Username, dan Nama Database MySQL wajib diisi.',
        ];
    }

    $start = microtime(true);
    try {
        $pdo = createPdo($target);
        $verStmt = $pdo->query('SELECT VERSION() AS version');
        $verRow = $verStmt ? $verStmt->fetch() : null;
        $version = $verRow['version'] ?? 'MySQL';

        $tblStmt = $pdo->query('SHOW TABLES');
        $existingTables = [];
        if ($tblStmt) {
            while ($row = $tblStmt->fetch(PDO::FETCH_NUM)) {
                $existingTables[] = (string)$row[0];
            }
        }
        $missingTables = array_values(array_diff(REQUIRED_TABLES, $existingTables));
        $latencyMs = (int)round((microtime(true) - $start) * 1000);

        return [
            'success' => true,
            'message' => count($missingTables) === 0
                ? "Terhubung ke MySQL {$version} ({$latencyMs}ms). Semua " . count(REQUIRED_TABLES) . ' tabel sekolah sudah siap!'
                : "Terhubung ke MySQL {$version} ({$latencyMs}ms). Ditemukan " . count($existingTables) . ' tabel (' . count($missingTables) . ' tabel belum dibuat).',
            'version' => (string)$version,
            'latencyMs' => $latencyMs,
            'tables' => $existingTables,
            'missingTables' => $missingTables,
        ];
    } catch (Throwable $e) {
        return [
            'success' => false,
            'message' => friendlyMysqlError($e, $target),
            'latencyMs' => (int)round((microtime(true) - $start) * 1000),
        ];
    }
}

function getCreateTableStatements(): array {
    return [
        "CREATE TABLE IF NOT EXISTS `school_settings` (
            `id` VARCHAR(128) PRIMARY KEY,
            `school_name` VARCHAR(255) NOT NULL DEFAULT 'SMP Pancasila Ponokawan',
            `logo` LONGTEXT,
            `address` TEXT,
            `phone` VARCHAR(255),
            `email` VARCHAR(255),
            `description` LONGTEXT,
            `vision` LONGTEXT,
            `mission` LONGTEXT,
            `history` LONGTEXT,
            `operating_hours` TEXT,
            `npsn` VARCHAR(64) DEFAULT '20501234',
            `accreditation` VARCHAR(128) DEFAULT 'Akreditasi A',
            `accreditation_label` VARCHAR(255) DEFAULT 'Status Akreditasi Unggul',
            `total_students` VARCHAR(64) DEFAULT '450+',
            `stat_students_label` VARCHAR(255) DEFAULT 'Peserta Didik Aktif',
            `total_teachers` VARCHAR(64) DEFAULT '28+',
            `stat_teachers_label` VARCHAR(255) DEFAULT 'Guru & Tenaga Kependidikan',
            `total_achievements` VARCHAR(64) DEFAULT '50+',
            `stat_achievements_label` VARCHAR(255) DEFAULT 'Prestasi & Kejuaraan',
            `social_links` LONGTEXT,
            `contact_other` TEXT,
            `headmaster_section_background` LONGTEXT,
            `headmaster_background_position` VARCHAR(32) DEFAULT 'center',
            `headmaster_background_opacity` DECIMAL(4,2) DEFAULT 0.15,
            `website_title` VARCHAR(255) DEFAULT 'SMP Pancasila Ponokawan - Krian, Sidoarjo',
            `website_tagline` TEXT,
            `meta_description` TEXT,
            `meta_keywords` TEXT,
            `banner_announcement_enabled` TINYINT(1) DEFAULT 0,
            `banner_announcement_text` TEXT,
            `banner_announcement_link` TEXT,
            `whatsapp_number` VARCHAR(64) DEFAULT '6281234567890',
            `whatsapp_chat_widget_enabled` TINYINT(1) DEFAULT 1,
            `google_maps_embed` LONGTEXT,
            `footer_copyright` TEXT,
            `maintenance_mode` TINYINT(1) DEFAULT 0,
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `people` (
            `id` VARCHAR(128) PRIMARY KEY,
            `name` VARCHAR(255) NOT NULL,
            `slug` VARCHAR(255) NOT NULL,
            `photo` LONGTEXT,
            `position` VARCHAR(255) NOT NULL,
            `category` VARCHAR(64) NOT NULL,
            `nip_nuptk` VARCHAR(128),
            `education` VARCHAR(255),
            `subject` VARCHAR(255),
            `education_history` LONGTEXT,
            `work_history` LONGTEXT,
            `short_bio` LONGTEXT,
            `contact` VARCHAR(255),
            `website` TEXT,
            `achievements_note` LONGTEXT,
            `status` VARCHAR(32) NOT NULL DEFAULT 'active',
            `published` TINYINT(1) NOT NULL DEFAULT 1,
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `news` (
            `id` VARCHAR(128) PRIMARY KEY,
            `title` VARCHAR(500) NOT NULL,
            `slug` VARCHAR(255) NOT NULL,
            `thumbnail` LONGTEXT,
            `content` LONGTEXT NOT NULL,
            `author_id` VARCHAR(128) DEFAULT 'admin',
            `author_name` VARCHAR(255) DEFAULT 'Humas SMP Pancasila',
            `category` VARCHAR(128) DEFAULT 'Berita Sekolah',
            `status` VARCHAR(32) NOT NULL DEFAULT 'published',
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64),
            `published_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `announcements` (
            `id` VARCHAR(128) PRIMARY KEY,
            `slug` VARCHAR(255) NOT NULL,
            `title` VARCHAR(500) NOT NULL,
            `content` LONGTEXT NOT NULL,
            `status` VARCHAR(32) NOT NULL DEFAULT 'active',
            `start_date` VARCHAR(64),
            `end_date` VARCHAR(64),
            `attachment_url` LONGTEXT,
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `achievements` (
            `id` VARCHAR(128) PRIMARY KEY,
            `slug` VARCHAR(255) NOT NULL,
            `title` VARCHAR(500) NOT NULL,
            `description` LONGTEXT,
            `category` VARCHAR(128) NOT NULL,
            `level` VARCHAR(64) NOT NULL,
            `recipient_name` VARCHAR(255),
            `recipient_id` VARCHAR(128),
            `year` INT NOT NULL DEFAULT 2026,
            `documentation` LONGTEXT,
            `status` VARCHAR(32) NOT NULL DEFAULT 'published',
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `galleries` (
            `id` VARCHAR(128) PRIMARY KEY,
            `title` VARCHAR(255) NOT NULL,
            `description` LONGTEXT,
            `cover_image` LONGTEXT,
            `status` VARCHAR(32) NOT NULL DEFAULT 'published',
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `gallery_images` (
            `id` VARCHAR(128) PRIMARY KEY,
            `gallery_id` VARCHAR(128) NOT NULL,
            `image` LONGTEXT NOT NULL,
            `caption` TEXT,
            `date` VARCHAR(64),
            `status` VARCHAR(32) NOT NULL DEFAULT 'published',
            `created_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `facilities` (
            `id` VARCHAR(128) PRIMARY KEY,
            `name` VARCHAR(255) NOT NULL,
            `description` LONGTEXT,
            `photo` LONGTEXT,
            `image` LONGTEXT,
            `location` VARCHAR(255),
            `condition` VARCHAR(255),
            `specifications` LONGTEXT,
            `status` VARCHAR(32) NOT NULL DEFAULT 'published',
            `published` TINYINT(1) DEFAULT 1,
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `agendas` (
            `id` VARCHAR(128) PRIMARY KEY,
            `title` VARCHAR(500) NOT NULL,
            `date` VARCHAR(128),
            `location` VARCHAR(255),
            `status` VARCHAR(64) DEFAULT 'Akan Datang'
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `admin_users` (
            `id` VARCHAR(128) PRIMARY KEY,
            `full_name` VARCHAR(255) NOT NULL,
            `email` VARCHAR(255) NOT NULL,
            `password` VARCHAR(255),
            `role` VARCHAR(32) NOT NULL DEFAULT 'editor',
            `avatar` LONGTEXT,
            `phone` VARCHAR(64),
            `linked_person_id` VARCHAR(128),
            `status` VARCHAR(32) NOT NULL DEFAULT 'active',
            `last_login` VARCHAR(64),
            `created_at` VARCHAR(64),
            `updated_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        "CREATE TABLE IF NOT EXISTS `media_files` (
            `id` VARCHAR(128) PRIMARY KEY,
            `file_name` VARCHAR(255) NOT NULL,
            `file_path` LONGTEXT NOT NULL,
            `file_type` VARCHAR(128) NOT NULL,
            `file_size` INT NOT NULL DEFAULT 0,
            `alt_text` TEXT,
            `uploaded_by` VARCHAR(255) DEFAULT 'Admin',
            `created_at` VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
    ];
}

function setupMysqlTablesPhp(?PDO $pdo = null): array {
    $pdo = $pdo ?: getActivePdo();
    if (!$pdo) {
        return [
            'success' => false,
            'message' => 'MySQL belum terhubung. Silakan isi kredensial MySQL Hostinger Anda terlebih dahulu.',
            'createdCount' => 0,
        ];
    }
    try {
        $stmts = getCreateTableStatements();
        foreach ($stmts as $sql) {
            $pdo->exec($sql);
        }
        return [
            'success' => true,
            'message' => 'Semua ' . count($stmts) . ' tabel database sekolah berhasil dibuat / diverifikasi di MySQL Hostinger!',
            'createdCount' => count($stmts),
        ];
    } catch (Throwable $e) {
        return [
            'success' => false,
            'message' => 'Gagal membuat tabel di MySQL: ' . $e->getMessage(),
            'createdCount' => 0,
        ];
    }
}

function resolveTableNamePhp(string $input): ?string {
    $norm = strtolower(trim($input));
    if ($norm === 'settings' || $norm === 'school_settings') return 'school_settings';
    if ($norm === 'users' || $norm === 'admin_users') return 'admin_users';
    if ($norm === 'media' || $norm === 'media_files') return 'media_files';
    return in_array($norm, REQUIRED_TABLES, true) ? $norm : null;
}

function serializeValuePhp(string $col, $val) {
    if ($val === null) return null;
    if ($col === 'social_links') {
        return is_string($val) ? $val : json_encode($val ?: new stdClass());
    }
    if (in_array($col, ['published', 'banner_announcement_enabled', 'whatsapp_chat_widget_enabled', 'maintenance_mode'], true)) {
        return $val ? 1 : 0;
    }
    if ($col === 'headmaster_background_opacity') {
        return is_numeric($val) ? (float)$val : 0.15;
    }
    if ($col === 'year' || $col === 'file_size') {
        return is_numeric($val) ? (int)$val : 0;
    }
    if (is_array($val) || is_object($val)) {
        return json_encode($val, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    return $val;
}

function deserializeRowPhp(string $table, array $row): array {
    if ($table === 'school_settings') {
        if (isset($row['social_links']) && is_string($row['social_links'])) {
            $decoded = json_decode($row['social_links'], true);
            $row['social_links'] = is_array($decoded) ? $decoded : new stdClass();
        } elseif (empty($row['social_links'])) {
            $row['social_links'] = new stdClass();
        }
        $row['banner_announcement_enabled'] = !empty($row['banner_announcement_enabled']);
        $row['whatsapp_chat_widget_enabled'] = !isset($row['whatsapp_chat_widget_enabled']) ? true : !empty($row['whatsapp_chat_widget_enabled']);
        $row['maintenance_mode'] = !empty($row['maintenance_mode']);
        if (isset($row['headmaster_background_opacity'])) {
            $row['headmaster_background_opacity'] = (float)$row['headmaster_background_opacity'];
        }
    }
    if ($table === 'people' || $table === 'facilities') {
        $row['published'] = !isset($row['published']) ? true : !empty($row['published']);
    }
    if ($table === 'achievements' && isset($row['year'])) {
        $row['year'] = (int)$row['year'];
    }
    if ($table === 'media_files' && isset($row['file_size'])) {
        $row['file_size'] = (int)$row['file_size'];
    }
    return $row;
}

function isListArrayPhp(array $arr): bool {
    if ($arr === []) {
        return true;
    }
    return array_keys($arr) === range(0, count($arr) - 1);
}

function upsertMysqlRowsPhp(PDO $pdo, string $table, array $rowsInput): int {
    if (!isset(TABLE_COLUMNS[$table]) || $rowsInput === []) {
        return 0;
    }
    $isList = isListArrayPhp($rowsInput);
    $rows = $isList ? $rowsInput : [$rowsInput];
    $allowedCols = TABLE_COLUMNS[$table];
    $affected = 0;

    foreach ($rows as $row) {
        if (!is_array($row)) continue;
        $id = $row['id'] ?? ($table === 'school_settings' ? 'set-001' : '');
        if (!$id) continue;
        $row['id'] = (string)$id;

        $colsToUse = [];
        foreach ($allowedCols as $col) {
            if (array_key_exists($col, $row)) {
                $colsToUse[] = $col;
            }
        }
        if (!in_array('id', $colsToUse, true)) {
            array_unshift($colsToUse, 'id');
        }

        $colSql = implode(', ', array_map(fn($c) => "`{$c}`", $colsToUse));
        $placeholders = implode(', ', array_fill(0, count($colsToUse), '?'));
        $updateCols = array_values(array_filter($colsToUse, fn($c) => $c !== 'id'));
        $updateSql = count($updateCols) > 0
            ? implode(', ', array_map(fn($c) => "`{$c}` = VALUES(`{$c}`)", $updateCols))
            : '`id` = VALUES(`id`)';

        $values = array_map(fn($c) => serializeValuePhp($c, $row[$c] ?? null), $colsToUse);
        $sql = "INSERT INTO `{$table}` ({$colSql}) VALUES ({$placeholders}) ON DUPLICATE KEY UPDATE {$updateSql}";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($values);
        $affected++;
    }

    return $affected;
}

function replaceMysqlTableRowsPhp(PDO $pdo, string $table, array $rows): int {
    if (!isset(TABLE_COLUMNS[$table])) {
        return 0;
    }
    upsertMysqlRowsPhp($pdo, $table, $rows);

    $ids = [];
    foreach ($rows as $r) {
        if (is_array($r) && !empty($r['id'])) {
            $ids[] = (string)$r['id'];
        }
    }

    if (count($ids) > 0) {
        $placeholders = implode(', ', array_fill(0, count($ids), '?'));
        $stmt = $pdo->prepare("DELETE FROM `{$table}` WHERE `id` NOT IN ({$placeholders})");
        $stmt->execute($ids);
    } else {
        $pdo->exec("DELETE FROM `{$table}`");
    }

    return count($rows);
}

function readAllFromMysqlPhp(PDO $pdo): ?array {
    try {
        $readTable = function (string $table) use ($pdo): array {
            try {
                $stmt = $pdo->query("SELECT * FROM `{$table}`");
                $rows = $stmt ? $stmt->fetchAll() : [];
                return array_map(fn($r) => deserializeRowPhp($table, $r), $rows);
            } catch (PDOException $e) {
                if ((string)$e->getCode() === '42S02') {
                    return [];
                }
                throw $e;
            }
        };

        $store = [];
        $settings = $readTable('school_settings');
        $people = $readTable('people');
        $news = $readTable('news');
        $announcements = $readTable('announcements');
        $achievements = $readTable('achievements');
        $galleries = $readTable('galleries');
        $galleryImages = $readTable('gallery_images');
        $facilities = $readTable('facilities');
        $agendas = $readTable('agendas');
        $users = $readTable('admin_users');
        $media = $readTable('media_files');

        if (count($settings) > 0) {
            $store['settings'] = $settings[0];
            $store['school_settings'] = $settings[0];
        }
        if (count($people) > 0) $store['people'] = $people;
        if (count($news) > 0) $store['news'] = $news;
        if (count($announcements) > 0) $store['announcements'] = $announcements;
        if (count($achievements) > 0) $store['achievements'] = $achievements;
        if (count($galleries) > 0) $store['galleries'] = $galleries;
        if (count($galleryImages) > 0) $store['gallery_images'] = $galleryImages;
        if (count($facilities) > 0) $store['facilities'] = $facilities;
        if (count($agendas) > 0) $store['agendas'] = $agendas;
        if (count($users) > 0) $store['users'] = $users;
        if (count($media) > 0) $store['media'] = $media;

        $store['mysql_connected'] = true;
        $store['updated_at'] = gmdate('c');
        return $store;
    } catch (Throwable $e) {
        return null;
    }
}

function runMysqlWriteWithAutoSetupPhp(PDO $pdo, callable $fn): array {
    try {
        $fn();
        return ['ok' => true];
    } catch (PDOException $e) {
        if ((string)$e->getCode() === '42S02') {
            $setup = setupMysqlTablesPhp($pdo);
            if (!empty($setup['success'])) {
                try {
                    $fn();
                    return ['ok' => true];
                } catch (Throwable $retryErr) {
                    return ['ok' => false, 'error' => $retryErr->getMessage()];
                }
            }
        }
        return ['ok' => false, 'error' => $e->getMessage()];
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => $e->getMessage()];
    }
}

// Parse request method & route
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$route = '';
if (!empty($_GET['_route'])) {
    $route = '/' . ltrim((string)$_GET['_route'], '/');
} else {
    $uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    $pos = strpos($uriPath, '/api');
    $route = $pos !== false ? substr($uriPath, $pos + 4) : $uriPath;
    $route = '/' . ltrim((string)$route, '/');
}
$route = rtrim($route, '/');
if ($route === '') $route = '/';

// -----------------------------------------------------------------------------
// Route: GET /api/health
// -----------------------------------------------------------------------------
if ($method === 'GET' && $route === '/health') {
    $cfg = getSavedMysqlConfig();
    $mysqlConfigured = $cfg !== null;
    $mysqlConnected = false;
    if ($mysqlConfigured) {
        $pdo = getActivePdo();
        if ($pdo) {
            try {
                $pdo->query('SELECT 1');
                $mysqlConnected = true;
            } catch (Throwable $e) {
                $mysqlConnected = false;
            }
        }
    }
    sendJson([
        'status' => 'ok',
        'runtime' => 'php-hostinger',
        'timestamp' => gmdate('c'),
        'storeExists' => file_exists(STORE_FILE),
        'mysqlConfigured' => $mysqlConfigured,
        'mysqlConnected' => $mysqlConnected,
        'mysqlSource' => $mysqlConfigured ? 'hostinger-php' : 'none',
    ]);
}

// -----------------------------------------------------------------------------
// Route: GET /api/mysql/config
// -----------------------------------------------------------------------------
if ($method === 'GET' && $route === '/mysql/config') {
    $cfg = getSavedMysqlConfig();
    sendJson([
        'runtime' => 'php-hostinger',
        'config' => $cfg ? [
            'host' => $cfg['host'],
            'port' => $cfg['port'],
            'user' => $cfg['user'],
            'database' => $cfg['database'],
            'ssl' => $cfg['ssl'],
            'hasPassword' => $cfg['password'] !== '',
        ] : [
            'host' => 'localhost',
            'port' => 3306,
            'user' => '',
            'database' => '',
            'ssl' => false,
            'hasPassword' => false,
        ],
        'isConfigured' => $cfg !== null,
        'source' => $cfg !== null ? 'hostinger-php' : 'none',
        'envExists' => false,
        'schemaExists' => file_exists(SCHEMA_FILE),
        'requiredTables' => REQUIRED_TABLES,
    ]);
}

// -----------------------------------------------------------------------------
// Route: POST /api/mysql/test
// -----------------------------------------------------------------------------
if ($method === 'POST' && $route === '/mysql/test') {
    $body = getJsonBody();
    $hasOverride = !empty($body['host']) && !empty($body['user']) && !empty($body['database']);
    $res = testMysqlConnectionPhp($hasOverride ? $body : null);
    sendJson($res);
}

// -----------------------------------------------------------------------------
// Route: POST /api/mysql/connect
// -----------------------------------------------------------------------------
if ($method === 'POST' && $route === '/mysql/connect') {
    $body = getJsonBody();
    $host = trim((string)($body['host'] ?? ''));
    $port = (int)($body['port'] ?? 3306) ?: 3306;
    $user = trim((string)($body['user'] ?? ''));
    $database = trim((string)($body['database'] ?? ''));
    $ssl = !empty($body['ssl']);

    if ($host === '' || $user === '' || $database === '') {
        sendJson([
            'success' => false,
            'message' => 'Host, Username, dan Nama Database MySQL wajib diisi.',
        ], 400);
    }

    $active = getSavedMysqlConfig();
    $password = (isset($body['password']) && is_string($body['password']) && $body['password'] !== '')
        ? $body['password']
        : (($active && $active['host'] === $host && $active['user'] === $user) ? $active['password'] : (string)($body['password'] ?? ''));

    $testRes = testMysqlConnectionPhp([
        'host' => $host,
        'port' => $port,
        'user' => $user,
        'password' => $password,
        'database' => $database,
        'ssl' => $ssl,
    ]);

    if (empty($testRes['success'])) {
        sendJson($testRes, 400);
    }

    $saved = saveMysqlConfig([
        'host' => $host,
        'port' => $port,
        'user' => $user,
        'password' => $password,
        'database' => $database,
        'ssl' => $ssl,
    ]);

    if (!$saved) {
        sendJson([
            'success' => false,
            'message' => 'Terhubung ke MySQL, namun gagal menyimpan konfigurasi ke folder api/storage/. Pastikan izin folder 755.',
        ], 500);
    }

    $testRes['connected'] = true;
    sendJson($testRes);
}

// -----------------------------------------------------------------------------
// Route: POST /api/mysql/setup-tables
// -----------------------------------------------------------------------------
if ($method === 'POST' && $route === '/mysql/setup-tables') {
    $res = setupMysqlTablesPhp();
    sendJson($res, !empty($res['success']) ? 200 : 400);
}

// -----------------------------------------------------------------------------
// Route: GET /api/mysql/download-sql
// -----------------------------------------------------------------------------
if ($method === 'GET' && $route === '/mysql/download-sql') {
    if (!file_exists(SCHEMA_FILE)) {
        sendJson(['error' => 'File skema mysql-schema.sql tidak ditemukan.'], 404);
    }
    header('Content-Type: application/sql; charset=utf-8');
    header('Content-Disposition: attachment; filename="mysql-schema.sql"');
    readfile(SCHEMA_FILE);
    exit;
}

// -----------------------------------------------------------------------------
// Route: DELETE /api/mysql/config
// -----------------------------------------------------------------------------
if ($method === 'DELETE' && $route === '/mysql/config') {
    if (file_exists(CONFIG_FILE)) {
        @unlink(CONFIG_FILE);
    }
    sendJson([
        'success' => true,
        'message' => 'Konfigurasi koneksi MySQL Hostinger berhasil diputus.',
    ]);
}

// -----------------------------------------------------------------------------
// Route: GET /api/data
// -----------------------------------------------------------------------------
if ($method === 'GET' && $route === '/data') {
    $fallback = readJsonStore();
    $pdo = getActivePdo();
    if ($pdo) {
        $mysqlStore = readAllFromMysqlPhp($pdo);
        if (is_array($mysqlStore)) {
            $hasData = !empty($mysqlStore['settings'])
                || !empty($mysqlStore['people'])
                || !empty($mysqlStore['news'])
                || !empty($mysqlStore['announcements'])
                || !empty($mysqlStore['achievements'])
                || !empty($mysqlStore['galleries'])
                || !empty($mysqlStore['facilities'])
                || !empty($mysqlStore['agendas'])
                || !empty($mysqlStore['users']);

            if ($hasData) {
                $merged = array_merge($fallback, $mysqlStore);
                $merged['mysql_connected'] = true;
                $merged['mysql_empty'] = false;
                sendJson($merged);
            }

            $fallback['mysql_connected'] = true;
            $fallback['mysql_empty'] = true;
            sendJson($fallback);
        }
    }
    sendJson($fallback);
}

// -----------------------------------------------------------------------------
// Route: POST /api/data/reset
// -----------------------------------------------------------------------------
if ($method === 'POST' && $route === '/data/reset') {
    if (file_exists(STORE_FILE)) {
        @unlink(STORE_FILE);
    }
    sendJson(['success' => true, 'message' => 'Data store lokal server berhasil direset.']);
}

// -----------------------------------------------------------------------------
// Route: POST /api/data (Bulk upsert)
// -----------------------------------------------------------------------------
if ($method === 'POST' && $route === '/data') {
    $incoming = getJsonBody();
    $current = readJsonStore();
    $updated = array_merge($current, $incoming);
    $updated['updated_at'] = gmdate('c');
    writeJsonStore($updated);

    $mysqlSynced = false;
    $mysqlError = null;
    $pdo = getActivePdo();

    if ($pdo) {
        $writeRes = runMysqlWriteWithAutoSetupPhp($pdo, function () use ($pdo, $incoming) {
            if (!empty($incoming['settings']) || !empty($incoming['school_settings'])) {
                upsertMysqlRowsPhp($pdo, 'school_settings', $incoming['settings'] ?? $incoming['school_settings']);
            }
            if (isset($incoming['people']) && is_array($incoming['people'])) {
                replaceMysqlTableRowsPhp($pdo, 'people', $incoming['people']);
            }
            if (isset($incoming['news']) && is_array($incoming['news'])) {
                replaceMysqlTableRowsPhp($pdo, 'news', $incoming['news']);
            }
            if (isset($incoming['announcements']) && is_array($incoming['announcements'])) {
                replaceMysqlTableRowsPhp($pdo, 'announcements', $incoming['announcements']);
            }
            if (isset($incoming['achievements']) && is_array($incoming['achievements'])) {
                replaceMysqlTableRowsPhp($pdo, 'achievements', $incoming['achievements']);
            }
            if (isset($incoming['galleries']) && is_array($incoming['galleries'])) {
                replaceMysqlTableRowsPhp($pdo, 'galleries', $incoming['galleries']);
            }
            if (isset($incoming['gallery_images']) && is_array($incoming['gallery_images'])) {
                replaceMysqlTableRowsPhp($pdo, 'gallery_images', $incoming['gallery_images']);
            }
            if (isset($incoming['facilities']) && is_array($incoming['facilities'])) {
                replaceMysqlTableRowsPhp($pdo, 'facilities', $incoming['facilities']);
            }
            if (isset($incoming['agendas']) && is_array($incoming['agendas'])) {
                replaceMysqlTableRowsPhp($pdo, 'agendas', $incoming['agendas']);
            }
            $users = $incoming['users'] ?? ($incoming['admin_users'] ?? null);
            if (is_array($users)) {
                replaceMysqlTableRowsPhp($pdo, 'admin_users', $users);
            }
            $media = $incoming['media'] ?? ($incoming['media_files'] ?? null);
            if (is_array($media)) {
                replaceMysqlTableRowsPhp($pdo, 'media_files', $media);
            }
        });
        $mysqlSynced = !empty($writeRes['ok']);
        $mysqlError = $writeRes['error'] ?? null;
    }

    sendJson([
        'success' => true,
        'mysqlSynced' => $mysqlSynced,
        'mysqlError' => $mysqlError,
        'message' => $mysqlSynced
            ? 'Seluruh data berhasil disinkronkan ke MySQL Hostinger!'
            : 'Seluruh data berhasil disinkronkan ke server.',
        'updated_at' => $updated['updated_at'],
    ]);
}

// -----------------------------------------------------------------------------
// Route: POST /api/data/:table
// -----------------------------------------------------------------------------
if ($method === 'POST' && preg_match('#^/data/([^/]+)$#', $route, $m)) {
    $table = $m[1];
    $payload = getJsonBody();
    $store = readJsonStore();

    if ($table === 'settings' || $table === 'school_settings') {
        $existing = is_array($store['settings'] ?? null) ? $store['settings'] : [];
        $store['settings'] = array_merge($existing, $payload, ['updated_at' => gmdate('c')]);
        $store['school_settings'] = $store['settings'];
    } elseif (isListArrayPhp($payload)) {
        $store[$table] = $payload;
    } elseif (!empty($payload['id'])) {
        $list = is_array($store[$table] ?? null) ? $store[$table] : [];
        $foundIdx = -1;
        foreach ($list as $idx => $item) {
            if (is_array($item) && ($item['id'] ?? '') === $payload['id']) {
                $foundIdx = $idx;
                break;
            }
        }
        if ($foundIdx >= 0) {
            $list[$foundIdx] = array_merge($list[$foundIdx], $payload, ['updated_at' => gmdate('c')]);
        } else {
            if (empty($payload['created_at'])) {
                $payload['created_at'] = gmdate('c');
            }
            array_unshift($list, $payload);
        }
        $store[$table] = $list;
    } else {
        $store[$table] = $payload;
    }

    $store['updated_at'] = gmdate('c');
    writeJsonStore($store);

    $mysqlSynced = false;
    $mysqlError = null;
    $pdo = getActivePdo();
    $resolved = resolveTableNamePhp($table);

    if ($pdo && $resolved) {
        $writeRes = runMysqlWriteWithAutoSetupPhp($pdo, function () use ($pdo, $resolved, $payload, $store) {
            if ($resolved === 'school_settings') {
                upsertMysqlRowsPhp($pdo, 'school_settings', $store['settings'] ?? $payload);
            } elseif (isListArrayPhp($payload)) {
                replaceMysqlTableRowsPhp($pdo, $resolved, $payload);
            } else {
                upsertMysqlRowsPhp($pdo, $resolved, $payload);
            }
        });
        $mysqlSynced = !empty($writeRes['ok']);
        $mysqlError = $writeRes['error'] ?? null;
    }

    sendJson([
        'success' => true,
        'table' => $table,
        'mysqlSynced' => $mysqlSynced,
        'mysqlError' => $mysqlError,
        'message' => $mysqlSynced
            ? "Tabel {$table} berhasil disimpan ke MySQL Hostinger."
            : "Tabel {$table} berhasil diperbarui di server.",
        'updated_at' => $store['updated_at'],
    ]);
}

// -----------------------------------------------------------------------------
// Route: DELETE /api/data/:table/:id
// -----------------------------------------------------------------------------
if ($method === 'DELETE' && preg_match('#^/data/([^/]+)/([^/]+)$#', $route, $m)) {
    $table = $m[1];
    $id = urldecode($m[2]);
    $store = readJsonStore();

    if (is_array($store[$table] ?? null)) {
        $store[$table] = array_values(array_filter(
            $store[$table],
            fn($item) => !is_array($item) || ($item['id'] ?? '') !== $id
        ));
        $store['updated_at'] = gmdate('c');
        writeJsonStore($store);
    }

    $mysqlSynced = false;
    $mysqlError = null;
    $pdo = getActivePdo();
    $resolved = resolveTableNamePhp($table);

    if ($pdo && $resolved && $id !== '') {
        $writeRes = runMysqlWriteWithAutoSetupPhp($pdo, function () use ($pdo, $resolved, $id) {
            $stmt = $pdo->prepare("DELETE FROM `{$resolved}` WHERE `id` = ?");
            $stmt->execute([$id]);
        });
        $mysqlSynced = !empty($writeRes['ok']);
        $mysqlError = $writeRes['error'] ?? null;
    }

    sendJson([
        'success' => true,
        'table' => $table,
        'id' => $id,
        'mysqlSynced' => $mysqlSynced,
        'mysqlError' => $mysqlError,
        'message' => "Data dengan ID {$id} berhasil dihapus dari tabel {$table}.",
    ]);
}

sendJson(['error' => 'Endpoint API tidak ditemukan.', 'route' => $route], 404);
