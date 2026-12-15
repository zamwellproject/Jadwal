import { useEffect, useMemo, useState, useRef, type CSSProperties, type FormEvent } from 'react';
import { Sun, Moon, Search, FileSpreadsheet, FileText, ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, CircleHelp, LogOut, Plus, Sparkles, Trash2, X, Home, ListTodo, UserRound, Flame, Timer, Play, Pause, RotateCcw, Target, GripVertical } from 'lucide-react';
import { api, clearToken, getToken, saveToken, type Habit, type Schedule, type User } from './api';
import AdminPanel from './AdminPanel';
import { getJadwalPushToken } from './firebase';

const today = new Date();
const iso = (d: Date) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
const dateFromISO = (s: string) => new Date(s + 'T12:00:00');
const weekday = new Intl.DateTimeFormat('id-ID', { weekday: 'long' });
const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' });
const fullDate = (value: string) => new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dateFromISO(value));
type ActivityStatus = 'not_started' | 'in_progress' | 'completed' | 'missed';
const activityStatus = (item: Schedule, now: Date): ActivityStatus => {
  if (item.is_completed) return 'completed';
  const [year, month, day] = item.date.split('-').map(Number);
  const [hour, minute] = item.start_time.split(':').map(Number);
  const start = new Date(year, month - 1, day, hour || 0, minute || 0);
  const end = new Date(start.getTime() + Math.max(1, Number(item.duration_min) || 1) * 60000);
  if (now.getTime() < start.getTime()) return 'not_started';
  if (now.getTime() < end.getTime()) return 'in_progress';
  return 'missed';
};
const activityStatusLabel: Record<ActivityStatus, string> = {
  not_started: 'Belum dimulai',
  in_progress: 'Sedang berlangsung',
  completed: 'Selesai',
  missed: 'Terlewat'
};
const shortDate = (value: string) => new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(dateFromISO(value));
const templates = [
  { title: 'Fokus kerja', label: 'Produktif', start_time: '09:00', duration_min: 60 },
  { title: 'Olahraga', label: 'Pribadi', start_time: '17:00', duration_min: 45 },
  { title: 'Baca buku', label: 'Belajar', start_time: '20:00', duration_min: 30 }
];
type Draft = { title: string; label: string; date: string; start_time: string; duration_min: number; repeat_rule: Schedule['repeat_rule']; reminder_offset: string; priority: Schedule['priority'] };
const blankDraft = (date: string): Draft => ({ title: '', label: 'Pribadi', date, start_time: '09:00', duration_min: 30, repeat_rule: 'once', reminder_offset: '5', priority: 'medium' });

const findAvailableStartTime = (allItems: Schedule[], moving: Schedule, targetDate: string): string | null => {
  const duration = Math.max(1, Number(moving.duration_min) || 1);
  const [hour, minute] = moving.start_time.split(':').map(Number);
  const preferred = (hour || 0) * 60 + (minute || 0);
  const occupied = allItems.filter(item => item.schedule_id !== moving.schedule_id && item.date === targetDate).map(item => {
    const [h, m] = item.start_time.split(':').map(Number);
    const start = (h || 0) * 60 + (m || 0);
    return [start, start + Math.max(1, Number(item.duration_min) || 1)] as const;
  });
  const fits = (start: number) => start >= 0 && start + duration <= 1440 && occupied.every(([a,b]) => start + duration <= a || start >= b);
  if (fits(preferred)) return moving.start_time;
  const candidates: number[] = [];
  for (let offset = 15; offset <= 1440; offset += 15) {
    if (preferred + offset + duration <= 1440) candidates.push(preferred + offset);
    if (preferred - offset >= 0) candidates.push(preferred - offset);
  }
  const available = candidates.find(fits);
  return available === undefined ? null : String(Math.floor(available / 60)).padStart(2, '0') + ':' + String(available % 60).padStart(2, '0');
};

type UiSound = 'success' | 'error' | 'loading' | 'complete' | 'delete' | 'tap';
let sharedUiAudioContext: AudioContext | null = null;
function getUiAudioContext(): AudioContext | null {
  try {
    const audioWindow = window as typeof window & { webkitAudioContext?: typeof AudioContext };
    const AudioContextClass = window.AudioContext || audioWindow.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!sharedUiAudioContext || sharedUiAudioContext.state === 'closed') {
      sharedUiAudioContext = new AudioContextClass();
    }
    return sharedUiAudioContext;
  } catch { return null; }
}
async function unlockUiAudio() {
  const context = getUiAudioContext();
  if (!context) return;
  try {
    if (context.state !== 'running') await context.resume();
    // A short, silent oscillator unlocks audio output on browsers that require a gesture.
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.00001;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.015);
  } catch { /* Browser may still block audio until another user gesture. */ }
}
function playUiSound(kind: UiSound) {
  const context = getUiAudioContext();
  if (!context) return;
  const patterns: Record<UiSound, number[]> = {
    success: [523.25, 659.25, 783.99],
    error: [392, 311.13, 233.08],
    loading: [440],
    complete: [587.33, 739.99, 987.77],
    delete: [392, 293.66],
    tap: [659.25]
  };
  const notes = patterns[kind];
  const play = () => {
    const now = context.currentTime + 0.025;
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + index * (kind === 'loading' ? 0 : 0.12);
      const duration = kind === 'loading' ? 0.2 : 0.22;
      oscillator.type = kind === 'error' || kind === 'delete' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(kind === 'loading' ? 0.055 : 0.09, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    });
  };
  if (context.state === 'running') play();
  else void context.resume().then(() => { if (context.state === 'running') play(); }).catch(() => {});
}

function ProgressRing({ value, label, detail }: { value: number; label: string; detail: string }) {
  return <div className="ring-card"><div className="ring" style={{ background: `conic-gradient(var(--ring-fill) ${Math.min(100,value)*3.6}deg, var(--ring-track) 0deg)` }}><div className="ring-inner"><strong>{Math.round(value)}%</strong></div></div><div><span className="eyebrow">{label}</span><p className="ring-detail">{detail}</p></div></div>;
}
function App() {
  const [token, setToken] = useState(getToken());
  const [clock, setClock] = useState(() => new Date());
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(() => Boolean(getToken()));
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('jadwal.sound') !== 'off');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => localStorage.getItem('jadwal.theme') === 'dark' ? 'dark' : 'light');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('jadwal.theme', theme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', theme === 'dark' ? '#171816' : '#f6f6f4');
  }, [theme]);
  const [items, setItems] = useState<Schedule[]>([]);
  const [view, setView] = useState<'day'|'week'|'month'>('day');
  const [selected, setSelected] = useState(iso(today));
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [detailItem, setDetailItem] = useState<Schedule | null>(null);
  const [activeTab, setActiveTab] = useState<'home'|'calendar'|'agenda'|'habits'|'profile'|'focus'>('home');
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitTitle, setHabitTitle] = useState('');
  const [focusDuration, setFocusDuration] = useState(25);
  const [focusSeconds, setFocusSeconds] = useState(25 * 60);
  const [focusRunning, setFocusRunning] = useState(false);
  const [focusFinished, setFocusFinished] = useState(false);
  const [focusScheduleId, setFocusScheduleId] = useState('');
  const [draft, setDraft] = useState<Draft>(blankDraft(iso(today)));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [bootstrapOpen, setBootstrapOpen] = useState(false);
  const [activationCode, setActivationCode] = useState('');
  const [bootstrapPassword, setBootstrapPassword] = useState('');
  const [passwordModal, setPasswordModal] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => localStorage.getItem('jadwal.pushRegistered') === 'yes');
  const [notificationMessage, setNotificationMessage] = useState('');
  const [agendaSearch, setAgendaSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [draggingScheduleId, setDraggingScheduleId] = useState<string | null>(null);
  const [dropTargetDate, setDropTargetDate] = useState<string | null>(null);
  const [movingScheduleId, setMovingScheduleId] = useState<string | null>(null);
  const pendingCompletionIds = useRef(new Set<string>());
  const checkPointerHandledAt = useRef(0);

  useEffect(() => {
    if (!token || !user?.username || user.must_change_password) { setHabits([]); return; }
    let cancelled = false;
    api.habitsList(token).then(data => {
      if (!cancelled) setHabits(data.habits.map(h => ({id:h.habit_id,title:h.title,createdAt:h.created_at,completedDates:h.completed_dates})));
    }).catch(e => { if (!cancelled) setError('Gagal memuat kebiasaan: '+e.message); });
    return () => { cancelled = true; };
  }, [token, user?.username, user?.must_change_password]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!focusRunning) return;
    const timer = window.setInterval(() => {
      setFocusSeconds(current => {
        if (current <= 1) { setFocusRunning(false); setFocusFinished(true); return 0; }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [focusRunning]);

  useEffect(() => {
    const unlock = () => { void unlockUiAudio(); };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('touchend', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('touchend', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, []);

  const playSound = (kind: UiSound) => { if (soundEnabled) playUiSound(kind); };

  const exportAgendaCsv = () => {
    const headers = ['Tanggal','Hari','Waktu','Judul kegiatan','Kategori','Durasi (menit)','Prioritas','Status','Pengulangan'];
    const rows = visibleItems.map(item => [item.date, weekday.format(dateFromISO(item.date)), item.start_time, item.title, item.label || 'Tanpa kategori', String(item.duration_min), item.priority === 'high' ? 'Tinggi' : item.priority === 'low' ? 'Rendah' : 'Sedang', activityStatusLabel[activityStatus(item, clock)], item.repeat_rule === 'once' ? 'Satu kali' : item.repeat_rule === 'daily' ? 'Setiap hari' : item.repeat_rule === 'weekly' ? 'Setiap pekan' : 'Setiap bulan']);
    const csvCell = (value: string) => '"' + value.replace(/"/g, '""') + '"';
    const csv = '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = 'agenda-jadwal-' + iso(clock) + '.csv';
    document.body.appendChild(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); playSound('success');
  };

  const printAgendaPdf = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) { setError('Jendela cetak diblokir browser. Izinkan pop-up untuk aplikasi Jadwal, lalu coba lagi.'); return; }
    const esc = (value: string) => value.replace(/[&<>\"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[char] || char));
    const rows = visibleItems.map(item => '<tr><td>' + esc(fullDate(item.date)) + '</td><td>' + esc(item.start_time) + '</td><td>' + esc(item.title) + '</td><td>' + esc(item.label || 'Tanpa kategori') + '</td><td>' + item.duration_min + ' menit</td><td>' + esc(activityStatusLabel[activityStatus(item, clock)]) + '</td></tr>').join('');
    printWindow.document.write('<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Agenda Jadwal</title><style>body{font:12px Arial,sans-serif;color:#222;padding:28px}h1{font-size:22px;margin:0 0 6px}p{color:#666;margin:0 0 22px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:9px;text-align:left;vertical-align:top}th{background:#f2f2f2}@media print{body{padding:0}tr{break-inside:avoid}}</style></head><body><h1>Agenda Kegiatan</h1><p>Diekspor pada ' + esc(fullDate(iso(clock))) + ' · ' + visibleItems.length + ' kegiatan</p><table><thead><tr><th>Tanggal</th><th>Waktu</th><th>Kegiatan</th><th>Kategori</th><th>Durasi</th><th>Status</th></tr></thead><tbody>' + rows + '</tbody></table></body></html>');
    printWindow.document.close(); printWindow.focus(); printWindow.print(); playSound('success');
  };

  const persistHabits = async (next:Habit[]) => {
    if (!token) return;
    setHabits(next);
    playSound('loading');
    try {
      const saved = await api.habitsSave(token,next.map(h=>({habit_id:h.id,title:h.title,completed_dates:h.completedDates})));
      setHabits(saved.habits.map(h=>({id:h.habit_id,title:h.title,createdAt:h.created_at,completedDates:h.completed_dates}))); playSound('success');
    } catch(e) { playSound('error'); setError('Kebiasaan belum tersimpan ke server: '+(e as Error).message); }
  };

  const refresh = async (activeToken: string) => {
    const me = await api.me(activeToken);
    setUser(me.user);
    if (me.user.must_change_password) { setItems([]); setPasswordModal(true); return; }
    const data = await api.list(activeToken); setItems(data.schedules);
  };
  useEffect(() => {
    if (!token) { setCheckingSession(false); return; }
    refresh(token)
      .catch(e => { setError(e.message); clearToken(); setToken(null); })
      .finally(() => setCheckingSession(false));
  }, []);
  const dayItems = useMemo(() => items.filter(x => x.date === selected).sort((a,b)=>a.start_time.localeCompare(b.start_time)), [items,selected]);
  const weekStart = useMemo(() => { const d=dateFromISO(selected); d.setDate(d.getDate()-((d.getDay()+6)%7)); return d; },[selected]);
  const weekDates = Array.from({length:7},(_,i)=>{const d=new Date(weekStart);d.setDate(d.getDate()+i);return iso(d);});
  const baseVisibleItems = view === 'day' ? dayItems : view === 'week' ? items.filter(x=>weekDates.includes(x.date)).sort((a,b)=>(a.date+a.start_time).localeCompare(b.date+b.start_time)) : items.filter(x=>x.date.slice(0,7)===selected.slice(0,7)).sort((a,b)=>(a.date+a.start_time).localeCompare(b.date+b.start_time));
  const categoryOptions = Array.from(new Set(items.map(item => item.label.trim()).filter(Boolean))).sort((a,b)=>a.localeCompare(b,'id'));
  const normalizedAgendaSearch = agendaSearch.trim().toLocaleLowerCase('id');
  const visibleItems = baseVisibleItems.filter(item =>
    (!normalizedAgendaSearch || (item.title + ' ' + (item.label || '')).toLocaleLowerCase('id').includes(normalizedAgendaSearch)) &&
    (categoryFilter === 'all' || item.label === categoryFilter) &&
    (priorityFilter === 'all' || (item.priority || 'medium') === priorityFilter) &&
    (statusFilter === 'all' || activityStatus(item, clock) === statusFilter)
  );
  const visibleGroups = view === 'day' ? [] : Array.from(new Set(visibleItems.map(item => item.date))).sort().map(date => ({ date, items: visibleItems.filter(item => item.date === date) }));
  const monthFirst = new Date(dateFromISO(selected).getFullYear(), dateFromISO(selected).getMonth(), 1);
  const monthOffset = (monthFirst.getDay() + 6) % 7;
  const monthDays = new Date(dateFromISO(selected).getFullYear(), dateFromISO(selected).getMonth()+1, 0).getDate();
  const weekLabel = fullDate(weekDates[0]) + ' – ' + fullDate(weekDates[6]);
  const completed = dayItems.filter(x=>x.is_completed).length;
  const totalMinutes = dayItems.reduce((n,x)=>n+x.duration_min,0);
  const doneMinutes = dayItems.filter(x=>x.is_completed).reduce((n,x)=>n+x.duration_min,0);
  const todayKey = iso(clock);
  const todayItems = items.filter(item => item.date === todayKey);
  const todayStatusCounts = todayItems.reduce((counts, item) => {
    counts[activityStatus(item, clock)] += 1;
    return counts;
  }, { not_started: 0, in_progress: 0, completed: 0, missed: 0 } as Record<ActivityStatus, number>);
  const todayDone = todayStatusCounts.completed;
  const todayPending = todayStatusCounts.not_started;
  const statsWeekStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  statsWeekStart.setDate(statsWeekStart.getDate() - ((statsWeekStart.getDay() + 6) % 7));
  const statsWeekDates = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(statsWeekStart);
    date.setDate(date.getDate() + index);
    return iso(date);
  });
  const weeklyActivity = statsWeekDates.map(date => ({
    date,
    count: items.filter(item => item.date === date).length,
    completed: items.filter(item => item.date === date && item.is_completed).length
  }));
  const maxWeeklyCount = Math.max(1, ...weeklyActivity.map(day => day.count));
  const categoryStats = Array.from(items.reduce((map, item) => {
    const label = item.label?.trim() || 'Tanpa kategori';
    map.set(label, (map.get(label) || 0) + 1);
    return map;
  }, new Map<string, number>()).entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const maxCategoryCount = Math.max(1, ...categoryStats.map(category => category.count));
  const monthStart = new Date(clock.getFullYear(), clock.getMonth(), 1);
  const monthEnd = new Date(clock.getFullYear(), clock.getMonth() + 1, 0);
  const monthItems = items.filter(item => item.date >= iso(monthStart) && item.date <= iso(monthEnd));
  const monthlyActivity = Array.from({ length: Math.ceil(monthEnd.getDate() / 7) }, (_, index) => {
    const startDay = index * 7 + 1;
    const endDay = Math.min(startDay + 6, monthEnd.getDate());
    const group = monthItems.filter(item => {
      const day = Number(item.date.slice(8, 10));
      return day >= startDay && day <= endDay;
    });
    return { label: `${startDay}–${endDay}`, count: group.length, completed: group.filter(item => item.is_completed).length };
  });
  const maxMonthlyCount = Math.max(1, ...monthlyActivity.map(week => week.count));
  const monthlyCompleted = monthItems.filter(item => item.is_completed).length;
  const monthlyMissed = monthItems.filter(item => activityStatus(item, clock) === 'missed').length;
  const monthlyRate = monthItems.length ? Math.round(monthlyCompleted / monthItems.length * 100) : 0;
  const completedHistory = items.filter(item => item.is_completed)
    .sort((a, b) => (b.date + b.start_time).localeCompare(a.date + a.start_time))
    .slice(0, 5);
  const openEditor = (item?: Schedule) => { setEditing(item || null); setDraft(item ? {title:item.title,label:item.label,date:item.date,start_time:item.start_time,duration_min:item.duration_min,repeat_rule:item.repeat_rule,reminder_offset:item.reminder_offset,priority:item.priority || 'medium'} : blankDraft(selected)); setError(''); setModal(true); };
  const moveDate = (delta: number) => { const d=dateFromISO(selected); if(view==='month') d.setMonth(d.getMonth()+delta); else d.setDate(d.getDate()+delta*(view==='week'?7:1)); setSelected(iso(d)); };
  const submitBootstrap = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.bootstrapAdmin(activationCode,bootstrapPassword); setBootstrapOpen(false); setActivationCode(''); setBootstrapPassword(''); setError('Admin utama berhasil diaktifkan. Silakan masuk dengan username pada baris admin.'); }
    catch(e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const submitLogin = async (e: FormEvent) => { e.preventDefault(); setBusy(true);setError('');playSound('loading');try{const result=await api.login(username,password);saveToken(result.token);setToken(result.token);setUser(result.user);playSound('success');if(result.user.must_change_password){setPasswordModal(true);setItems([]);}else{const data=await api.list(result.token);setItems(data.schedules);}}catch(e){playSound('error');setError((e as Error).message);}finally{setBusy(false);} };
  const saveSchedule = async (e: FormEvent) => { e.preventDefault(); if(!token)return;setBusy(true);setError('');playSound('loading');try{if(editing) await api.update(token,editing.schedule_id,draft);else await api.create(token,draft);await refresh(token);setModal(false);playSound('success');}catch(e){playSound('error');setError((e as Error).message);}finally{setBusy(false);} };
  const moveScheduleToDate = async (item: Schedule, targetDate: string) => {
    if (!token || item.date === targetDate || movingScheduleId) { setDraggingScheduleId(null); setDropTargetDate(null); return; }
    const nextStartTime = findAvailableStartTime(items, item, targetDate);
    if (!nextStartTime) {
      setError('Tidak ada slot waktu kosong yang cukup pada tanggal tujuan. Pilih tanggal lain.');
      setDraggingScheduleId(null); setDropTargetDate(null); playSound('error'); return;
    }
    const updatedItem = { ...item, date: targetDate, start_time: nextStartTime };
    setMovingScheduleId(item.schedule_id);
    setError('');
    setItems(prev => prev.map(current => current.schedule_id === item.schedule_id ? updatedItem : current));
    setDetailItem(current => current?.schedule_id === item.schedule_id ? updatedItem : current);
    setSelected(targetDate);
    setDraggingScheduleId(null);
    setDropTargetDate(null);
    playSound('success');
    try {
      await api.update(token, item.schedule_id, { date: targetDate, start_time: nextStartTime });
    } catch (e) {
      setItems(prev => prev.map(current => current.schedule_id === item.schedule_id ? item : current));
      setDetailItem(current => current?.schedule_id === item.schedule_id ? item : current);
      setError('Jadwal gagal dipindahkan dan perubahan dikembalikan: ' + (e as Error).message);
      playSound('error');
    } finally { setMovingScheduleId(null); }
  };
  useEffect(() => {
    if (!draggingScheduleId) return;
    const handlePointerMove = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-drop-date]');
      setDropTargetDate(target?.dataset.dropDate || null);
    };
    const handlePointerUp = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-drop-date]');
      const targetDate = target?.dataset.dropDate;
      const draggedItem = items.find(item => item.schedule_id === draggingScheduleId);
      if (draggedItem && targetDate) void moveScheduleToDate(draggedItem, targetDate);
      else { setDraggingScheduleId(null); setDropTargetDate(null); }
    };
    const handlePointerCancel = () => { setDraggingScheduleId(null); setDropTargetDate(null); };
    document.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [draggingScheduleId, items]);
  const toggle = async (item: Schedule) => {
    if (!token || pendingCompletionIds.current.has(item.schedule_id)) return;
    pendingCompletionIds.current.add(item.schedule_id);
    const nextCompleted = !item.is_completed;
    const updatedItem = { ...item, is_completed: nextCompleted };
    setItems(prev => prev.map(current => current.schedule_id === item.schedule_id ? updatedItem : current));
    setDetailItem(current => current?.schedule_id === item.schedule_id ? updatedItem : current);
    window.setTimeout(() => playSound(nextCompleted ? 'complete' : 'tap'), 80);
    try { await api.complete(token, item.schedule_id, nextCompleted); }
    catch (e) {
      setItems(prev => prev.map(current => current.schedule_id === item.schedule_id ? item : current));
      setDetailItem(current => current?.schedule_id === item.schedule_id ? item : current);
      playSound('error');
      setError('Status agenda gagal disimpan. Perubahan dikembalikan: ' + (e as Error).message);
    } finally {
      pendingCompletionIds.current.delete(item.schedule_id);
    }
  };
  const remove = async () => { if(!token||!editing)return; if(!confirm('Hapus jadwal ini?'))return;playSound('loading');try{await api.remove(token,editing.schedule_id);setItems(prev=>prev.filter(x=>x.schedule_id!==editing.schedule_id));setModal(false);playSound('delete');}catch(e){playSound('error');setError((e as Error).message);} };
  const enableNotifications = async () => {
    if (!token) return;
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setNotificationMessage('Notifikasi web tidak tersedia di browser ini. Di iPad, tambahkan Jadwal ke Layar Utama lalu buka dari ikonnya.');
      return;
    }
    try {
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') {
        localStorage.setItem('jadwal.notifications', 'disabled');
        setNotificationsEnabled(false);
        setNotificationMessage('Izin notifikasi belum diberikan. Periksa pengaturan notifikasi perangkat.');
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const fcmToken = await getJadwalPushToken(registration);
      if (!fcmToken) throw new Error('Firebase tidak menghasilkan token perangkat. Periksa konfigurasi Web Push.');
      await api.registerPush(token, fcmToken, navigator.userAgent.slice(0, 180));
      localStorage.setItem('jadwal.notifications', 'enabled');
      localStorage.setItem('jadwal.pushRegistered', 'yes');
      setNotificationsEnabled(true);
      setNotificationMessage('Perangkat berhasil didaftarkan. Notifikasi latar belakang akan aktif setelah backend pengiriman disiapkan.');
      await registration.showNotification('Jadwal terhubung', {
        body: 'Perangkat ini berhasil didaftarkan untuk menerima pengingat.',
        tag: 'jadwal-device-registered'
      });
    } catch (e) {
      setNotificationMessage((e as Error).message || 'Pendaftaran notifikasi gagal. Coba lagi.');
    }
  };

  useEffect(() => {
    if (!token || !notificationsEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;
    const checkReminders = () => {
      const now = new Date();
      items.forEach(item => {
        if (item.is_completed || item.reminder_offset === 'none') return;
        const start = new Date(item.date + 'T' + item.start_time + ':00');
        const reminderAt = new Date(start.getTime() - Number(item.reminder_offset || 0) * 60000);
        const elapsed = now.getTime() - reminderAt.getTime();
        const key = 'jadwal.reminded.' + item.schedule_id + '.' + item.date + '.' + item.start_time;
        if (elapsed >= 0 && elapsed <= 5 * 60 * 1000 && !localStorage.getItem(key)) {
          new Notification('Pengingat jadwal', {
            body: item.title + ' · ' + item.start_time + (item.label ? ' · ' + item.label : ''),
            tag: key
          });
          localStorage.setItem(key, 'sent');
        }
      });
    };
    checkReminders();
    const timer = window.setInterval(checkReminders, 15000);
    return () => window.clearInterval(timer);
  }, [items, notificationsEnabled, token]);

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPassword.length < 12) { setError('Password baru minimal 12 karakter.'); return; }
    if (newPassword !== confirmPassword) { setError('Konfirmasi password belum sama.'); return; }
    setBusy(true); setError('');
    try {
      await api.changePassword(token, currentPassword, newPassword);
      clearToken(); setToken(null); setUser(null); setItems([]); setPasswordModal(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setError('Password berhasil diubah. Silakan login kembali.');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const logout = async () => { if(token) await api.logout(token).catch(()=>{});clearToken();setToken(null);setUser(null);setItems([]);setMenu(false); };

  if (checkingSession) return <main className="session-check-screen" role="status" aria-live="polite"><div className="session-loader"/><p className="eyebrow">MENYIAPKAN RUANG JADWAL</p><span>Memeriksa sesi akun…</span></main>;

  if (!token || !user) return <main className="login-shell"><div className="login-mark">J<span>.</span></div><p className="eyebrow">RUANG UNTUK HARI-HARIMU</p><h1>Atur hari,<br/><em>lebih tenang.</em></h1><p className="muted login-copy">Masuk untuk melihat rencana, menjaga ritme, dan memberi ruang pada hal yang penting.</p><form className="login-form" onSubmit={submitLogin}><label>Username<input value={username} onChange={e=>setUsername(e.target.value)} autoComplete="username" required /></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required /></label>{error&&<p className="error">{error}</p>}<button className="primary wide" disabled={busy}>{busy?'Memeriksa…':'Masuk ke Jadwal'} <ArrowRight size={17}/></button></form>{bootstrapOpen&&<form className="login-form bootstrap-form" onSubmit={submitBootstrap}><p className="eyebrow">AKTIVASI PERTAMA</p><label>Kode aktivasi<input value={activationCode} onChange={e=>setActivationCode(e.target.value)} autoComplete="off" required/></label><label>Buat password admin<input type="password" minLength={12} value={bootstrapPassword} onChange={e=>setBootstrapPassword(e.target.value)} autoComplete="new-password" required/></label><button className="primary wide" disabled={busy}>{busy?'Mengaktifkan…':'Aktifkan admin utama'}</button></form>}<button className="text-button bootstrap-toggle" type="button" onClick={()=>{setBootstrapOpen(!bootstrapOpen);setError('');}}>{bootstrapOpen?'Tutup aktivasi':'Aktivasi admin utama pertama kali'}</button><p className="tiny-note">Akun pengguna dibuat dan dikelola oleh admin.</p></main>;

  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="#"><span className="brand-mark">J.</span> jadwal</a><div className="top-actions"><span className="date-top">{weekday.format(today)}, {today.getDate()} {monthName.format(today).split(' ')[0]}</span><button className="avatar" onClick={()=>setMenu(!menu)} aria-label="Menu akun">{user.display_name.slice(0,1).toUpperCase()}</button>{menu&&<div className="account-menu"><strong>{user.display_name}</strong><span>{user.username}</span><button className="theme-toggle" onClick={()=>{const next=theme==='light'?'dark':'light';setTheme(next);setMenu(false);}}>{theme==='light'?<Moon size={15}/>:<Sun size={15}/>} {theme==='light'?'Aktifkan mode gelap':'Aktifkan mode terang'}</button><button onClick={()=>{const next=!soundEnabled;setSoundEnabled(next);localStorage.setItem('jadwal.sound',next?'on':'off');if(next){void unlockUiAudio().then(()=>playUiSound('success'));}setMenu(false);}}>{soundEnabled?'Matikan suara':'Aktifkan suara'}</button>{user.role==='admin'&&<button onClick={()=>{setShowAdmin(true);setMenu(false);setError('');}}>Manajemen pengguna</button>}<button onClick={()=>{setPasswordModal(true);setMenu(false);setError('');}}>Ganti password</button><button onClick={logout}><LogOut size={15}/> Keluar</button></div>}</div></header>
    {showAdmin && user.role==='admin' ? <AdminPanel token={token!} onBack={()=>setShowAdmin(false)} /> : <main className="content">
      {activeTab==='home'&&<>
      <section className="welcome"><div><p className="eyebrow">RINGKASAN HARI INI</p><h1>Halo, {user.display_name.split(' ')[0]}<span className="period">.</span></h1><p className="muted">Satu langkah kecil tetap sebuah kemajuan.</p></div><div className="welcome-mark"><Sparkles size={24}/></div></section>
      <section className="progress-panel"><div className="progress-heading"><div><span className="eyebrow">IRAMA HARI INI</span><h2>Pelan, tapi berjalan.</h2></div><span className="progress-date">{dateFromISO(iso(today)).getDate()} / {monthName.format(today)}</span></div><div className="rings"><ProgressRing value={dayItems.length?completed/dayItems.length*100:0} label="Agenda selesai" detail={`${completed} dari ${dayItems.length} agenda`}/><ProgressRing value={totalMinutes?doneMinutes/totalMinutes*100:0} label="Waktu terpakai" detail={`${doneMinutes} dari ${totalMinutes} menit`}/></div></section>
      <section className="dashboard-section">
        <div className="section-heading"><div><p className="eyebrow">GAMBARAN AKTIVITAS</p><h2>Statistik jadwal</h2></div><span className="stats-period">Minggu ini</span></div>
        <div className="stats-cards">
          <article className="stat-card"><span>Belum dimulai</span><strong>{todayPending}</strong><small>Agenda yang menunggu</small></article>
          <article className="stat-card"><span>Sedang berlangsung</span><strong>{todayStatusCounts.in_progress}</strong><small>Agenda pada waktunya</small></article>
          <article className="stat-card"><span>Selesai</span><strong>{todayDone}</strong><small>{todayItems.length ? Math.round(todayDone / todayItems.length * 100) : 0}% dari agenda hari ini</small></article>
          <article className="stat-card"><span>Terlewat</span><strong>{todayStatusCounts.missed}</strong><small>Perlu ditinjau atau dijadwalkan ulang</small></article>
        </div>
        <div className="stats-panels">
          <article className="stats-panel">
            <div className="stats-panel-heading"><div><span className="eyebrow">KONSISTENSI</span><h3>Aktivitas pekan ini</h3></div><span className="stats-total">{weeklyActivity.reduce((sum, day) => sum + day.count, 0)} agenda</span></div>
            <div className="weekly-chart" role="img" aria-label="Grafik jumlah agenda setiap hari pada minggu ini">
              {weeklyActivity.map(day => <div className="chart-day" key={day.date}><div className="chart-track"><span className="chart-bar" style={{ height: (day.count / maxWeeklyCount * 100) + '%' }} /></div><strong>{day.count}</strong><small>{new Intl.DateTimeFormat('id-ID', { weekday: 'short' }).format(dateFromISO(day.date))}</small></div>)}
            </div>
          </article>
          <article className="stats-panel category-panel">
            <div className="stats-panel-heading"><div><span className="eyebrow">DISTRIBUSI</span><h3>Kategori teratas</h3></div></div>
            {categoryStats.length ? <div className="category-stats">{categoryStats.map(category => <div className="category-stat" key={category.label}><div><span>{category.label}</span><strong>{category.count}</strong></div><div className="category-track"><i style={{ width: (category.count / maxCategoryCount * 100) + '%' }} /></div></div>)}</div> : <p className="stats-empty">Kategori akan terlihat setelah jadwal ditambahkan.</p>}
          </article>
        </div>
        <div className="stats-panels analytics-panels">
          <article className="stats-panel">
            <div className="stats-panel-heading"><div><span className="eyebrow">TREN BULANAN</span><h3>Aktivitas bulan {monthName.format(clock)}</h3></div><span className="stats-total">{monthItems.length} agenda</span></div>
            <div className="monthly-chart" role="img" aria-label="Grafik aktivitas per pekan pada bulan ini">
              {monthlyActivity.map((week, index) => <div className="monthly-chart-week" key={week.label}><div className="monthly-chart-track"><span className="monthly-chart-bar" style={{height:(week.count/maxMonthlyCount*100)+'%'}}/><i style={{height:(week.completed/maxMonthlyCount*100)+'%'}}/></div><strong>{week.count}</strong><small>Pekan {index+1}</small><em>Tgl {week.label}</em></div>)}
            </div>
            <div className="monthly-summary">
              <div><span>Penyelesaian</span><strong>{monthlyRate}%</strong></div>
              <div><span>Selesai</span><strong>{monthlyCompleted}</strong></div>
              <div><span>Terlewat</span><strong>{monthlyMissed}</strong></div>
            </div>
          </article>
          <article className="stats-panel history-panel">
            <div className="stats-panel-heading"><div><span className="eyebrow">JEJAK PROGRES</span><h3>Riwayat selesai</h3></div><span className="stats-total">5 terbaru</span></div>
            {completedHistory.length ? <div className="completed-history">{completedHistory.map(item=><button className="history-item" key={item.schedule_id} onClick={()=>setDetailItem(item)}><span className="history-check"><Check size={13}/></span><span className="history-copy"><strong>{item.title}</strong><small>{fullDate(item.date)} · {item.start_time}</small></span><ArrowRight size={14}/></button>)}</div> : <p className="stats-empty">Kegiatan yang selesai akan tercatat di sini.</p>}
          </article>
        </div>
      </section>
      <button className="focus-launch-card" onClick={()=>{setActiveTab('focus');setFocusRunning(false);}}><span className="focus-launch-icon"><Target size={21}/></span><span><small>RUANG KONSENTRASI</small><strong>Mulai sesi fokus</strong><em>Luangkan waktu untuk satu hal penting.</em></span><ArrowRight size={18}/></button>
      </>}
      {activeTab==='focus'&&<section className="focus-page">
        <button className="focus-back" onClick={()=>{setFocusRunning(false);setActiveTab('home');}}><ArrowLeft size={16}/> Kembali ke beranda</button>
        <div className="focus-intro"><p className="eyebrow">RUANG KONSENTRASI</p><h1>Hadir untuk<br/><em>satu hal.</em></h1><p className="muted">Singkirkan sejenak hal lain. Fokus pada langkah yang sedang kamu kerjakan.</p></div>
        <div className="focus-settings"><label htmlFor="focus-task">Fokus pada agenda</label><select id="focus-task" value={focusScheduleId} disabled={focusRunning} onChange={e=>setFocusScheduleId(e.target.value)}><option value="">Sesi fokus bebas</option>{items.filter(item=>!item.is_completed).sort((a,b)=>(a.date+a.start_time).localeCompare(b.date+b.start_time)).map(item=><option key={item.schedule_id} value={item.schedule_id}>{item.title} · {shortDate(item.date)}</option>)}</select>
          <span className="field-hint">DURASI SESI</span><div className="focus-presets">{[15,25,45,60].map(minutes=><button type="button" key={minutes} className={focusDuration===minutes?'selected':''} disabled={focusRunning} onClick={()=>{setFocusDuration(minutes);setFocusSeconds(minutes*60);setFocusFinished(false);}}>{minutes} menit</button>)}</div>
        </div>
        <div className="focus-timer-card"><div className="focus-timer-ring" style={{'--focus-progress':`${(1-focusSeconds/(focusDuration*60))*100}%`} as CSSProperties}><div><strong>{String(Math.floor(focusSeconds/60)).padStart(2,'0')}:{String(focusSeconds%60).padStart(2,'0')}</strong><span>{focusFinished?'SESI SELESAI':focusRunning?'SEDANG FOKUS':'SIAP MEMULAI'}</span></div></div>
          <p className="focus-task-name">{items.find(item=>item.schedule_id===focusScheduleId)?.title||'Waktu untuk dirimu dan prioritasmu'}</p>
          {focusFinished&&<p className="focus-finished-note"><Check size={16}/> Sesi fokus selesai. Bagus, satu langkah sudah kamu jalani.</p>}
          <div className="focus-controls">{focusRunning?<button className="primary" onClick={()=>setFocusRunning(false)}><Pause size={17}/> Jeda</button>:<button className="primary" onClick={()=>{if(focusSeconds===0){setFocusSeconds(focusDuration*60);setFocusFinished(false);}setFocusRunning(true);}}><Play size={17}/> {focusSeconds===0?'Mulai lagi':'Mulai fokus'}</button>}<button className="secondary" onClick={()=>{setFocusRunning(false);setFocusSeconds(focusDuration*60);setFocusFinished(false);}}><RotateCcw size={16}/> Atur ulang</button></div>
          {focusFinished&&focusScheduleId&&<button className="focus-complete-task" onClick={()=>{const item=items.find(x=>x.schedule_id===focusScheduleId);if(item&&!item.is_completed)void toggle(item);setFocusScheduleId('');}}>Tandai agenda selesai <Check size={16}/></button>}
        </div>
        <p className="focus-tip"><Timer size={15}/> Kamu bisa menjeda sesi kapan saja. Timer berjalan selama halaman ini terbuka.</p>
        {error&&<p className="error inline-error">{error}</p>}
      </section>}
      {(activeTab==='calendar'||activeTab==='agenda')&&<section className="planner">
        <div className="planner-head"><div><p className="eyebrow">{activeTab==='calendar'?'PETA WAKTU':'DAFTAR KEGIATAN'}</p><h2>{activeTab==='calendar'?'Kalender kegiatan':view==='day'?'Agenda harian':view==='week'?'Agenda pekanan':'Agenda bulanan'}</h2></div><div className="planner-actions"><button className={'notification-button ' + (notificationsEnabled?'is-enabled':'')} onClick={enableNotifications}>{notificationsEnabled?'Perangkat terdaftar':'Aktifkan notifikasi'}</button><button className="primary add-button" onClick={()=>openEditor()}><Plus size={17}/> <span>Tambah jadwal</span></button></div></div>
        {activeTab==='agenda'&&<div className="view-row"><div className="tabs">{(['day','week','month'] as const).map(v=><button className={view===v?'active':''} onClick={()=>setView(v)} key={v}>{v==='day'?'Harian':v==='week'?'Pekan': 'Bulan'}</button>)}</div><div className="date-nav"><button onClick={()=>moveDate(-1)} aria-label="Sebelumnya"><ArrowLeft size={16}/></button><strong>{view==='day'?fullDate(selected):view==='week'?weekLabel:monthName.format(dateFromISO(selected))}</strong><button onClick={()=>moveDate(1)} aria-label="Berikutnya"><ArrowRight size={16}/></button><button className="today-button" onClick={()=>setSelected(iso(today))}>Hari ini</button></div></div>}
        {activeTab==='agenda'&&view==='day'&&<div className="week-strip day-drop-strip">{weekDates.map(d=><button key={d} data-drop-date={d} className={`${d===selected?'chosen':''} ${dropTargetDate===d?'drop-target':''}`} onClick={()=>setSelected(d)}><span>{new Intl.DateTimeFormat('id-ID',{weekday:'long'}).format(dateFromISO(d))}</span><strong>{dateFromISO(d).getDate()}</strong><small>{shortDate(d)}</small><i>{items.some(x=>x.date===d)?'•':''}</i></button>)}</div>}
        {activeTab==='calendar'&&<div className="calendar-focus"><div className="calendar-focus-head"><button onClick={()=>moveDate(-1)} aria-label="Bulan sebelumnya"><ArrowLeft size={16}/></button><strong>{monthName.format(dateFromISO(selected))}</strong><button onClick={()=>moveDate(1)} aria-label="Bulan berikutnya"><ArrowRight size={16}/></button><button className="today-button" onClick={()=>setSelected(iso(today))}>Hari ini</button></div><div className="month-weekdays">{['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map(day=><span key={day}>{day}</span>)}</div><div className="month-grid calendar-focus-grid">{Array.from({length:monthOffset},(_,i)=><span key={'blank'+i}/>)}{Array.from({length:monthDays},(_,i)=>{const d=new Date(dateFromISO(selected).getFullYear(),dateFromISO(selected).getMonth(),i+1);const key=iso(d);const count=items.filter(x=>x.date===key).length;return <button key={key} className={key===selected?'chosen':''} onClick={()=>setSelected(key)}><span>{i+1}</span>{count>0&&<i/>}</button>})}</div><div className="calendar-selected-summary"><div><p className="eyebrow">AGENDA PADA TANGGAL INI</p><h3>{fullDate(selected)}</h3></div><span>{dayItems.length} kegiatan</span></div>{dayItems.length?dayItems.map(item=><button type="button" className="calendar-event-row" key={item.schedule_id} onClick={()=>setDetailItem(item)}><span className="calendar-event-time">{item.start_time}</span><span className="calendar-event-title">{item.title}<small>{item.label||'Tanpa kategori'}</small></span><span className={'activity-status status-'+activityStatus(item,clock)}>{activityStatusLabel[activityStatus(item,clock)]}</span><ChevronDown size={15}/></button>):<p className="calendar-no-events">Belum ada kegiatan pada tanggal ini.</p>}</div>}
        {activeTab==='agenda'&&view==='week'&&<><div className="week-strip">{weekDates.map(d=><button key={d} data-drop-date={d} className={`${d===selected?'chosen':''} ${dropTargetDate===d?'drop-target':''}`} onClick={()=>setSelected(d)}><span>{new Intl.DateTimeFormat('id-ID',{weekday:'long'}).format(dateFromISO(d))}</span><strong>{dateFromISO(d).getDate()}</strong><small>{shortDate(d)}</small><i>{items.some(x=>x.date===d)?'•':''}</i></button>)}</div><p className="period-caption">Pekan {weekLabel}</p></>}
        {activeTab==='agenda'&&view==='month'&&<><div className="month-weekdays">{['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map(day=><span key={day}>{day}</span>)}</div><div className="month-grid">{Array.from({length:monthOffset},(_,i)=><span key={'blank'+i}/>)}{Array.from({length:monthDays},(_,i)=>{const d=new Date(dateFromISO(selected).getFullYear(),dateFromISO(selected).getMonth(),i+1);const key=iso(d);return <button key={key} data-drop-date={key} className={`${key===selected?'chosen':''} ${dropTargetDate===key?'drop-target':''}`} onClick={()=>setSelected(key)}>{i+1}{items.some(x=>x.date===key)&&<i/>}</button>})}</div><p className="period-caption">{monthName.format(dateFromISO(selected))} · {monthDays} hari</p></>}
        {activeTab==='agenda'&&<><div className="agenda-search"><Search size={17}/><input type="search" aria-label="Cari agenda" placeholder="Cari judul atau kategori jadwal..." value={agendaSearch} onChange={e=>setAgendaSearch(e.target.value)}/>{agendaSearch&&<button type="button" aria-label="Hapus pencarian" onClick={()=>setAgendaSearch('')}><X size={15}/></button>}</div><div className="agenda-filters"><label> Kategori <select value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="all">Semua kategori</option>{categoryOptions.map(category=><option key={category} value={category}>{category}</option>)}</select></label><label>Prioritas <select value={priorityFilter} onChange={e=>setPriorityFilter(e.target.value)}><option value="all">Semua prioritas</option><option value="high">Tinggi</option><option value="medium">Sedang</option><option value="low">Rendah</option></select></label><label>Status <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">Semua status</option><option value="not_started">Belum dimulai</option><option value="in_progress">Sedang berlangsung</option><option value="completed">Selesai</option><option value="missed">Terlewat</option></select></label>{(agendaSearch||categoryFilter!=='all'||priorityFilter!=='all'||statusFilter!=='all')&&<button className="filter-reset" onClick={()=>{setAgendaSearch('');setCategoryFilter('all');setPriorityFilter('all');setStatusFilter('all');}}>Atur ulang</button>}</div><div className="agenda-export"><span>{visibleItems.length} kegiatan siap diekspor</span><div><button type="button" onClick={exportAgendaCsv} disabled={!visibleItems.length}><FileSpreadsheet size={15}/> Ekspor Excel</button><button type="button" onClick={printAgendaPdf} disabled={!visibleItems.length}><FileText size={15}/> Simpan PDF</button></div></div>
        <div className="agenda-list">{notificationMessage&&<p className="notification-note">{notificationMessage}</p>}{visibleItems.length===0?<div className="empty-state"><CalendarDays size={25}/><strong>{normalizedAgendaSearch||categoryFilter!=='all'||priorityFilter!=='all'||statusFilter!=='all'?'Tidak ada jadwal yang cocok.':'Belum ada agenda.'}</strong><span>{normalizedAgendaSearch||categoryFilter!=='all'||priorityFilter!=='all'||statusFilter!=='all'?'Coba ubah kata kunci atau atur ulang filter.':'Hari yang lapang juga punya arti. Tambahkan rencana saat kamu siap.'}</span>{!(normalizedAgendaSearch||categoryFilter!=='all'||priorityFilter!=='all'||statusFilter!=='all')&&<button className="text-button" onClick={()=>openEditor()}>Buat jadwal pertama <ArrowRight size={15}/></button>}</div>:view==='day'?visibleItems.map(item=><article className={`agenda-item ${item.is_completed?'is-done':''} ${draggingScheduleId===item.schedule_id?'is-dragging':''} ${movingScheduleId===item.schedule_id?'is-moving':''}`} key={item.schedule_id}><button className="drag-handle" type="button" aria-label="Tekan dan geser jadwal ke tanggal lain" title="Tekan dan geser ke tanggal lain" onPointerDown={e=>{if(movingScheduleId)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);setDraggingScheduleId(item.schedule_id);setDropTargetDate(null);}}><GripVertical size={16}/></button><button className="check-button" onPointerDown={()=>{checkPointerHandledAt.current=Date.now();void toggle(item);}} onClick={()=>{if(Date.now()-checkPointerHandledAt.current>700)void toggle(item);}} aria-label={item.is_completed?"Tandai belum selesai":"Tandai selesai"} aria-pressed={item.is_completed}>{item.is_completed&&<Check size={15}/>}</button><div className="agenda-time">{item.start_time}<span>{item.duration_min} mnt</span></div><button className="agenda-main" onClick={()=>setDetailItem(item)}><strong>{item.title}</strong><span>{item.label||'Tanpa kategori'} · {item.repeat_rule==='once'?'Satu kali':item.repeat_rule==='daily'?'Setiap hari':item.repeat_rule==='weekly'?'Setiap pekan':'Setiap bulan'}</span><small className={'priority-tag priority-' + (item.priority || 'medium')}>{item.priority==='high'?'Prioritas tinggi':item.priority==='low'?'Prioritas rendah':'Prioritas sedang'}</small><small className={'activity-status status-'+activityStatus(item,clock)}>{activityStatusLabel[activityStatus(item,clock)]}</small></button><button className="more-button" onClick={()=>setDetailItem(item)}><ChevronDown size={17}/></button></article>):visibleGroups.map(group=><section className={`agenda-day-group ${dropTargetDate===group.date?'drop-target':''}`} data-drop-date={group.date} key={group.date}><div className="agenda-day-heading"><strong>{fullDate(group.date)}</strong><span>{group.items.length} agenda</span></div>{group.items.map(item=><article className={`agenda-item ${item.is_completed?'is-done':''} ${draggingScheduleId===item.schedule_id?'is-dragging':''} ${movingScheduleId===item.schedule_id?'is-moving':''}`} key={item.schedule_id}><button className="drag-handle" type="button" aria-label="Tekan dan geser jadwal ke tanggal lain" title="Tekan dan geser ke tanggal lain" onPointerDown={e=>{if(movingScheduleId)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);setDraggingScheduleId(item.schedule_id);setDropTargetDate(null);}}><GripVertical size={16}/></button><button className="check-button" onPointerDown={()=>{checkPointerHandledAt.current=Date.now();void toggle(item);}} onClick={()=>{if(Date.now()-checkPointerHandledAt.current>700)void toggle(item);}} aria-label={item.is_completed?"Tandai belum selesai":"Tandai selesai"} aria-pressed={item.is_completed}>{item.is_completed&&<Check size={15}/>}</button><div className="agenda-time">{item.start_time}<span>{item.duration_min} mnt</span></div><button className="agenda-main" onClick={()=>openEditor(item)}><strong>{item.title}</strong><span>{item.label||'Tanpa kategori'} · {item.repeat_rule==='once'?'Satu kali':item.repeat_rule==='daily'?'Setiap hari':item.repeat_rule==='weekly'?'Setiap pekan':'Setiap bulan'}</span><small className={'priority-tag priority-' + (item.priority || 'medium')}>{item.priority==='high'?'Prioritas tinggi':item.priority==='low'?'Prioritas rendah':'Prioritas sedang'}</small><small className={'activity-status status-'+activityStatus(item,clock)}>{activityStatusLabel[activityStatus(item,clock)]}</small></button><button className="more-button" onClick={()=>openEditor(item)}><ChevronDown size={17}/></button></article>)}</section>)}</div>
        </>}
        {error&&<p className="error inline-error">{error}</p>}
      </section>}
      {activeTab==='habits'&&<section className="habits-page">
        <div className="habits-intro"><div><p className="eyebrow">LANGKAH KECIL SETIAP HARI</p><h1>Bangun kebiasaan<span className="period">.</span></h1><p className="muted">Konsistensi tumbuh dari hal sederhana yang diulang.</p></div><div className="habits-mark"><Flame size={25}/></div></div>
        <div className="habit-summary"><div><span className="eyebrow">KEBIASAAN AKTIF</span><strong>{habits.length}</strong></div><div><span className="eyebrow">SELESAI HARI INI</span><strong>{habits.filter(h=>h.completedDates.includes(iso(today))).length}/{habits.length}</strong></div><div><span className="eyebrow">7 HARI TERAKHIR</span><strong>{habits.reduce((n,h)=>n+h.completedDates.filter(d=>d>=iso(new Date(today.getFullYear(),today.getMonth(),today.getDate()-6))&&d<=iso(today)).length,0)}</strong></div></div>
        <form className="habit-create" onSubmit={e=>{e.preventDefault();const title=habitTitle.trim();if(!title)return;void persistHabits([{id:crypto.randomUUID(),title,createdAt:iso(today),completedDates:[]},...habits]);setHabitTitle('');}}>
          <label htmlFor="habit-title">Kebiasaan baru</label><div><input id="habit-title" value={habitTitle} onChange={e=>setHabitTitle(e.target.value)} placeholder="Contoh: Membaca 10 menit" maxLength={70} required/><button className="primary" type="submit"><Plus size={17}/> Tambah</button></div>
        </form>
        <div className="habit-list-heading"><div><p className="eyebrow">RUTINITAS SAYA</p><h2>Daftar kebiasaan</h2></div><span>{fullDate(iso(today))}</span></div>
        {habits.length===0?<div className="habit-empty"><Flame size={27}/><strong>Mulai dari satu kebiasaan.</strong><span>Tambahkan rutinitas kecil yang ingin kamu jaga setiap hari.</span></div>:<div className="habit-list">{habits.map(habit=>{const done=habit.completedDates.includes(iso(today));let streak=0;for(let offset=0;offset<365;offset++){const d=new Date(today.getFullYear(),today.getMonth(),today.getDate()-offset);if(habit.completedDates.includes(iso(d)))streak++;else break;}return <article className={'habit-card '+(done?'habit-done':'')} key={habit.id}><button className="habit-check" type="button" onClick={()=>void persistHabits(habits.map(h=>h.id===habit.id?{...h,completedDates:done?h.completedDates.filter(d=>d!==iso(today)):[...h.completedDates,iso(today)]}:h))} aria-label={done?'Batalkan penyelesaian':'Tandai kebiasaan selesai'}>{done&&<Check size={17}/>}</button><div className="habit-card-main"><strong>{habit.title}</strong><span>{done?'Selesai hari ini':'Belum dilakukan hari ini'} · {streak} hari beruntun</span><div className="habit-week">{Array.from({length:7},(_,i)=>{const d=new Date(today.getFullYear(),today.getMonth(),today.getDate()-(6-i));const key=iso(d);return <i key={key} className={habit.completedDates.includes(key)?'filled':''} title={fullDate(key)}/>})}</div></div><button className="habit-delete" type="button" onClick={()=>{if(confirm('Hapus kebiasaan ini?'))void persistHabits(habits.filter(h=>h.id!==habit.id));}} aria-label="Hapus kebiasaan"><Trash2 size={16}/></button></article>})}</div>}
        <p className="habit-note">Data kebiasaan tersinkronisasi melalui akunmu ke server Jadwal.</p>
      </section>}
      {activeTab==='profile'&&<section className="profile-page"><div className="profile-hero"><div className="profile-avatar">{user.display_name.slice(0,1).toUpperCase()}</div><p className="eyebrow">AKUN SAYA</p><h1>{user.display_name}</h1><p className="muted">@{user.username}</p><span className="profile-role">{user.role==='admin'?'Administrator':'Pengguna'}</span></div><div className="profile-menu"><button onClick={()=>{setPasswordModal(true);setError('');}}><span><strong>Keamanan akun</strong><small>Ubah password akun</small></span><ArrowRight size={17}/></button>{user.role==='admin'&&<button onClick={()=>setShowAdmin(true)}><span><strong>Manajemen pengguna</strong><small>Kelola akun dan akses pengguna</small></span><ArrowRight size={17}/></button>}<button onClick={()=>setError('Untuk bantuan akun, hubungi admin aplikasi.')}><span><strong>Pusat bantuan</strong><small>Informasi bantuan aplikasi</small></span><CircleHelp size={17}/></button><button className="profile-logout" onClick={logout}><span><strong>Keluar</strong><small>Akhiri sesi akun ini</small></span><LogOut size={17}/></button></div></section>}
      <footer className="footer"><span>JADWAL / RUANG UNTUK YANG PENTING</span><button onClick={()=>setError('Untuk bantuan akun, hubungi admin aplikasi.')}><CircleHelp size={14}/> Bantuan</button></footer>
      <nav className={`bottom-nav${modal||detailItem?" is-suspended":""}`} aria-label="Navigasi utama" aria-hidden={Boolean(modal||detailItem)}>
        <button className={activeTab==='home'?'active':''} onClick={()=>setActiveTab('home')} aria-current={activeTab==='home'?'page':undefined}><Home size={19}/><span>Beranda</span></button>
        <button className={activeTab==='calendar'?'active':''} onClick={()=>{setActiveTab('calendar');setView('month');}} aria-current={activeTab==='calendar'?'page':undefined}><CalendarDays size={19}/><span>Kalender</span></button>
        <button className={activeTab==='agenda'?'active':''} onClick={()=>{setActiveTab('agenda');setView('day');}} aria-current={activeTab==='agenda'?'page':undefined}><ListTodo size={19}/><span>Agenda</span></button>
        <button className={activeTab==='habits'?'active':''} onClick={()=>setActiveTab('habits')} aria-current={activeTab==='habits'?'page':undefined}><Flame size={19}/><span>Kebiasaan</span></button>
        <button className={activeTab==='profile'?'active':''} onClick={()=>setActiveTab('profile')} aria-current={activeTab==='profile'?'page':undefined}><UserRound size={19}/><span>Profil</span></button>
      </nav>
    </main>}
    {detailItem&&<div className="modal-backdrop detail-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setDetailItem(null);}}><section className="detail-sheet" role="dialog" aria-modal="true" aria-labelledby="detail-title"><div className="detail-grabber"/><div className="detail-head"><div><p className="eyebrow">DETAIL AGENDA</p><h2 id="detail-title">{detailItem.title}</h2></div><button type="button" className="icon-button" onClick={()=>setDetailItem(null)} aria-label="Tutup detail"><X size={19}/></button></div><div className="detail-status"><span className={'detail-status-dot '+(activityStatus(detailItem,clock)==='completed'?'done':activityStatus(detailItem,clock)==='missed'?'missed':'pending')}/><span className={'activity-status status-'+activityStatus(detailItem,clock)}>{activityStatusLabel[activityStatus(detailItem,clock)]}</span><span className={'priority-tag priority-'+(detailItem.priority||'medium')}>{detailItem.priority==='high'?'Prioritas tinggi':detailItem.priority==='low'?'Prioritas rendah':'Prioritas sedang'}</span></div><div className="detail-info-grid"><div><span>Tanggal</span><strong>{fullDate(detailItem.date)}</strong></div><div><span>Waktu</span><strong>{detailItem.start_time}</strong></div><div><span>Durasi</span><strong>{detailItem.duration_min} menit</strong></div><div><span>Kategori</span><strong>{detailItem.label||'Tanpa kategori'}</strong></div><div><span>Pengulangan</span><strong>{detailItem.repeat_rule==='once'?'Tidak berulang':detailItem.repeat_rule==='daily'?'Setiap hari':detailItem.repeat_rule==='weekly'?'Setiap pekan':'Setiap bulan'}</strong></div><div><span>Pengingat</span><strong>{detailItem.reminder_offset==='none'?'Tidak ada':detailItem.reminder_offset==='0'?'Tepat waktu':detailItem.reminder_offset+' menit sebelumnya'}</strong></div></div><div className="detail-actions"><button type="button" className="secondary" onClick={()=>{const item=detailItem;setDetailItem(null);openEditor(item);}}>Edit jadwal</button><button type="button" className="primary" onClick={()=>{toggle(detailItem);setDetailItem(null);}}>{detailItem.is_completed?'Tandai belum selesai':'Tandai selesai'} <Check size={16}/></button></div></section></div>}
    {passwordModal&&<div className="modal-backdrop" onMouseDown={e=>{if(!user?.must_change_password&&e.target===e.currentTarget)setPasswordModal(false);}}><form className="editor" onSubmit={changePassword}><div className="editor-head"><div><p className="eyebrow">KEAMANAN AKUN</p><h2>Ganti password</h2>{user?.must_change_password&&<p className="field-hint">Untuk keamanan, ubah password sementara sebelum melanjutkan.</p>}</div>{!user?.must_change_password&&<button type="button" className="icon-button" onClick={()=>setPasswordModal(false)}><X size={19}/></button>}</div><label>Password saat ini<input type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required/></label><label>Password baru<input type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={e=>setNewPassword(e.target.value)} required/><span className="field-hint">Minimal 12 karakter.</span></label><label>Ulangi password baru<input type="password" autoComplete="new-password" minLength={12} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} required/></label>{error&&<p className="error">{error}</p>}<div className="editor-actions">{!user?.must_change_password&&<button type="button" className="secondary" onClick={()=>setPasswordModal(false)}>Batal</button>}<button className="primary" disabled={busy}>{busy?'Menyimpan…':'Perbarui password'}</button></div></form></div>}
    {modal&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setModal(false);}}><form className="editor" onSubmit={saveSchedule}><div className="editor-head"><div><p className="eyebrow">{editing?'UBAH RENCANA':'RENCANA BARU'}</p><h2>{editing?'Edit jadwal':'Apa rencanamu?'}</h2></div><button type="button" className="icon-button" onClick={()=>setModal(false)}><X size={19}/></button></div><label>Nama kegiatan<input autoFocus value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} placeholder="Contoh: Belajar bahasa" maxLength={160} required/></label><label>Kategori<input list="schedule-categories" value={draft.label} onChange={e=>setDraft({...draft,label:e.target.value})} placeholder="Pilih atau tulis kategori…"/><datalist id="schedule-categories"><option value="Pribadi"/><option value="Belajar"/><option value="Pekerjaan"/><option value="Ibadah"/><option value="Kesehatan"/><option value="Lainnya"/></datalist></label><div className="template-row"><span className="field-hint">ISI CEPAT</span>{templates.map(t=><button type="button" key={t.title} onClick={()=>setDraft({...draft,...t})}>{t.title}</button>)}</div><div className="form-grid"><label>Tanggal<input type="date" value={draft.date} onChange={e=>setDraft({...draft,date:e.target.value})} required/></label><label>Mulai<input type="time" value={draft.start_time} onChange={e=>setDraft({...draft,start_time:e.target.value})} required/></label><label>Durasi (menit)<input type="number" min="1" max="1440" value={draft.duration_min} onChange={e=>setDraft({...draft,duration_min:Number(e.target.value)})} required/></label><label>Pengulangan<select value={draft.repeat_rule} onChange={e=>setDraft({...draft,repeat_rule:e.target.value as Draft['repeat_rule']})}><option value="once">Tidak berulang</option><option value="daily">Setiap hari</option><option value="weekly">Setiap pekan</option><option value="monthly">Setiap bulan</option></select></label></div><label>Prioritas<select value={draft.priority} onChange={e=>setDraft({...draft,priority:e.target.value as Schedule['priority']})}><option value="low">Rendah</option><option value="medium">Sedang</option><option value="high">Tinggi</option></select></label><label>Pengingat<select value={draft.reminder_offset} onChange={e=>setDraft({...draft,reminder_offset:e.target.value})}><option value="none">Tidak ada</option><option value="0">Tepat waktu</option><option value="5">5 menit sebelumnya</option><option value="15">15 menit sebelumnya</option></select></label>{error&&<p className="error">{error}</p>}<div className="editor-actions">{editing&&<button type="button" className="delete-button" onClick={remove}><Trash2 size={16}/> Hapus</button>}<button type="button" className="secondary" onClick={()=>setModal(false)}>Batal</button><button className="primary" disabled={busy}>{busy?'Menyimpan…':'Simpan jadwal'}</button></div></form></div>}
  </div>;
}
export default App;