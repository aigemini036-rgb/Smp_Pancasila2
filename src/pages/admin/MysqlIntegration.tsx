import React, { useState, useEffect } from 'react';
import {
  Database,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  RefreshCw,
  UploadCloud,
  DownloadCloud,
  Key,
  Globe,
  FileCode,
  Layers,
  Info,
  Server,
  Zap,
  CheckCheck,
  Download,
  Eye,
  EyeOff,
  Radio,
  Timer,
  Lock,
  Wrench,
  Table2,
  ShieldCheck,
} from 'lucide-react';
import {
  getPeople,
  getNewsList,
  getAnnouncements,
  getAchievements,
  getGalleries,
  getFacilities,
  getAgenda,
} from '../../utils/storage';
import { getAdminUsers, getAuthHeaders } from '../../utils/auth';
import {
  isAutoSyncEnabled,
  setAutoSyncEnabled,
  getAutoSyncInterval,
  setAutoSyncInterval,
  isAutoSyncRunning,
  getLastSyncTime,
  pushAllLocalDataToServer,
  pullAllDataFromServer,
  refreshMysqlHealthStatus,
} from '../../services/cloudSync';

const REQUIRED_TABLE_LABELS: { name: string; label: string }[] = [
  { name: 'school_settings', label: 'Pengaturan & Profil Sekolah' },
  { name: 'people', label: 'Kepala Sekolah, Guru & Staf' },
  { name: 'news', label: 'Berita & Artikel' },
  { name: 'announcements', label: 'Pengumuman & PPDB' },
  { name: 'achievements', label: 'Prestasi & Kejuaraan' },
  { name: 'galleries', label: 'Album Galeri' },
  { name: 'gallery_images', label: 'Foto-Foto Galeri' },
  { name: 'facilities', label: 'Sarana & Fasilitas' },
  { name: 'agendas', label: 'Agenda Kegiatan' },
  { name: 'admin_users', label: 'Akun Administrator CMS' },
  { name: 'media_files', label: 'Pustaka Media' },
];

interface TestConnectionResult {
  success: boolean;
  message: string;
  version?: string;
  latencyMs?: number;
  tables?: string[];
  missingTables?: string[];
}

async function safeFetchJson<T = any>(
  url: string,
  options?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string }> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...getAuthHeaders(),
      ...(options?.headers || {}),
    },
  });
  const text = await res.text();
  try {
    const parsed = text ? (JSON.parse(text) as T) : null;
    return { ok: res.ok, status: res.status, data: parsed };
  } catch {
    if (res.status === 403) {
      return {
        ok: false,
        status: 403,
        data: null,
        errorMessage:
          'Akses ditolak server/proxy (HTTP 403). Silakan muat ulang (refresh) halaman ini, atau pastikan server Node.js (server.ts) aktif dan tidak terblokir firewall/hosting statis.',
      };
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      errorMessage: `Server tidak mengembalikan format JSON (HTTP ${res.status}). Pastikan backend Node.js berjalan dengan benar.`,
    };
  }
}

export default function MysqlIntegration() {
  const [activeTab, setActiveTab] = useState<'config' | 'sql' | 'sync' | 'guide'>('config');

  // Form states
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState('3306');
  const [database, setDatabase] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [ssl, setSsl] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Server config status
  const [isConfigured, setIsConfigured] = useState(false);
  const [hasSavedPassword, setHasSavedPassword] = useState(false);
  const [configSource, setConfigSource] = useState<'env' | 'runtime' | 'hostinger-php' | 'none'>('none');
  const [backendRuntime, setBackendRuntime] = useState<'php-hostinger' | 'node-express' | 'unknown'>('unknown');

  // Actions & feedback
  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [settingUpTables, setSettingUpTables] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [connectFeedback, setConnectFeedback] = useState<{ success: boolean; message: string } | null>(null);
  const [tableSetupFeedback, setTableSetupFeedback] = useState<{ success: boolean; message: string } | null>(null);

  // SQL preview & copy
  const [sqlPreview, setSqlPreview] = useState<string>('');
  const [copiedSql, setCopiedSql] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);

  // Sync states
  const [autoSync, setAutoSync] = useState<boolean>(isAutoSyncEnabled());
  const [autoSyncRunning, setAutoSyncRunning] = useState<boolean>(isAutoSyncRunning());
  const [syncInterval, setSyncInterval] = useState<number>(getAutoSyncInterval());
  const [lastSyncDisplay, setLastSyncDisplay] = useState<string | null>(getLastSyncTime());
  const [syncingUp, setSyncingUp] = useState(false);
  const [syncingDown, setSyncingDown] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ success: boolean; message: string } | null>(null);

  const localStats = {
    people: getPeople().length,
    news: getNewsList().length,
    announcements: getAnnouncements().length,
    achievements: getAchievements().length,
    galleries: getGalleries().length,
    facilities: getFacilities().length,
    agendas: getAgenda().length,
    users: getAdminUsers().length,
  };

  const loadMysqlConfig = async () => {
    try {
      const { ok, data } = await safeFetchJson<any>('/api/mysql/config');
      if (ok && data) {
        setIsConfigured(Boolean(data.isConfigured));
        setConfigSource(data.source || 'none');
        if (data.runtime === 'php-hostinger' || data.runtime === 'node-express') {
          setBackendRuntime(data.runtime);
        }
        if (data.config) {
          if (data.config.host) setHost(data.config.host);
          if (data.config.port) setPort(String(data.config.port));
          if (data.config.user) setUser(data.config.user);
          if (data.config.database) setDatabase(data.config.database);
          setSsl(Boolean(data.config.ssl));
          setHasSavedPassword(Boolean(data.config.hasPassword));
        }
        if (data.isConfigured) {
          const testRes = await safeFetchJson<TestConnectionResult>('/api/mysql/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          if (testRes.data) {
            setTestResult(testRes.data);
          } else if (testRes.errorMessage) {
            setTestResult({
              success: false,
              message: testRes.errorMessage,
            });
          }
        }
      }
    } catch {
      // ignore initial fetch errors
    }
  };

  useEffect(() => {
    loadMysqlConfig();

    fetch('/mysql-schema.sql', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (txt && !txt.trim().startsWith('<!')) setSqlPreview(txt);
      })
      .catch(() => {});

    const handleSyncComplete = (e: any) => {
      setLastSyncDisplay(e?.detail?.displayTime || new Date().toLocaleTimeString('id-ID'));
    };
    const handleAutoSyncStatus = (e: any) => {
      if (e?.detail) {
        setAutoSync(e.detail.enabled);
        setAutoSyncRunning(e.detail.running);
        setSyncInterval(e.detail.interval);
        if (e.detail.lastSync) setLastSyncDisplay(e.detail.lastSync);
      }
    };

    window.addEventListener('smp-data-sync-complete', handleSyncComplete);
    window.addEventListener('smp-auto-sync-status-changed', handleAutoSyncStatus);
    return () => {
      window.removeEventListener('smp-data-sync-complete', handleSyncComplete);
      window.removeEventListener('smp-auto-sync-status-changed', handleAutoSyncStatus);
    };
  }, []);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const payload: Record<string, any> = {
        host: host.trim(),
        port: parseInt(port, 10) || 3306,
        user: user.trim(),
        database: database.trim(),
        ssl,
      };
      if (password.length > 0) {
        payload.password = password;
      }

      const { data, errorMessage } = await safeFetchJson<TestConnectionResult>('/api/mysql/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setTestResult(
        data || {
          success: false,
          message: errorMessage || 'Gagal menguji koneksi MySQL.',
        }
      );
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || 'Gagal menghubungi server aplikasi untuk menguji MySQL.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleConnectMysql = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim() || !user.trim() || !database.trim()) {
      setConnectFeedback({
        success: false,
        message: 'Host, Username, dan Nama Database MySQL wajib diisi.',
      });
      return;
    }

    setConnecting(true);
    setConnectFeedback(null);
    setTestResult(null);

    try {
      const payload: Record<string, any> = {
        host: host.trim(),
        port: parseInt(port, 10) || 3306,
        user: user.trim(),
        database: database.trim(),
        ssl,
      };
      if (password.length > 0) {
        payload.password = password;
      }

      const { ok, data, errorMessage } = await safeFetchJson<any>('/api/mysql/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!data) {
        setConnectFeedback({
          success: false,
          message: errorMessage || 'Gagal menyambungkan ke MySQL Hosting.',
        });
        return;
      }

      if (ok && data.success) {
        setIsConfigured(true);
        setConfigSource(backendRuntime === 'php-hostinger' ? 'hostinger-php' : 'runtime');
        if (password.length > 0) setHasSavedPassword(true);
        setTestResult(data);
        await refreshMysqlHealthStatus();

        // Automatically create tables if any are missing
        if (Array.isArray(data.missingTables) && data.missingTables.length > 0) {
          const setupRes = await safeFetchJson<any>('/api/mysql/setup-tables', { method: 'POST' });
          if (setupRes.data?.success) {
            await handleTestConnection();
            setConnectFeedback({
              success: true,
              message: 'Terhubung ke MySQL Hosting & seluruh 11 tabel otomatis dibuat!',
            });
          } else {
            setConnectFeedback({
              success: true,
              message: data.message,
            });
          }
        } else {
          setConnectFeedback({
            success: true,
            message: 'Koneksi MySQL Hosting berhasil disimpan & aktif!',
          });
        }
      } else {
        setTestResult(data);
        setConnectFeedback({
          success: false,
          message: data.message || 'Gagal menyambungkan ke MySQL Hosting.',
        });
      }
    } catch (err: any) {
      setConnectFeedback({
        success: false,
        message: err?.message || 'Terjadi kesalahan saat menghubungkan ke MySQL.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectRuntime = async () => {
    if (!confirm('Putus koneksi MySQL runtime saat ini? Website tetap aman menggunakan cadangan server.')) {
      return;
    }
    try {
      await safeFetchJson('/api/mysql/config', { method: 'DELETE' });
      setTestResult(null);
      setConnectFeedback(null);
      await loadMysqlConfig();
      await refreshMysqlHealthStatus();
    } catch {
      // ignore
    }
  };

  const handleSetupTables = async () => {
    setSettingUpTables(true);
    setTableSetupFeedback(null);
    try {
      const { data, errorMessage } = await safeFetchJson<any>('/api/mysql/setup-tables', { method: 'POST' });
      setTableSetupFeedback(
        data || {
          success: false,
          message: errorMessage || 'Gagal membuat tabel di MySQL.',
        }
      );
      if (data?.success) {
        await handleTestConnection();
      }
    } catch (err: any) {
      setTableSetupFeedback({
        success: false,
        message: err?.message || 'Gagal membuat tabel di MySQL.',
      });
    } finally {
      setSettingUpTables(false);
    }
  };

  const handlePushToMysql = async () => {
    setSyncingUp(true);
    setSyncFeedback(null);
    try {
      const res = await pushAllLocalDataToServer();
      setLastSyncDisplay(new Date().toLocaleTimeString('id-ID'));
      setSyncFeedback({
        success: Boolean(res.success && !res.mysqlError),
        message: res.message,
      });
    } catch (err: any) {
      setSyncFeedback({
        success: false,
        message: err?.message || 'Gagal mengirim data ke MySQL Hosting.',
      });
    } finally {
      setSyncingUp(false);
    }
  };

  const handlePullFromMysql = async () => {
    setSyncingDown(true);
    setSyncFeedback(null);
    try {
      const res = await pullAllDataFromServer();
      setLastSyncDisplay(new Date().toLocaleTimeString('id-ID'));
      setSyncFeedback({
        success: res.success,
        message: res.message,
      });
    } catch (err: any) {
      setSyncFeedback({
        success: false,
        message: err?.message || 'Gagal menarik data dari MySQL Hosting.',
      });
    } finally {
      setSyncingDown(false);
    }
  };

  const handleToggleAutoSync = (enabled: boolean) => {
    setAutoSyncEnabled(enabled);
    setAutoSync(enabled);
    setAutoSyncRunning(enabled);
    setSyncFeedback({
      success: true,
      message: enabled
        ? 'Sinkronisasi otomatis ke MySQL diaktifkan! Setiap perubahan langsung tersimpan.'
        : 'Sinkronisasi otomatis dijeda sementara.',
    });
  };

  const handleChangeSyncInterval = (sec: number) => {
    setAutoSyncInterval(sec);
    setSyncInterval(sec);
    setSyncFeedback({
      success: true,
      message: `Interval sinkronisasi latar belakang diatur ke setiap ${sec} detik.`,
    });
  };

  const handleCopySql = () => {
    if (!sqlPreview) return;
    navigator.clipboard.writeText(sqlPreview);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2500);
  };

  const envSnippet = `MYSQL_HOST="${host || 'localhost'}"
MYSQL_PORT="${port || '3306'}"
MYSQL_DATABASE="${database || 'u123456_smppancasila'}"
MYSQL_USER="${user || 'u123456_admin'}"
MYSQL_PASSWORD="PASSWORD_MYSQL_HOSTING_ANDA"
MYSQL_SSL="${ssl ? 'true' : 'false'}"`;

  const handleCopyEnv = () => {
    navigator.clipboard.writeText(envSnippet);
    setCopiedEnv(true);
    setTimeout(() => setCopiedEnv(false), 2500);
  };

  const existingTablesSet = new Set(testResult?.tables || []);

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-1">
              <Zap className="w-3 h-3" />
              Direct MySQL Hosting
            </span>
            <span className="text-xs text-slate-400 font-mono">MySQL 5.7+ / 8.0 / MariaDB</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white flex items-center gap-2.5">
            <Database className="w-7 h-7 text-emerald-500" />
            <span>Integrasi Database MySQL Hosting</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Hubungkan website SMP Pancasila Ponokawan langsung ke database MySQL milik hosting Anda (cPanel / VPS / phpMyAdmin) tanpa layanan pihak ketiga.
          </p>
        </div>

        {/* Live Status Pill */}
        <div className="flex items-center gap-2 shrink-0">
          {testResult?.success ? (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold shadow-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>MySQL Terhubung</span>
              {testResult.latencyMs !== undefined && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20">
                  {testResult.latencyMs}ms
                </span>
              )}
            </div>
          ) : isConfigured ? (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-blue-500/10 border border-blue-500/30 text-blue-700 dark:text-blue-400 text-xs font-bold shadow-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
              <span>
                MySQL Terkonfigurasi ({configSource === 'env' ? '.env' : configSource === 'hostinger-php' ? 'Hostinger PHP' : 'Sesi'})
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs font-bold shadow-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              <span>Belum Terhubung ke MySQL</span>
            </div>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 overflow-x-auto hide-scrollbar">
        <button
          onClick={() => setActiveTab('config')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
            activeTab === 'config'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Key className="w-4 h-4" />
          <span>1. Koneksi MySQL Hosting</span>
        </button>

        <button
          onClick={() => setActiveTab('sql')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
            activeTab === 'sql'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Table2 className="w-4 h-4" />
          <span>2. Tabel & Skema SQL (phpMyAdmin)</span>
        </button>

        <button
          onClick={() => setActiveTab('sync')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
            activeTab === 'sync'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>3. Sinkronisasi Data</span>
        </button>

        <button
          onClick={() => setActiveTab('guide')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
            activeTab === 'guide'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Info className="w-4 h-4" />
          <span>4. Panduan Hostinger (hPanel)</span>
        </button>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: KREDENSIAL & KONEKSI MYSQL */}
      {/* ==================================================================== */}
      {activeTab === 'config' && (
        <div className="space-y-6">
          {/* Connection Test Result Banner */}
          {testResult && (
            <div
              className={`p-4 rounded-2xl border flex items-start justify-between gap-4 text-xs ${
                testResult.success
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start gap-3">
                {testResult.success ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <p className="font-bold text-sm">
                    {testResult.success
                      ? `Koneksi Berhasil (${testResult.version || 'MySQL'})`
                      : 'Koneksi MySQL Gagal'}
                  </p>
                  <p>{testResult.message}</p>
                </div>
              </div>

              {testResult.success && testResult.missingTables && testResult.missingTables.length > 0 && (
                <button
                  type="button"
                  onClick={handleSetupTables}
                  disabled={settingUpTables}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shrink-0 flex items-center gap-1.5"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>{settingUpTables ? 'Membuat...' : 'Buat Tabel Otomatis'}</span>
                </button>
              )}
            </div>
          )}

          {/* Main Credentials Form */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-700 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Server className="w-5 h-5 text-emerald-500" />
                  <span>Kredensial Database MySQL Hostinger / Hosting</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Mendukung langsung <strong>Hostinger Web Hosting (PHP + MySQL localhost)</strong> maupun <strong>Node.js / VPS (Remote MySQL)</strong>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {backendRuntime !== 'unknown' && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold border border-emerald-500/20">
                    <Zap className="w-3.5 h-3.5" />
                    <span>{backendRuntime === 'php-hostinger' ? 'Mode: Hostinger PHP API' : 'Mode: Node.js Backend'}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-[11px] font-semibold border border-slate-200 dark:border-slate-700">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Sandi tersimpan aman di server</span>
                </span>
              </div>
            </div>

            <form onSubmit={handleConnectMysql} className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Host MySQL (MYSQL_HOST) *</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="localhost atau IP / domain server hosting"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Pakai <code className="font-mono text-emerald-600 dark:text-emerald-400">localhost</code> hanya jika aplikasi Node.js berjalan di hosting yang sama. Untuk koneksi remote (mis. Hostinger hPanel / cPanel), isi Host/IP Remote MySQL (contoh: <code className="font-mono">srv1234.hstgr.io</code>) dan izinkan <code className="font-mono">%</code> di Remote MySQL.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Port (MYSQL_PORT)
                  </label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder="3306"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">Standar MySQL: 3306</p>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Nama Database (MYSQL_DATABASE) *
                  </label>
                  <input
                    type="text"
                    required
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder="contoh: u123456_smppancasila"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Username Database (MYSQL_USER) *
                  </label>
                  <input
                    type="text"
                    required
                    value={user}
                    onChange={(e) => setUser(e.target.value)}
                    placeholder="contoh: u123456_admin"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Password Database (MYSQL_PASSWORD)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center gap-1"
                  >
                    {showPassword ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{showPassword ? 'Sembunyikan' : 'Tampilkan'}</span>
                  </button>
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    hasSavedPassword
                      ? '•••••••• (kosongkan jika tetap memakai password tersimpan)'
                      : 'Masukkan password user MySQL hosting Anda'
                  }
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700">
                <div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Gunakan Koneksi SSL / TLS (MYSQL_SSL)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Matikan centang ini untuk hosting cPanel / Hostinger standar kecuali hosting mewajibkan SSL.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={ssl}
                  onChange={(e) => setSsl(e.target.checked)}
                  className="w-5 h-5 accent-emerald-600 rounded cursor-pointer"
                />
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-700/80">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={connecting}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all flex items-center gap-2 active:scale-95"
                  >
                    {connecting ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>{connecting ? 'Menghubungkan...' : 'Hubungkan ke MySQL Hosting'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={testing || !host || !user || !database}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold text-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                    <span>{testing ? 'Menguji...' : 'Uji Koneksi'}</span>
                  </button>

                  {/* Inline feedback right next to the buttons */}
                  {connectFeedback && (
                    <div
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold ${
                        connectFeedback.success
                          ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-400 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                          : 'bg-rose-50 dark:bg-rose-950/70 border-rose-400 dark:border-rose-700 text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {connectFeedback.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      )}
                      <span>{connectFeedback.message}</span>
                    </div>
                  )}
                </div>

                {(configSource === 'runtime' || configSource === 'hostinger-php') && (
                  <button
                    type="button"
                    onClick={handleDisconnectRuntime}
                    className="px-3.5 py-2 text-rose-600 hover:text-rose-700 dark:text-rose-400 text-xs font-semibold hover:underline"
                  >
                    Putus Koneksi Tersimpan
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* .env Hosting Permanent Configuration Card */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileCode className="w-5 h-5 text-emerald-500" />
                  <span>Konfigurasi Permanen Hosting (.env Server)</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Agar koneksi MySQL tetap aktif otomatis setelah server hosting restart/deploy, pasang variabel ini di file <code className="font-mono font-bold text-emerald-600 dark:text-emerald-400">.env</code> atau Environment Variables Node.js di cPanel/VPS Anda.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyEnv}
                className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 shrink-0 hover:bg-emerald-100 transition-colors"
              >
                {copiedEnv ? <CheckCheck className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedEnv ? 'Tersalin!' : 'Salin Template .env'}</span>
              </button>
            </div>

            <div className="bg-slate-900 rounded-2xl p-4 text-slate-300 font-mono text-xs overflow-x-auto border border-slate-800">
              <pre className="leading-relaxed">{envSnippet}</pre>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: SETUP TABEL & SQL PHPMYADMIN */}
      {/* ==================================================================== */}
      {activeTab === 'sql' && (
        <div className="space-y-6">
          {/* Auto Create Tables + Table Checklist */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-700 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Wrench className="w-5 h-5 text-emerald-500" />
                  <span>Setup 11 Tabel Database MySQL Sekolah</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Anda dapat membuat semua tabel otomatis dengan satu klik di bawah, atau mengimpor file <code className="font-mono text-emerald-600 dark:text-emerald-400">mysql-schema.sql</code> lewat phpMyAdmin di hosting.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSetupTables}
                  disabled={settingUpTables}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md transition-all flex items-center gap-2"
                >
                  {settingUpTables ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Database className="w-4 h-4" />
                  )}
                  <span>{settingUpTables ? 'Membuat Tabel...' : 'Buat Semua 11 Tabel Otomatis'}</span>
                </button>

                <a
                  href="/api/mysql/download-sql"
                  download="mysql-schema.sql"
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold text-xs transition-all flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Unduh mysql-schema.sql</span>
                </a>
              </div>
            </div>

            {tableSetupFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center gap-2.5 ${
                  tableSetupFeedback.success
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                }`}
              >
                {tableSetupFeedback.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{tableSetupFeedback.message}</span>
              </div>
            )}

            {/* 11 Tables Status Grid */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {REQUIRED_TABLE_LABELS.map((tbl) => {
                const exists = existingTablesSet.has(tbl.name);
                return (
                  <div
                    key={tbl.name}
                    className={`p-3 rounded-2xl border flex items-center justify-between gap-2 text-xs ${
                      exists
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/70'
                        : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-mono font-bold text-slate-900 dark:text-white truncate">
                        {tbl.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {tbl.label}
                      </p>
                    </div>
                    {testResult?.success ? (
                      exists ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                          Siap
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-bold shrink-0">
                          Belum Ada
                        </span>
                      )
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-500 text-[10px] font-semibold shrink-0">
                        Menunggu
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* SQL Script Preview */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileCode className="w-5 h-5 text-emerald-500" />
                  <span>Skrip SQL untuk phpMyAdmin (mysql-schema.sql)</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Salin atau unduh file ini jika ingin mengimpor struktur tabel secara manual lewat tab SQL / Import di phpMyAdmin hosting Anda.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopySql}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm flex items-center gap-1.5 shrink-0"
              >
                {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedSql ? 'Tersalin!' : 'Salin Skrip SQL'}</span>
              </button>
            </div>

            <div className="bg-slate-900 rounded-2xl p-4 text-slate-300 font-mono text-[11px] max-h-96 overflow-auto border border-slate-800">
              <pre className="leading-relaxed whitespace-pre-wrap">
                {sqlPreview || '-- Memuat skrip mysql-schema.sql...'}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: SINKRONISASI DATA & AUTO-SYNC */}
      {/* ==================================================================== */}
      {activeTab === 'sync' && (
        <div className="space-y-6">
          {/* Auto-Sync Controls */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-700 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    autoSync
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-400'
                  }`}
                >
                  <Radio className={`w-5 h-5 ${autoSyncRunning ? 'animate-pulse' : ''}`} />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Sinkronisasi Otomatis ke MySQL Hosting
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Saat aktif, setiap perubahan data di panel admin langsung dikirim ke MySQL dan perangkat lain ikut terbarui otomatis.
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => handleToggleAutoSync(e.target.checked)}
                  className="w-5 h-5 accent-emerald-600 rounded cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {autoSync ? 'Auto-Sync Aktif' : 'Auto-Sync Nonaktif'}
                </span>
              </label>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-700">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Timer className="w-4 h-4 text-emerald-500" />
                  <div>
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Interval Cek Pembaruan
                    </p>
                    <p className="text-[11px] text-slate-400">Frekuensi tarik data latar belakang</p>
                  </div>
                </div>
                <select
                  value={syncInterval}
                  onChange={(e) => handleChangeSyncInterval(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200"
                >
                  <option value={5}>Setiap 5 detik</option>
                  <option value={15}>Setiap 15 detik</option>
                  <option value={30}>Setiap 30 detik</option>
                  <option value={60}>Setiap 60 detik</option>
                </select>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Sinkronisasi Terakhir
                  </p>
                  <p className="text-[11px] text-slate-400">Waktu pembaruan perangkat ini</p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono text-xs font-bold">
                  {lastSyncDisplay ? `${lastSyncDisplay} WIB` : 'Belum ada'}
                </span>
              </div>
            </div>

            {syncFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center gap-2.5 ${
                  syncFeedback.success
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                }`}
              >
                {syncFeedback.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{syncFeedback.message}</span>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4 pt-2">
              <button
                type="button"
                onClick={handlePushToMysql}
                disabled={syncingUp || syncingDown}
                className="p-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-left transition-all shadow-md flex items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-black flex items-center gap-2">
                    <UploadCloud className="w-4 h-4" />
                    <span>{syncingUp ? 'Mengirim Data...' : 'Upload Semua Data ke MySQL'}</span>
                  </p>
                  <p className="text-[11px] text-emerald-100 mt-1">
                    Simpan seluruh profil, guru, berita, prestasi, galeri, fasilitas & akun ke database MySQL Hosting.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handlePullFromMysql}
                disabled={syncingUp || syncingDown}
                className="p-4 rounded-2xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 disabled:opacity-50 text-white text-left transition-all shadow-md flex items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-black flex items-center gap-2">
                    <DownloadCloud className="w-4 h-4 text-emerald-400" />
                    <span>{syncingDown ? 'Menarik Data...' : 'Tarik Data Terbaru dari MySQL'}</span>
                  </p>
                  <p className="text-[11px] text-slate-300 mt-1">
                    Ambil data terbaru langsung dari tabel MySQL Hosting ke browser perangkat ini.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Local Collection Summary */}
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Ringkasan Koleksi Data Siap Sinkron
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              {[
                { label: 'Personel (Guru/Staf)', count: localStats.people },
                { label: 'Berita & Artikel', count: localStats.news },
                { label: 'Pengumuman', count: localStats.announcements },
                { label: 'Prestasi', count: localStats.achievements },
                { label: 'Album Galeri', count: localStats.galleries },
                { label: 'Fasilitas Sekolah', count: localStats.facilities },
                { label: 'Agenda Kegiatan', count: localStats.agendas },
                { label: 'Akun Admin', count: localStats.users },
              ].map((item) => (
                <div
                  key={item.label}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700"
                >
                  <p className="text-lg font-black text-emerald-600 dark:text-emerald-400">{item.count}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">{item.label}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: PANDUAN HOSTINGER HPANEL & PHPMYADMIN */}
      {/* ==================================================================== */}
      {activeTab === 'guide' && (
        <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-700 shadow-sm space-y-6">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Info className="w-5 h-5 text-emerald-500" />
              <span>Panduan Deploy & Database MySQL Hostinger (hPanel)</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Website ini sudah dilengkapi API PHP bawaan (<code className="font-mono text-emerald-600 dark:text-emerald-400">api/index.php</code>) agar langsung berjalan di Shared Web Hosting Hostinger maupun Node.js VPS.
            </p>
          </div>

          <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
              <p className="font-bold text-sm text-emerald-900 dark:text-emerald-200">
                Cara 1 (Paling Mudah): Upload Langsung ke Web Hosting Hostinger (public_html + PHP + localhost MySQL)
              </p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Jalankan <code className="font-mono font-bold">npm run build</code> sehingga terbentuk folder <code className="font-mono font-bold">dist/</code> (berisi website React, <code className="font-mono font-bold">.htaccess</code>, dan folder <code className="font-mono font-bold">api/</code>).</li>
                <li>Masuk ke <strong>hPanel Hostinger → File Manager → public_html</strong> lalu upload seluruh isi folder <code className="font-mono font-bold">dist/</code> ke dalam <code className="font-mono font-bold">public_html</code>.</li>
                <li>Buat database &amp; user di <strong>hPanel → Databases → Management</strong> (contoh: <code className="font-mono">u637089879_db_pancasila</code>).</li>
                <li>Buka website domain Anda → masuk ke <strong>Panel Admin → Database MySQL</strong>, isi Host: <code className="font-mono font-bold">localhost</code>, Port: <code className="font-mono">3306</code>, Nama Database, Username, Password, lalu <strong>matikan centang SSL</strong> dan klik <strong>Hubungkan ke MySQL Hosting</strong>.</li>
                <li>Sistem otomatis membuat semua 11 tabel dan menyimpan kredensial dengan aman di <code className="font-mono">api/storage/mysql-config.php</code>.</li>
              </ol>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <p className="font-bold text-sm text-slate-900 dark:text-white">
                Cara 2: Koneksi Jarak Jauh ke MySQL Hostinger (Dari Preview / VPS / Node.js Terpisah)
              </p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Di hPanel Hostinger, buka menu <strong>Databases → Remote MySQL</strong>.</li>
                <li>Pilih database Anda, masukkan <code className="font-mono text-emerald-600 font-bold">%</code> (Any Host) atau IP server Node.js Anda, lalu klik <strong>Create</strong>.</li>
                <li>Salin <strong>Remote MySQL Hostname / IP</strong> yang tertera di hPanel (misal <code className="font-mono">srvXXXX.hstgr.io</code> atau <code className="font-mono">193.xx.xx.xx</code>) — <strong>jangan</strong> isi <code className="font-mono">localhost</code> jika aplikasi berjalan di luar Hostinger.</li>
                <li>Masukkan hostname tersebut di Tab 1, matikan centang SSL, lalu klik <strong>Hubungkan ke MySQL Hosting</strong>.</li>
              </ol>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <p className="font-bold text-sm text-slate-900 dark:text-white">
                Langkah Terakhir: Impor &amp; Sinkronkan Data Awal
              </p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Setelah terhubung, buka Tab <strong>3. Sinkronisasi Data</strong> dan klik <strong>Upload Semua Data ke MySQL</strong> agar seluruh data profil, guru, berita, prestasi, galeri, fasilitas, dan akun admin langsung masuk ke MySQL Hostinger.</li>
                <li>Jika ingin cek atau backup tabel secara manual, buka <strong>hPanel → phpMyAdmin</strong>.</li>
              </ol>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
