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

export async function checkAuthStatus(): Promise<AuthStatusResult> {
  try {
    const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
    if (res.ok) {
      const data = await res.json();
      return {
        hasAdmin: Boolean(data.hasAdmin),
        envAdminConfigured: Boolean(data.envAdminConfigured),
      };
    }
  } catch {
    // fallback: assume configured so login form is shown rather than setup
  }
  return { hasAdmin: true, envAdminConfigured: false };
}

export async function setupInitialAdmin(
  fullName: string,
  email: string,
  password: string
): Promise<{ success: boolean; error?: string; user?: AdminUser }> {
  try {
    const res = await fetch('/api/auth/setup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        password,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && data.token && data.user) {
      authToken = data.token;
      currentAuthUser = data.user as AdminUser;
      cachedAdminUsers = [currentAuthUser];
      clearLegacyBrowserAuthStorage();
      return { success: true, user: currentAuthUser };
    }
    return {
      success: false,
      error: data.error || 'Gagal mengaktifkan akun Super Administrator pertama.',
    };
  } catch {
    return {
      success: false,
      error: 'Tidak dapat terhubung ke server autentikasi. Pastikan server aktif.',
    };
  }
}

export async function loginAdmin(
  email: string,
  pass: string
): Promise<{ success: boolean; error?: string; user?: AdminUser }> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password: pass,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && data.token && data.user) {
      authToken = data.token;
      currentAuthUser = data.user as AdminUser;
      clearLegacyBrowserAuthStorage();
      // Preload sanitized user list in background if permitted
      if (currentAuthUser.role === 'superadmin' || currentAuthUser.role === 'admin') {
        fetchAdminUsers().catch(() => {});
      }
      return { success: true, user: currentAuthUser };
    }
    return {
      success: false,
      error: data.error || 'Email atau kata sandi tidak valid. Silakan coba lagi.',
    };
  } catch {
    return {
      success: false,
      error: 'Tidak dapat terhubung ke server autentikasi. Pastikan server aktif.',
    };
  }
}

export async function fetchAdminUsers(): Promise<{
  success: boolean;
  users: AdminUser[];
  error?: string;
}> {
  if (!authToken) {
    return { success: false, users: [], error: 'Sesi login diperlukan.' };
  }
  try {
    const res = await fetch('/api/admin/users', {
      credentials: 'same-origin',
      headers: { ...getAuthHeaders() },
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.users)) {
      cachedAdminUsers = data.users as AdminUser[];
      return { success: true, users: cachedAdminUsers };
    }
    return {
      success: false,
      users: cachedAdminUsers,
      error: data.error || 'Gagal memuat daftar akun administrator.',
    };
  } catch {
    return {
      success: false,
      users: cachedAdminUsers,
      error: 'Gagal terhubung ke server.',
    };
  }
}

export async function saveAdminUserRemote(
  user: Partial<AdminUser>
): Promise<{ success: boolean; user?: AdminUser; users?: AdminUser[]; error?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  try {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(user),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      if (Array.isArray(data.users)) {
        cachedAdminUsers = data.users as AdminUser[];
      }
      if (data.user && currentAuthUser && data.user.id === currentAuthUser.id) {
        currentAuthUser = data.user as AdminUser;
      }
      return { success: true, user: data.user, users: cachedAdminUsers };
    }
    return {
      success: false,
      error: data.error || 'Gagal menyimpan data akun administrator.',
    };
  } catch {
    return { success: false, error: 'Gagal terhubung ke server.' };
  }
}

export async function deleteAdminUserRemote(
  id: string
): Promise<{ success: boolean; users?: AdminUser[]; error?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  try {
    const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { ...getAuthHeaders() },
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      if (Array.isArray(data.users)) {
        cachedAdminUsers = data.users as AdminUser[];
      }
      return { success: true, users: cachedAdminUsers };
    }
    return {
      success: false,
      error: data.error || 'Gagal menghapus akun administrator.',
    };
  } catch {
    return { success: false, error: 'Gagal terhubung ke server.' };
  }
}

export async function updateMyProfileRemote(
  updated: Partial<AdminUser>
): Promise<{ success: boolean; user?: AdminUser; error?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  try {
    const res = await fetch('/api/auth/profile', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(updated),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && data.user) {
      if (data.token) authToken = data.token;
      currentAuthUser = data.user as AdminUser;
      return { success: true, user: currentAuthUser };
    }
    return {
      success: false,
      error: data.error || 'Gagal memperbarui profil akun.',
    };
  } catch {
    return { success: false, error: 'Gagal terhubung ke server.' };
  }
}

export async function changeMyPasswordRemote(
  oldPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string; message?: string }> {
  if (!authToken) {
    return { success: false, error: 'Sesi login diperlukan.' };
  }
  try {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ oldPassword, newPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      return { success: true, message: data.message };
    }
    return {
      success: false,
      error: data.error || 'Gagal memperbarui kata sandi.',
    };
  } catch {
    return { success: false, error: 'Gagal terhubung ke server.' };
  }
}
