export type User = { user_id: string; username: string; display_name: string };
export type Schedule = {
  schedule_id: string; user_id: string; title: string; label: string; date: string;
  start_time: string; duration_min: number; is_completed: boolean;
  repeat_rule: 'once' | 'daily' | 'weekly' | 'monthly'; reminder_offset: string;
};
const API_URL = import.meta.env.VITE_API_URL as string | undefined;
const TOKEN_KEY = 'jadwal.session';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const saveToken = (token: string) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);
async function request<T>(body: Record<string, unknown>): Promise<T> {
  if (!API_URL) throw new Error('Alamat API belum diatur. Isi VITE_API_URL di file frontend/.env.local.');
  const response = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error('Tidak dapat menghubungi server Jadwal.');
  const payload = await response.json();
  if (!payload.ok) throw new Error(payload.error?.message || 'Permintaan gagal.');
  return payload.data as T;
}
export const api = {
  login: (username: string, password: string) => request<{ token: string; user: User }>({ action: 'auth.login', username, password }),
  me: (token: string) => request<{ user: User }>({ action: 'auth.me', token }),
  list: (token: string) => request<{ schedules: Schedule[] }>({ action: 'schedules.list', token }),
  create: (token: string, schedule: Omit<Schedule, 'schedule_id' | 'user_id' | 'is_completed'>) => request<{ schedule: Schedule }>({ action: 'schedules.create', token, schedule }),
  update: (token: string, schedule_id: string, schedule: Partial<Schedule>) => request<{ schedule: Schedule }>({ action: 'schedules.update', token, schedule_id, schedule }),
  complete: (token: string, schedule_id: string, is_completed: boolean) => request<{ schedule: Schedule }>({ action: 'schedules.complete', token, schedule_id, is_completed }),
  remove: (token: string, schedule_id: string) => request<{ deleted: boolean }>({ action: 'schedules.delete', token, schedule_id }),
  changePassword: (token: string, current_password: string, new_password: string) => request<{ password_changed: boolean }>({ action: 'auth.changePassword', token, current_password, new_password }),
  logout: (token: string) => request<{ logged_out: boolean }>({ action: 'auth.logout', token })
};