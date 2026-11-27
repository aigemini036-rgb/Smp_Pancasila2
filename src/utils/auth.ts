import { AdminUser } from '../types';

// Legacy localStorage keys — wiped proactively so plaintext credentials/tokens are never persisted in browser storage
const LEGACY_USER_KEY = 'smp_pancasila_admin_user';
const LEGACY_USERS_LIST_KEY = 'smp_pancasila_admin_users_list';

function clearLegacyBrowserAuthStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_USER_KEY);
    localStorage.removeItem(LEGACY_USERS_LIST_KEY);
  } catch {
    // ignore storage errors
  }
}

clearLegacyBrowserAuthStorage();

// In-memory session state only (never written to localStorage or sessionStorage)
let authToken: string | null = null;
let currentAuthUser: AdminUser | null = null;
let cachedAdminUsers: AdminUser[] = [];

export function getAuthToken(): string | null {
  return authToken;
}

export function isAuthenticated(): boolean {
  return Boolean(authToken && currentAuthUser);
}

export function getAuthHeaders(): Record<string, string> {
  return authToken ? { Authorization: `Bearer ${authToken}` } : {};
}

export function getAuthenticatedUser(): AdminUser | null {
  return currentAuthUser;
}

export function getAdminUsers(): AdminUser[] {
  return cachedAdminUsers;
}

export function logoutAdmin(): void {
  authToken = null;
  currentAuthUser = null;
  cachedAdminUsers = [];
  clearLegacyBrowserAuthStorage();
}

export interface AuthStatusResult {
  hasAdmin: boolean;
  envAdminConfigured: boolean;
}

interface ParsedAuthResponse<T = Record<string, any>> {
  ok: boolean;
  status: number;
  isJson: boolean;
  data: T | null;
  diagnosticError?: string;
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);

async function fetchAuthJson<T = Record<string, any>>(
  url: string,
  options?: RequestInit,
  retries = 1
): Promise<ParsedAuthResponse<T>> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        credentials: 'include',
        ...options,
      });

      const text = await res.text();
      let parsed: T | null = null;
      let isJson = false;
      if (text) {
        try {
          parsed = JSON.parse(text) as T;
          isJson = parsed !== null && typeof parsed === 'object';
        } catch {
          isJson = false;
        }
      }

      if (!isJson && TRANSIENT_STATUSES.has(res.status) && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 650));
        continue;
      }

      if (!isJson) {
        if (res.status === 403) {
          return {
            ok: false,
            status: res.status,
            isJson: false,
            data: null,
            diagnosticError:
              'Sesi pratinjau/server ditolak (HTTP 403). Silakan muat ulang (refresh) halaman browser lalu coba login kembali.',
          };
        }
        return {
          ok: false,
          status: res.status,
          isJson: false,
          data: null,
          diagnosticError: `Server autentikasi merespons non-JSON (HTTP ${res.status}). Silakan muat ulang halaman lalu coba kembali.`,
        };
      }

      return {
        ok: res.ok,
        status: res.status,
        isJson: true,
        data: parsed,
      };
    } catch {
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 650));
        continue;
      }
      return {
        ok: false,
        status: 0,
        isJson: false,
        data: null,
        diagnosticError: 'Tidak dapat terhubung ke server autentikasi. Pastikan server aktif lalu muat ulang halaman.',
      };
    }
  }

  return {
    ok: false,
    status: 0,
    isJson: false,
    data: null,
    diagnosticError: 'Gagal menghubungi server autentikasi.',
  };
}

export async function checkAuthStatus(): Promise<AuthStatusResult> {
  const result = await fetchAuthJson<{ hasAdmin?: boolean; envAdminConfigured?: boolean }>(
    '/api/auth/status'
  );
  if (result.ok && result.data) {
    return {
      hasAdmin: Boolean(result.data.hasAdmin),
      envAdminConfigured: Boolean(result.data.envAdminConfigured),
    };
  }
  return { hasAdmin: true, envAdminConfigured: false };
}

export async function setupInitialAdmin(
  fullName: string,
  email: string,
  password: string
): Promise<{ success: boolean; error?: string; user?: AdminUser }> {
  const result = await fetchAuthJson<{
    success?: boolean;
    token?: string;
    user?: AdminUser;
    error?: string;
  }>('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: fullName.trim(),
      email: email.trim().toLowerCase(),
      password,
    }),
  });

  if (result.ok && result.data?.success && result.data.token && result.data.user) {
    authToken = result.data.token;
    currentAuthUser = result.data.user;
    cachedAdminUsers = [currentAuthUser];
    clearLegacyBrowserAuthStorage();
    return { success: true, user: currentAuthUser };
  }

  return {
    success: false,
    error:
      result.data?.error ||
      result.diagnosticError ||
      'Gagal mengaktifkan akun Super Administrator pertama.',
  };
}

export async function loginAdmin(
  email: string,
  pass: string
): Promise<{ success: boolean; error?: string; user?: AdminUser }> {
  const result = await fetchAuthJson<{
    success?: boolean;
    token?: string;
    user?: AdminUser;
    error?: string;
  }>('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      password: pass,
    }),
  });

  if (result.ok && result.data?.success && result.data.token && result.data.user) {
    authToken = result.data.token;
    currentAuthUser = result.data.user;
    clearLegacyBrowserAuthStorage();
    // Preload sanitized user list in background if permitted
    if (currentAuthUser.role === 'superadmin' || currentAuthUser.role === 'admin') {
      fetchAdminUsers().catch(() => {});
    }
    return { success: true, user: currentAuthUser };
  }

  return {
    success: false,
    error:
      result.data?.error ||
      result.diagnosticError ||
      'Email atau kata sandi tidak valid. Silakan coba lagi.',
  };
}

export async function fetchAdminUsers(): Promise<{
  success: boolean;
  users: AdminUser[];
  error?: string;
}> {
  if (!authToken) {
    return { success: false, users: [], error: 'Sesi login diperlukan.' };
  }
  const result = await fetchAuthJson<{
    success?: boolean;
    users?: AdminUser[];
    error?: string;
  }>('/api/admin/users', {
    headers: { ...getAuthHeaders() },
  });

  if (result.ok && result.data?.success && Array.isArray(result.data.users)) {
    cachedAdminUsers = result.data.users;
    return { success: true, users: cachedAdminUsers };
  }
  return {
    success: false,
    users: cachedAdminUsers,
    error: result.data?.error || result.diagnosticError || 'Gagal memuat daftar akun administrator.',
  };
}

export async function saveAdminUserRemote(
  user: Partial<AdminUser>
): Promise<{ success: boolean; user?: AdminUser; users?: AdminUser[]; error?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  const result = await fetchAuthJson<{
    success?: boolean;
    user?: AdminUser;
    users?: AdminUser[];
    error?: string;
  }>('/api/admin/users', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(user),
  });

  if (result.ok && result.data?.success) {
    if (Array.isArray(result.data.users)) {
      cachedAdminUsers = result.data.users;
    }
    if (result.data.user && currentAuthUser && result.data.user.id === currentAuthUser.id) {
      currentAuthUser = result.data.user;
    }
    return { success: true, user: result.data.user, users: cachedAdminUsers };
  }
  return {
    success: false,
    error: result.data?.error || result.diagnosticError || 'Gagal menyimpan data akun administrator.',
  };
}

export async function deleteAdminUserRemote(
  id: string
): Promise<{ success: boolean; users?: AdminUser[]; error?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  const result = await fetchAuthJson<{
    success?: boolean;
    users?: AdminUser[];
    error?: string;
  }>(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { ...getAuthHeaders() },
  });

  if (result.ok && result.data?.success) {
    if (Array.isArray(result.data.users)) {
      cachedAdminUsers = result.data.users;
    }
    return { success: true, users: cachedAdminUsers };
  }
  return {
    success: false,
    error: result.data?.error || result.diagnosticError || 'Gagal menghapus akun administrator.',
  };
}

export async function updateMyProfileRemote(
  updated: Partial<AdminUser>
): Promise<{ success: boolean; user?: AdminUser; error?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  const result = await fetchAuthJson<{
    success?: boolean;
    token?: string;
    user?: AdminUser;
    error?: string;
  }>('/api/auth/profile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(updated),
  });

  if (result.ok && result.data?.success && result.data.user) {
    if (result.data.token) authToken = result.data.token;
    currentAuthUser = result.data.user;
    return { success: true, user: currentAuthUser };
  }
  return {
    success: false,
    error: result.data?.error || result.diagnosticError || 'Gagal memperbarui profil akun.',
  };
}

export async function changeMyPasswordRemote(
  oldPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string; message?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  const result = await fetchAuthJson<{
    success?: boolean;
    message?: string;
    error?: string;
  }>('/api/auth/change-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({ oldPassword, newPassword }),
  });

  if (result.ok && result.data?.success) {
    return { success: true, message: result.data.message };
  }
  return {
    success: false,
    error: result.data?.error || result.diagnosticError || 'Gagal memperbarui kata sandi.',
  };
}
