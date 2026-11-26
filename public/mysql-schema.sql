-- ============================================================================
-- SKRIP SKEMA DATABASE MYSQL HOSTING UNTUK SMP PANCASILA PONOKAWAN
-- Kompatibel dengan: MySQL 5.7+, MySQL 8.0+, dan MariaDB (cPanel / phpMyAdmin)
-- Cara Pakai: Buka phpMyAdmin -> Pilih Database -> Tab Import / SQL -> Jalankan
-- ============================================================================

SET NAMES utf8mb4;

-- 1. TABEL PENGATURAN SEKOLAH (school_settings)
CREATE TABLE IF NOT EXISTS `school_settings` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. TABEL PERSONEL (Kepala Sekolah, Guru, Staf TU)
CREATE TABLE IF NOT EXISTS `people` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. TABEL BERITA / ARTIKEL (news)
CREATE TABLE IF NOT EXISTS `news` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. TABEL PENGUMUMAN (announcements)
CREATE TABLE IF NOT EXISTS `announcements` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. TABEL PRESTASI (achievements)
CREATE TABLE IF NOT EXISTS `achievements` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. TABEL ALBUM GALERI (galleries)
CREATE TABLE IF NOT EXISTS `galleries` (
    `id` VARCHAR(128) PRIMARY KEY,
    `title` VARCHAR(255) NOT NULL,
    `description` LONGTEXT,
    `cover_image` LONGTEXT,
    `status` VARCHAR(32) NOT NULL DEFAULT 'published',
    `created_at` VARCHAR(64),
    `updated_at` VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. TABEL FOTO GALERI (gallery_images)
CREATE TABLE IF NOT EXISTS `gallery_images` (
    `id` VARCHAR(128) PRIMARY KEY,
    `gallery_id` VARCHAR(128) NOT NULL,
    `image` LONGTEXT NOT NULL,
    `caption` TEXT,
    `date` VARCHAR(64),
    `status` VARCHAR(32) NOT NULL DEFAULT 'published',
    `created_at` VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. TABEL SARANA & FASILITAS (facilities)
CREATE TABLE IF NOT EXISTS `facilities` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. TABEL AGENDA KEGIATAN (agendas)
CREATE TABLE IF NOT EXISTS `agendas` (
    `id` VARCHAR(128) PRIMARY KEY,
    `title` VARCHAR(500) NOT NULL,
    `date` VARCHAR(128),
    `location` VARCHAR(255),
    `status` VARCHAR(64) DEFAULT 'Akan Datang'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. TABEL AKUN PENGGUNA ADMIN (admin_users)
CREATE TABLE IF NOT EXISTS `admin_users` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. TABEL FILE MEDIA (media_files)
CREATE TABLE IF NOT EXISTS `media_files` (
    `id` VARCHAR(128) PRIMARY KEY,
    `file_name` VARCHAR(255) NOT NULL,
    `file_path` LONGTEXT NOT NULL,
    `file_type` VARCHAR(128) NOT NULL,
    `file_size` INT NOT NULL DEFAULT 0,
    `alt_text` TEXT,
    `uploaded_by` VARCHAR(255) DEFAULT 'Admin',
    `created_at` VARCHAR(64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
