export type User = { user_id: string; username: string; display_name: string; role: 'admin' | 'user'; must_change_password?: boolean };
export type ManagedUser = { user_id:string; username:string; display_name:string; status:string; role:string; created_at:string|null };
export type Habit = { id:string; title:string; createdAt:string; completedDates:string[] };
type HabitRecord = { habit_id:string; title:string; created_at:string; completed_dates:string[] };
export type Schedule = {
  schedule_id: string; user_id: string; title: string; label: string; date: string;
  start_time: string; duration_min: number; is_completed: boolean;
  repeat_rule: 'once' | 'daily' | 'weekly' | 'monthly'; reminder_offset: string; priority: 'low' | 'medium' | 'high';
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
  bootstrapAdmin: (activation_code:string,password:string) => request<{admin_activated:boolean;username:string}>({action:'auth.bootstrapAdmin',activation_code,password}),
  adminUsers: (token:string) => request<{users:ManagedUser[]}>({action:'admin.users.list',token}),
  adminCreateUser: (token:string,username:string,password:string,display_name:string) => request<{user:ManagedUser}>({action:'admin.users.create',token,username,password,display_name}),
  adminSetUserStatus: (token:string,user_id:string,status:'active'|'inactive') => request<{updated:boolean}>({action:'admin.users.setStatus',token,user_id,status}),
  adminResetPassword: (token:string,user_id:string,password:string) => request<{updated:boolean}>({action:'admin.users.resetPassword',token,user_id,password}),
  me: (token: string) => request<{ user: User }>({ action: 'auth.me', token }),
  list: (token: string) => request<{ schedules: Schedule[] }>({ action: 'schedules.list', token }),
  habitsList: (token:string) => request<{habits:HabitRecord[]}>({action:'habits.list',token}),
  habitsSave: (token:string,habits:Array<{habit_id?:string;title:string;completed_dates:string[]}>) => request<{habits:HabitRecord[]}>({action:'habits.save',token,habits}),
  create: (token: string, schedule: Omit<Schedule, 'schedule_id' | 'user_id' | 'is_completed'>) => request<{ schedule: Schedule }>({ action: 'schedules.create', token, schedule }),
  update: (token: string, schedule_id: string, schedule: Partial<Schedule>) => request<{ schedule: Schedule }>({ action: 'schedules.update', token, schedule_id, schedule }),
  complete: (token: string, schedule_id: string, is_completed: boolean) => request<{ schedule: Schedule }>({ action: 'schedules.complete', token, schedule_id, is_completed }),
  remove: (token: string, schedule_id: string) => request<{ deleted: boolean }>({ action: 'schedules.delete', token, schedule_id }),
  changePassword: (token: string, current_password: string, new_password: string) => request<{ password_changed: boolean }>({ action: 'auth.changePassword', token, current_password, new_password }),
  registerPush: (token: string, fcm_token: string, device_label: string) => request<{ registered: boolean }>({ action: 'notifications.register', token, fcm_token, device_label }),
  logout: (token: string) => request<{ logged_out: boolean }>({ action: 'auth.logout', token })
};