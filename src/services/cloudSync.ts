import {
  getSchoolSettings,
  getPeople,
  getNewsList,
  getAnnouncements,
  getAchievements,
  getGalleries,
  getGalleryImages,
  getFacilities,
  getAgenda,
  getMediaFiles,
  saveSchoolSettings,
  savePeople,
  saveNewsList,
  saveAnnouncements,
  saveAchievements,
  saveGalleries,
  saveGalleryImages,
  saveFacilities,
  saveAgenda,
  saveMediaFiles,
} from '../utils/storage';
import { getAdminUsers, saveAdminUsers } from '../utils/auth';

export interface CloudSyncStatus {
  serverConnected: boolean;
  mysqlConfigured: boolean;
  mysqlConnected: boolean;
  lastSyncedAt: string | null;
  syncSource: 'mysql' | 'server' | 'local';
}

// -----------------------------------------------------------------------------
// Auto-Sync Engine Variables & Broadcast Channel
// -----------------------------------------------------------------------------
let autoSyncTimer: any = null;
let autoPushDebounceTimer: any = null;
let isSyncing = false;
let lastSyncedAtTimestamp: string | null = null;
let lastMysqlConnected = false;
let lastMysqlConfigured = false;
let broadcastChannel: BroadcastChannel | null = null;

const AUTO_SYNC_ENABLED_KEY = 'smp_auto_sync_enabled_v2';
const AUTO_SYNC_INTERVAL_KEY = 'smp_auto_sync_interval_sec';
const DEFAULT_INTERVAL_SEC = 15;

// Initialize cross-tab BroadcastChannel if supported
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  try {
    broadcastChannel = new BroadcastChannel('smp_school_sync_broadcast');
    broadcastChannel.onmessage = (event) => {
      if (event?.data?.type === 'DATA_MUTATED' && isAutoSyncEnabled()) {
        initCloudSync(true).catch(() => {});
      }
    };
  } catch {
    // BroadcastChannel unsupported or restricted
  }
}

export function isMysqlConnectedState(): boolean {
  return lastMysqlConnected;
}

export function isMysqlConfiguredState(): boolean {
  return lastMysqlConfigured;
}

export async function refreshMysqlHealthStatus(): Promise<{
  mysqlConfigured: boolean;
  mysqlConnected: boolean;
  mysqlSource: string;
}> {
  try {
    const res = await fetch('/api/health', { credentials: 'same-origin' });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const data = await res.json();
      lastMysqlConfigured = Boolean(data.mysqlConfigured);
      lastMysqlConnected = Boolean(data.mysqlConnected);
      return {
        mysqlConfigured: lastMysqlConfigured,
        mysqlConnected: lastMysqlConnected,
        mysqlSource: data.mysqlSource || 'none',
      };
    }
  } catch {
    // offline / server unavailable
  }
  return {
    mysqlConfigured: lastMysqlConfigured,
    mysqlConnected: lastMysqlConnected,
    mysqlSource: 'none',
  };
}

export function isAutoSyncEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const val = localStorage.getItem(AUTO_SYNC_ENABLED_KEY);
  return val === 'true';
}

export function setAutoSyncEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(AUTO_SYNC_ENABLED_KEY, enabled ? 'true' : 'false');
  if (enabled) {
    startAutoSync();
  } else {
    stopAutoSync();
  }
  notifyAutoSyncStatus();
}

export function getAutoSyncInterval(): number {
  if (typeof window === 'undefined') return DEFAULT_INTERVAL_SEC;
  const val = localStorage.getItem(AUTO_SYNC_INTERVAL_KEY);
  const parsed = val ? parseInt(val, 10) : DEFAULT_INTERVAL_SEC;
  return isNaN(parsed) || parsed < 5 ? DEFAULT_INTERVAL_SEC : parsed;
}

export function setAutoSyncInterval(seconds: number): void {
  if (typeof window === 'undefined') return;
  const safeSec = Math.max(5, Math.min(300, seconds));
  localStorage.setItem(AUTO_SYNC_INTERVAL_KEY, safeSec.toString());
  if (isAutoSyncEnabled()) {
    startAutoSync(safeSec);
  }
  notifyAutoSyncStatus();
}

export function isAutoSyncRunning(): boolean {
  return autoSyncTimer !== null;
}

export function getLastSyncTime(): string | null {
  return lastSyncedAtTimestamp;
}

function notifyAutoSyncStatus() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('smp-auto-sync-status-changed', {
      detail: {
        enabled: isAutoSyncEnabled(),
        running: isAutoSyncRunning(),
        interval: getAutoSyncInterval(),
        lastSync: lastSyncedAtTimestamp,
        mysqlConnected: lastMysqlConnected,
        mysqlConfigured: lastMysqlConfigured,
      },
    })
  );
}

export function startAutoSync(intervalSeconds?: number): void {
  if (typeof window === 'undefined') return;

  stopAutoSync();

  const sec = intervalSeconds || getAutoSyncInterval();
  const intervalMs = sec * 1000;

  autoSyncTimer = setInterval(() => {
    if (!document.hidden && isAutoSyncEnabled()) {
      initCloudSync(false).catch(() => {});
    }
  }, intervalMs);

  notifyAutoSyncStatus();
}

export function stopAutoSync(): void {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
  notifyAutoSyncStatus();
}

export function scheduleAutoPush(delayMs = 800): void {
  if (typeof window === 'undefined' || !isAutoSyncEnabled()) return;

  if (autoPushDebounceTimer) {
    clearTimeout(autoPushDebounceTimer);
  }

  autoPushDebounceTimer = setTimeout(async () => {
    try {
      await pushAllLocalDataToServer();
      if (broadcastChannel) {
        broadcastChannel.postMessage({ type: 'DATA_MUTATED', timestamp: Date.now() });
      }
    } catch (e) {
      console.warn('[AutoSync] Background push error:', e);
    }
  }, delayMs);
}

if (typeof window !== 'undefined') {
  const handleWakeOrFocus = () => {
    if (isAutoSyncEnabled()) {
      initCloudSync(false).catch(() => {});
    }
  };

  window.addEventListener('focus', handleWakeOrFocus);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && isAutoSyncEnabled()) {
      handleWakeOrFocus();
    }
  });

  window.addEventListener('online', handleWakeOrFocus);

  window.addEventListener('smp-trigger-auto-push', () => {
    if (isAutoSyncEnabled()) {
      scheduleAutoPush(800);
    }
  });
}

/**
 * Initializes automatic MySQL / server multi-device sync
 */
export async function initCloudSync(silent = false): Promise<{
  success: boolean;
  message: string;
  mysqlConnected?: boolean;
}> {
  if (typeof window === 'undefined') return { success: false, message: 'SSR environment' };

  if (isSyncing) {
    return { success: true, message: 'Sinkronisasi sedang berlangsung...', mysqlConnected: lastMysqlConnected };
  }

  isSyncing = true;

  try {
    // 1. Check live MySQL health on backend server
    const health = await refreshMysqlHealthStatus();

    // 2. Fetch centralized data store (/api/data reads MySQL first when connected, or JSON fallback)
    let serverUpdated = false;
    try {
      const res = await fetch('/api/data', { credentials: 'same-origin' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const store = await res.json();
        const hasStoreContent =
          store &&
          typeof store === 'object' &&
          Boolean(
            (store.settings && store.settings.school_name) ||
              (Array.isArray(store.people) && store.people.length > 0) ||
              (Array.isArray(store.news) && store.news.length > 0) ||
              (Array.isArray(store.announcements) && store.announcements.length > 0) ||
              (Array.isArray(store.achievements) && store.achievements.length > 0) ||
              (Array.isArray(store.galleries) && store.galleries.length > 0) ||
              (Array.isArray(store.facilities) && store.facilities.length > 0) ||
              (Array.isArray(store.agendas) && store.agendas.length > 0)
          );

        if (hasStoreContent) {
          if (store.settings && store.settings.school_name) {
            localStorage.setItem('smp_pancasila_settings', JSON.stringify(store.settings));
            serverUpdated = true;
          }
          if (Array.isArray(store.people) && store.people.length > 0) {
            localStorage.setItem('smp_pancasila_people', JSON.stringify(store.people));
            serverUpdated = true;
          }
          if (Array.isArray(store.news) && store.news.length > 0) {
            localStorage.setItem('smp_pancasila_news', JSON.stringify(store.news));
            serverUpdated = true;
          }
          if (Array.isArray(store.announcements) && store.announcements.length > 0) {
            localStorage.setItem('smp_pancasila_announcements', JSON.stringify(store.announcements));
            serverUpdated = true;
          }
          if (Array.isArray(store.achievements) && store.achievements.length > 0) {
            localStorage.setItem('smp_pancasila_achievements', JSON.stringify(store.achievements));
            serverUpdated = true;
          }
          if (Array.isArray(store.galleries) && store.galleries.length > 0) {
            localStorage.setItem('smp_pancasila_galleries', JSON.stringify(store.galleries));
            serverUpdated = true;
          }
          if (Array.isArray(store.gallery_images) && store.gallery_images.length > 0) {
            localStorage.setItem('smp_pancasila_gallery_images', JSON.stringify(store.gallery_images));
            serverUpdated = true;
          }
          if (Array.isArray(store.facilities) && store.facilities.length > 0) {
            localStorage.setItem('smp_pancasila_facilities', JSON.stringify(store.facilities));
            serverUpdated = true;
          }
          if (Array.isArray(store.agendas) && store.agendas.length > 0) {
            localStorage.setItem('smp_pancasila_agendas', JSON.stringify(store.agendas));
            serverUpdated = true;
          }
          if (Array.isArray(store.users) && store.users.length > 0) {
            localStorage.setItem('smp_pancasila_admin_users_list', JSON.stringify(store.users));
            serverUpdated = true;
          }
          if (Array.isArray(store.media) && store.media.length > 0) {
            localStorage.setItem('smp_pancasila_media', JSON.stringify(store.media));
            serverUpdated = true;
          }

          if (store.mysql_connected && store.mysql_empty) {
            // MySQL is connected but still empty: seed MySQL from current data
            await pushAllLocalDataToServer();
          }
        } else {
          // Server & MySQL store empty: push initial local data
          await pushAllLocalDataToServer();
        }
      }
    } catch {
      // Backend server unavailable / offline mode
    }

    lastSyncedAtTimestamp = new Date().toLocaleTimeString('id-ID');

    window.dispatchEvent(
      new CustomEvent('smp-data-sync-complete', {
        detail: {
          serverUpdated,
          mysqlConnected: health.mysqlConnected,
          mysqlConfigured: health.mysqlConfigured,
          silent,
          timestamp: new Date().toISOString(),
          displayTime: lastSyncedAtTimestamp,
        },
      })
    );

    notifyAutoSyncStatus();

    return {
      success: true,
      mysqlConnected: health.mysqlConnected,
      message: health.mysqlConnected
        ? 'Data terbaru berhasil ditarik dari database MySQL Hosting.'
        : 'Data berhasil disinkronkan dari server pusat.',
    };
  } catch (err: any) {
    return {
      success: false,
      message: err.message || 'Gagal melakukan sinkronisasi data.',
    };
  } finally {
    isSyncing = false;
  }
}

/**
 * Push all local data from this device to the backend server & MySQL Hosting
 */
export async function pushAllLocalDataToServer(): Promise<{
  success: boolean;
  mysqlSynced?: boolean;
  mysqlError?: string;
  message: string;
}> {
  const payload = {
    settings: getSchoolSettings(),
    people: getPeople(),
    news: getNewsList(),
    announcements: getAnnouncements(),
    achievements: getAchievements(),
    galleries: getGalleries(),
    gallery_images: getGalleryImages(),
    facilities: getFacilities(),
    agendas: getAgenda(),
    users: getAdminUsers(),
    media: getMediaFiles(),
    exported_at: new Date().toISOString(),
  };

  let serverOk = false;
  let mysqlSynced = false;
  let mysqlError: string | undefined;
  let serverMsg = '';

  try {
    const res = await fetch('/api/data', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (res.ok && data) {
      serverOk = true;
      mysqlSynced = Boolean(data.mysqlSynced);
      mysqlError = data.mysqlError;
      if (mysqlSynced) {
        lastMysqlConnected = true;
        lastMysqlConfigured = true;
      }
      serverMsg = data.message || 'Data berhasil disimpan ke server pusat.';
    } else if (res.status === 403) {
      serverMsg = 'Akses ditolak (HTTP 403). Silakan muat ulang halaman atau pastikan server Node.js aktif.';
    } else {
      serverMsg = data?.message || `Server merespon status ${res.status}`;
    }
  } catch (err: any) {
    serverMsg = `Kendala koneksi ke server: ${err.message}`;
  }

  lastSyncedAtTimestamp = new Date().toLocaleTimeString('id-ID');

  window.dispatchEvent(
    new CustomEvent('smp-data-sync-complete', {
      detail: {
        pushed: true,
        mysqlConnected: mysqlSynced || lastMysqlConnected,
        timestamp: new Date().toISOString(),
        displayTime: lastSyncedAtTimestamp,
      },
    })
  );

  notifyAutoSyncStatus();

  return {
    success: serverOk,
    mysqlSynced,
    mysqlError,
    message: serverOk
      ? mysqlSynced
        ? 'Perubahan berhasil disinkronkan otomatis ke MySQL Hosting & semua perangkat!'
        : mysqlError
          ? `Tersimpan di server lokal, namun sinkron ke MySQL gagal: ${mysqlError}`
          : 'Perubahan berhasil disinkronkan ke server pusat! Hubungkan MySQL Hosting di menu Database MySQL untuk penyimpanan permanen.'
      : `Gagal mengirim data: ${serverMsg}`,
  };
}

export async function pullAllDataFromServer(): Promise<{
  success: boolean;
  message: string;
  mysqlConnected?: boolean;
}> {
  return await initCloudSync(false);
}

export function exportBackupJson(): void {
  const backupData = {
    school: 'SMP Pancasila Ponokawan Sidoarjo',
    version: '1.0',
    exported_at: new Date().toISOString(),
    settings: getSchoolSettings(),
    people: getPeople(),
    news: getNewsList(),
    announcements: getAnnouncements(),
    achievements: getAchievements(),
    galleries: getGalleries(),
    gallery_images: getGalleryImages(),
    facilities: getFacilities(),
    agendas: getAgenda(),
    media: getMediaFiles(),
    users: getAdminUsers(),
  };

  const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(
    JSON.stringify(backupData, null, 2)
  )}`;
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', jsonString);
  const dateStr = new Date().toISOString().split('T')[0];
  downloadAnchor.setAttribute('download', `backup-smp-pancasila-${dateStr}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

export async function importBackupJson(jsonString: string): Promise<{ success: boolean; message: string }> {
  try {
    const data = JSON.parse(jsonString);

    if (data.settings) saveSchoolSettings(data.settings);
    if (Array.isArray(data.people)) savePeople(data.people);
    if (Array.isArray(data.news)) saveNewsList(data.news);
    if (Array.isArray(data.announcements)) saveAnnouncements(data.announcements);
    if (Array.isArray(data.achievements)) saveAchievements(data.achievements);
    if (Array.isArray(data.galleries)) saveGalleries(data.galleries);
    if (Array.isArray(data.gallery_images)) saveGalleryImages(data.gallery_images);
    if (Array.isArray(data.facilities)) saveFacilities(data.facilities);
    if (Array.isArray(data.agendas)) saveAgenda(data.agendas);
    if (Array.isArray(data.media)) saveMediaFiles(data.media);
    if (Array.isArray(data.users)) saveAdminUsers(data.users);

    const pushRes = await pushAllLocalDataToServer();

    window.dispatchEvent(
      new CustomEvent('smp-data-sync-complete', {
        detail: { imported: true, timestamp: new Date().toISOString() },
      })
    );

    return {
      success: true,
      message: pushRes.mysqlSynced
        ? 'File cadangan berhasil diimpor dan disinkronkan ke MySQL Hosting!'
        : 'File cadangan berhasil diimpor dan disinkronkan ke semua perangkat!',
    };
  } catch (err: any) {
    return {
      success: false,
      message: `File backup tidak valid: ${err.message}`,
    };
  }
}
