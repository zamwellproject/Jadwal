/**
 * Jadwal API — Google Apps Script Web App
 *
 * Spreadsheet is configured directly below in CONFIG.SPREADSHEET_ID.
 *
 * Run setupDatabase() once. Bootstrap the single primary admin with a dedicated
 * Users row (role=admin, status=pending_setup) and one-time Script Property.
 * Ordinary users are created only through the authenticated admin panel.
 * Deploy as a Web App (execute as deployment owner).
 */

const CONFIG = Object.freeze({
  SPREADSHEET_ID: '119k30T3wnKelcEi5jH4wyvxdVT0EZIBIMc0hfBYHhxk',
  USERS_SHEET: 'Users',
  SCHEDULES_SHEET: 'Schedules',
  PUSH_SHEET: 'PushSubscriptions',
  PUSH_LOG_SHEET: 'PushLog',
  HABITS_SHEET: 'Habits',
  SESSION_TTL_SECONDS: 60 * 60 * 24 * 14,
  TOKEN_ISSUER: 'jadwal-api',
  USERS_HEADERS: ['user_id', 'username', 'password_hash', 'display_name', 'status', 'password_temp', 'role', 'created_at', 'updated_at', 'must_change_password', 'session_version'],
  SCHEDULES_HEADERS: [
    'schedule_id', 'user_id', 'title', 'label', 'date', 'start_time',
    'duration_min', 'is_completed', 'repeat_rule', 'reminder_offset', 'priority'
  ],
  REPEAT_RULES: ['once', 'daily', 'weekly', 'monthly'],
  REMINDER_OFFSETS: ['0', '5', '15', 'none']
});

function doGet() {
  return json_({ ok: true, service: 'jadwal-api', version: 1 });
}

function doPost(e) {
  try {
    const body = parseBody_(e);
    const action = String(body.action || '');
    let result;

    if (action === 'auth.bootstrapAdmin') {
      result = bootstrapAdmin_(body);
    } else if (action === 'auth.login') {
      result = login_(body);
    } else if (action === 'auth.me') {
      result = { user: requireSession_(body.token) };
    } else if (action === 'auth.logout') {
      const user = requireSession_(body.token);
      revokeSessions_(user.user_id);
      result = { logged_out: true };
    } else {
      const user = requireSession_(body.token);
      if (user.must_change_password && action !== 'auth.changePassword') throw apiError_('PASSWORD_CHANGE_REQUIRED','Ganti password sementara sebelum menggunakan aplikasi.');
      switch (action) {
        case 'auth.changePassword':
          result = changePassword_(user.user_id, body.current_password, body.new_password);
          break;
        case 'admin.users.list':
          requireAdmin_(user); result = { users: adminListUsers_() }; break;
        case 'admin.users.create':
          requireAdmin_(user); result = { user: adminCreateUser_(body.username, body.password, body.display_name) }; break;
        case 'admin.users.setStatus':
          requireAdmin_(user); result = { updated: adminSetUserStatus_(body.user_id, body.status) }; break;
        case 'admin.users.resetPassword':
          requireAdmin_(user); result = { updated: adminResetPassword_(body.user_id, body.password) }; break;
        case 'notifications.register':
          result = { registered: registerPushSubscription_(user.user_id, body.fcm_token, body.device_label) }; break;
        case 'notifications.unregister':
          result = { removed: removePushSubscription_(user.user_id, body.fcm_token) }; break;
        case 'habits.list': result = { habits: listHabits_(user.user_id) }; break;
        case 'habits.save': result = { habits: saveHabits_(user.user_id, body.habits || []) }; break;
        case 'schedules.list':
          result = { schedules: listSchedules_(user.user_id, body) };
          break;
        case 'schedules.create':
          result = { schedule: createSchedule_(user.user_id, body.schedule || {}) };
          break;
        case 'schedules.update':
          result = { schedule: updateSchedule_(user.user_id, body.schedule_id, body.schedule || {}) };
          break;
        case 'schedules.complete':
          result = { schedule: setScheduleCompleted_(user.user_id, body.schedule_id, body.is_completed) };
          break;
        case 'schedules.delete':
          result = { deleted: deleteSchedule_(user.user_id, body.schedule_id) };
          break;
        default:
          throw apiError_('UNKNOWN_ACTION', 'Action tidak dikenal.');
      }
    }

    return json_({ ok: true, data: result });
  } catch (err) {
    const known = err && err.apiCode;
    console.error(err && err.stack ? err.stack : err);
    return json_({
      ok: false,
      error: {
        code: known || 'INTERNAL_ERROR',
        message: known ? err.message : 'Terjadi kesalahan pada server.'
      }
    });
  }
}

/** Create required tabs and headers. Safe to run again. */
function setupDatabase() {
  const ss = spreadsheet_();
  ensureSheet_(ss, CONFIG.USERS_SHEET, CONFIG.USERS_HEADERS);
  ensureSheet_(ss, CONFIG.SCHEDULES_SHEET, CONFIG.SCHEDULES_HEADERS);
  ensureSheet_(ss, CONFIG.PUSH_SHEET, ['user_id','fcm_token','device_label','updated_at']);
  ensureSheet_(ss, CONFIG.PUSH_LOG_SHEET, ['user_id','schedule_id','occurrence_key','sent_at']);
  ensureSheet_(ss, CONFIG.HABITS_SHEET, ['habit_id','user_id','title','created_at','completed_dates','updated_at']);
  ensureProperty_('SESSION_SIGNING_SECRET', Utilities.getUuid() + Utilities.getUuid());
  console.log('Jadwal database siap: ' + ss.getUrl());
}

/**
 * One-time admin bootstrap and authenticated admin account management.
 */
function bootstrapAdmin_(body) {
  const props=PropertiesService.getScriptProperties(), code=String(body.activation_code||'');
  const expected=props.getProperty('ADMIN_BOOTSTRAP_CODE');
  if(!expected || expected.length<24 || !constantTimeEqual_(code,expected)) throw apiError_('INVALID_ACTIVATION','Kode aktivasi tidak valid.');
  const password=String(body.password||''); validatePassword_(password);
  const lock=LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh=sheet_(CONFIG.USERS_SHEET), rows=readRows_(sh);
    const admins=rows.filter(r=>String(r.role)==='admin');
    if(admins.some(r=>String(r.status)==='active')) throw apiError_('BOOTSTRAP_CLOSED','Admin utama sudah aktif.');
    if(admins.length!==1 || String(admins[0].status)!=='pending_setup') throw apiError_('BOOTSTRAP_NOT_READY','Harus ada tepat satu baris admin berstatus pending_setup dan tidak ada baris admin lain.');
    const row=admins[0];
    if(!normalizeUsername_(row.username) || !String(row.display_name||'').trim()) throw apiError_('BOOTSTRAP_NOT_READY','Username dan display_name pada baris admin wajib diisi.');
    if(rows.some(r=>r!==row && normalizeUsername_(r.username)===normalizeUsername_(row.username))) throw apiError_('USERNAME_TAKEN','Username admin sudah digunakan baris lain.');
    const rowNum=rows.indexOf(row)+2, h=sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0];
    const put=(k,v)=>sh.getRange(rowNum,h.indexOf(k)+1).setValue(v);
    put('user_id',row.user_id||Utilities.getUuid()); put('password_hash',passwordHash_(password));
    put('status','active'); put('created_at',row.created_at||new Date()); put('updated_at',new Date()); put('session_version',0);
    props.deleteProperty('ADMIN_BOOTSTRAP_CODE');
    return {admin_activated:true,username:String(row.username)};
  } finally {lock.releaseLock();}
}
function adminCreateUser_(username,password,displayName) {
  const clean=normalizeUsername_(username); validatePassword_(String(password||''));
  if(!/^[a-z0-9._-]{3,40}$/.test(clean)) throw apiError_('VALIDATION_ERROR','Username harus 3–40 karakter (huruf, angka, titik, _ atau -).');
  if(!String(displayName||'').trim()) throw apiError_('VALIDATION_ERROR','Nama tampilan wajib diisi.');
  const lock=LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh=sheet_(CONFIG.USERS_SHEET), rows=readRows_(sh);
    if(rows.some(r=>normalizeUsername_(r.username)===clean)) throw apiError_('USERNAME_TAKEN','Username sudah digunakan.');
    const h=sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0];
    const obj={user_id:Utilities.getUuid(),username:clean,password_hash:passwordHash_(String(password)),display_name:String(displayName).trim(),status:'active',password_temp:'',role:'user',created_at:new Date(),updated_at:new Date(),must_change_password:true,session_version:0};
    sh.appendRow(h.map(k=>Object.prototype.hasOwnProperty.call(obj,k)?obj[k]:''));
    return {user_id:obj.user_id,username:clean,display_name:obj.display_name,status:obj.status,role:obj.role};
  } finally {lock.releaseLock();}
}
function adminListUsers_() {
  return readRows_(sheet_(CONFIG.USERS_SHEET)).map(r=>({user_id:String(r.user_id||''),username:String(r.username||''),display_name:String(r.display_name||''),status:String(r.status||''),role:String(r.role||'user'),created_at:r.created_at||null}));
}
function adminSetUserStatus_(userId,status) {
  if(!['active','inactive'].includes(status)) throw apiError_('VALIDATION_ERROR','Status tidak valid.');
  const sh=sheet_(CONFIG.USERS_SHEET),d=sh.getDataRange().getValues(),h=d[0],id=h.indexOf('user_id'),role=h.indexOf('role'),st=h.indexOf('status'),ver=h.indexOf('session_version'),upd=h.indexOf('updated_at');
  const i=d.findIndex((r,n)=>n>0&&String(r[id])===String(userId));
  if(i<1) throw apiError_('NOT_FOUND','Pengguna tidak ditemukan.');
  if(String(d[i][role])==='admin') throw apiError_('FORBIDDEN','Admin utama tidak dapat diubah dari panel pengguna.');
  sh.getRange(i+1,st+1).setValue(status); if(ver>=0) sh.getRange(i+1,ver+1).setValue(Number(d[i][ver]||0)+1); if(upd>=0) sh.getRange(i+1,upd+1).setValue(new Date());
  return true;
}
function adminResetPassword_(userId,password) {
  validatePassword_(String(password||''));
  const sh=sheet_(CONFIG.USERS_SHEET),d=sh.getDataRange().getValues(),h=d[0],id=h.indexOf('user_id'),role=h.indexOf('role'),hash=h.indexOf('password_hash'),must=h.indexOf('must_change_password'),ver=h.indexOf('session_version'),upd=h.indexOf('updated_at');
  const i=d.findIndex((r,n)=>n>0&&String(r[id])===String(userId));
  if(i<1) throw apiError_('NOT_FOUND','Pengguna tidak ditemukan.');
  if(String(d[i][role])==='admin') throw apiError_('FORBIDDEN','Reset admin utama tidak tersedia dari panel pengguna.');
  sh.getRange(i+1,hash+1).setValue(passwordHash_(String(password))); if(must>=0) sh.getRange(i+1,must+1).setValue(true); if(ver>=0) sh.getRange(i+1,ver+1).setValue(Number(d[i][ver]||0)+1); if(upd>=0) sh.getRange(i+1,upd+1).setValue(new Date());
  return true;
}
function requireAdmin_(user) { if(!user||user.role!=='admin') throw apiError_('FORBIDDEN','Akses khusus admin.'); }
function revokeSessions_(userId) {
  const sh=sheet_(CONFIG.USERS_SHEET),d=sh.getDataRange().getValues(),h=d[0],id=h.indexOf('user_id'),ver=h.indexOf('session_version');
  const i=d.findIndex((r,n)=>n>0&&String(r[id])===String(userId)); if(i>0) sh.getRange(i+1,ver+1).setValue(Number(d[i][ver]||0)+1);
}
function adminCreateUser() { throw new Error('Gunakan panel admin Jadwal untuk membuat akun pengguna.'); }
function onEdit(e) {
  if(!e||!e.range) return;
  const sh=e.range.getSheet(); if(sh.getName()!==CONFIG.USERS_SHEET) return;
  const h=sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0],idx=h.indexOf('password_temp');
  if(idx>=0&&e.range.getColumn()===idx+1&&e.range.getRow()>1) sh.getParent().toast('password_temp tidak digunakan. Buat akun melalui panel admin Jadwal.','Jadwal',8);
}

function changePassword_(userId, currentPassword, newPassword) {
  validatePassword_(String(newPassword || ''));
  const sheet = sheet_(CONFIG.USERS_SHEET);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('user_id');
  const hashIdx = headers.indexOf('password_hash');
  const rowIndex = data.findIndex((row, i) => i > 0 && String(row[idIdx]) === userId);
  if (rowIndex < 1 || !verifyPassword_(String(currentPassword || ''), data[rowIndex][hashIdx])) throw apiError_('INVALID_CREDENTIALS', 'Password saat ini salah.');
  sheet.getRange(rowIndex + 1, hashIdx + 1).setValue(passwordHash_(String(newPassword)));
  const h=data[0], vi=h.indexOf('session_version'), ui=h.indexOf('updated_at'), mi=h.indexOf('must_change_password');
  if(vi>=0) sheet.getRange(rowIndex+1,vi+1).setValue(Number(data[rowIndex][vi]||0)+1);
  if(ui>=0) sheet.getRange(rowIndex+1,ui+1).setValue(new Date());
  if(mi>=0) sheet.getRange(rowIndex+1,mi+1).setValue(false);
  return { password_changed: true, re_login_required: true };
}

function login_(body) {
  const username = normalizeUsername_(body.username);
  const password = String(body.password || '');
  if (!username || !password) throw apiError_('INVALID_CREDENTIALS', 'Username atau password salah.');

  const rows = readRows_(sheet_(CONFIG.USERS_SHEET));
  const account = rows.find(row => normalizeUsername_(row.username) === username);
  // Do not disclose whether username exists or account is inactive.
  if (!account || account.status !== 'active' || !verifyPassword_(password, account.password_hash)) {
    throw apiError_('INVALID_CREDENTIALS', 'Username atau password salah.');
  }

  const user = {
    user_id: String(account.user_id),
    username: String(account.username),
    display_name: String(account.display_name),
    role: String(account.role || 'user'),
    must_change_password: account.must_change_password === true || String(account.must_change_password) === 'true'
  };
  const now = Math.floor(Date.now() / 1000);
  const token = signToken_({
    iss: CONFIG.TOKEN_ISSUER,
    sub: user.user_id,
    username: user.username,
    iat: now,
    exp: now + CONFIG.SESSION_TTL_SECONDS,
    ver: Number(account.session_version || 0)
  });
  return { token: token, expires_at: now + CONFIG.SESSION_TTL_SECONDS, user: user };
}

function requireSession_(token) {
  const claims = verifyToken_(String(token || ''));
  const rows = readRows_(sheet_(CONFIG.USERS_SHEET));
  const account = rows.find(row => String(row.user_id) === claims.sub);
  if (!account || account.status !== 'active' || Number(account.session_version || 0) !== Number(claims.ver || 0)) {
    throw apiError_('UNAUTHORIZED', 'Sesi tidak valid atau akun tidak aktif.');
  }
  return {
    user_id: String(account.user_id),
    username: String(account.username),
    display_name: String(account.display_name),
    role: String(account.role || 'user'),
    must_change_password: account.must_change_password === true || String(account.must_change_password) === 'true'
  };
}

function listHabits_(userId) {
  return readRows_(sheet_(CONFIG.HABITS_SHEET)).filter(r=>String(r.user_id)===String(userId)).map(r=>({
    habit_id:String(r.habit_id||''), title:String(r.title||''),
    created_at:r.created_at?new Date(r.created_at).toISOString():'',
    completed_dates:parseHabitDates_(r.completed_dates)
  }));
}
function saveHabits_(userId,input) {
  if(!Array.isArray(input)||input.length>100) throw apiError_('VALIDATION_ERROR','Daftar kebiasaan tidak valid (maksimal 100).');
  const clean=input.map(item=>{
    const title=String(item.title||'').trim(), dates=Array.isArray(item.completed_dates)?item.completed_dates:[];
    if(!title||title.length>70) throw apiError_('VALIDATION_ERROR','Nama kebiasaan wajib diisi dan maksimal 70 karakter.');
    if(dates.length>5000||dates.some(d=>!/^\\d{4}-\\d{2}-\\d{2}$/.test(String(d)))) throw apiError_('VALIDATION_ERROR','Riwayat tanggal tidak valid.');
    return {habit_id:String(item.habit_id||Utilities.getUuid()),title,completed_dates:Array.from(new Set(dates.map(String))).sort()};
  });
  const lock=LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh=sheet_(CONFIG.HABITS_SHEET), rows=readRows_(sh), headers=sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0];
    const keep=rows.filter(r=>String(r.user_id)!==String(userId)).map(r=>headers.map(k=>r[k]===undefined?'':r[k]));
    const now=new Date();
    clean.forEach(h=>keep.push(headers.map(k=>({habit_id:h.habit_id,user_id:userId,title:h.title,created_at:now,completed_dates:JSON.stringify(h.completed_dates),updated_at:now})[k]??'')));
    if(sh.getLastRow()>1) sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).clearContent();
    if(keep.length) sh.getRange(2,1,keep.length,headers.length).setValues(keep);
    return clean.map(h=>({habit_id:h.habit_id,title:h.title,created_at:now.toISOString(),completed_dates:h.completed_dates}));
  } finally {lock.releaseLock();}
}
function parseHabitDates_(value) {
  try {const parsed=JSON.parse(String(value||'[]'));return Array.isArray(parsed)?parsed.map(String):[];} catch(_){return [];}
}

function listSchedules_(userId, filters) {
  const from = filters.from ? validDate_(filters.from) : null;
  const to = filters.to ? validDate_(filters.to) : null;
  // Normalize spreadsheet Date cells before filtering: String(Date) is not YYYY-MM-DD.
  return readRows_(sheet_(CONFIG.SCHEDULES_SHEET))
    .map(normalizeSchedule_)
    .filter(row => row.user_id === userId)
    .filter(row => !from || row.date >= from)
    .filter(row => !to || row.date <= to)
    .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
}

function createSchedule_(userId, input) {
  const item = validateSchedule_(input, false);
  const id = Utilities.getUuid();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_(CONFIG.SCHEDULES_SHEET).appendRow(scheduleToRow_({
      schedule_id: id, user_id: userId, is_completed: false, ...item
    }));
  } finally {
    lock.releaseLock();
  }
  return { schedule_id: id, user_id: userId, is_completed: false, ...item };
}

function updateSchedule_(userId, scheduleId, patch) {
  if (!scheduleId) throw apiError_('VALIDATION_ERROR', 'schedule_id wajib diisi.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = sheet_(CONFIG.SCHEDULES_SHEET);
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const idIdx = headers.indexOf('schedule_id');
    const userIdx = headers.indexOf('user_id');
    const rowIndex = data.findIndex((row, i) => i > 0 &&
      String(row[idIdx]) === String(scheduleId) && String(row[userIdx]) === userId);
    if (rowIndex < 1) throw apiError_('NOT_FOUND', 'Jadwal tidak ditemukan.');
    // Convert any Sheets Date cells to API strings before merging a partial update.
    const current = normalizeSchedule_(rowToObject_(headers, data[rowIndex]));
    const merged = validateSchedule_(Object.assign({}, current, patch), true);
    const next = Object.assign({}, current, merged);
    sheet.getRange(rowIndex + 1, 1, 1, headers.length).setValues([scheduleToRow_(next)]);
    return normalizeSchedule_(next);
  } finally {
    lock.releaseLock();
  }
}

function setScheduleCompleted_(userId, scheduleId, completed) {
  if (typeof completed !== 'boolean') throw apiError_('VALIDATION_ERROR', 'is_completed harus boolean.');
  const sheet = sheet_(CONFIG.SCHEDULES_SHEET);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('schedule_id');
  const userIdx = headers.indexOf('user_id');
  const completedIdx = headers.indexOf('is_completed');
  const rowIndex = data.findIndex((row, i) => i > 0 &&
    String(row[idIdx]) === String(scheduleId) && String(row[userIdx]) === userId);
  if (rowIndex < 1) throw apiError_('NOT_FOUND', 'Jadwal tidak ditemukan.');
  sheet.getRange(rowIndex + 1, completedIdx + 1).setValue(completed);
  const obj = rowToObject_(headers, data[rowIndex]);
  obj.is_completed = completed;
  return normalizeSchedule_(obj);
}

function deleteSchedule_(userId, scheduleId) {
  if (!scheduleId) throw apiError_('VALIDATION_ERROR', 'schedule_id wajib diisi.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = sheet_(CONFIG.SCHEDULES_SHEET);
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const idIdx = headers.indexOf('schedule_id');
    const userIdx = headers.indexOf('user_id');
    const rowIndex = data.findIndex((row, i) => i > 0 &&
      String(row[idIdx]) === String(scheduleId) && String(row[userIdx]) === userId);
    if (rowIndex < 1) throw apiError_('NOT_FOUND', 'Jadwal tidak ditemukan.');
    sheet.deleteRow(rowIndex + 1);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function validateSchedule_(input, partial) {
  const result = {};
  const fields = ['title', 'label', 'date', 'start_time', 'duration_min', 'repeat_rule', 'reminder_offset', 'priority'];
  fields.forEach(key => {
    if (partial && !Object.prototype.hasOwnProperty.call(input, key)) return;
    result[key] = input[key];
  });

  if (!partial || Object.prototype.hasOwnProperty.call(result, 'title')) {
    result.title = String(result.title || '').trim();
    if (!result.title || result.title.length > 160) throw apiError_('VALIDATION_ERROR', 'Judul wajib diisi (maksimal 160 karakter).');
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'label')) {
    result.label = String(result.label || '').trim().slice(0, 60);
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'date')) result.date = validDate_(result.date);
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'start_time')) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(result.start_time || ''))) {
      throw apiError_('VALIDATION_ERROR', 'start_time harus berformat HH:mm.');
    }
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'duration_min')) {
    const duration = Number(result.duration_min);
    if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
      throw apiError_('VALIDATION_ERROR', 'Durasi harus 1–1440 menit.');
    }
    result.duration_min = duration;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'repeat_rule')) {
    if (!CONFIG.REPEAT_RULES.includes(String(result.repeat_rule))) {
      throw apiError_('VALIDATION_ERROR', 'repeat_rule tidak valid.');
    }
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'reminder_offset')) {
    result.reminder_offset = String(result.reminder_offset);
    if (!CONFIG.REMINDER_OFFSETS.includes(result.reminder_offset)) {
      throw apiError_('VALIDATION_ERROR', 'reminder_offset tidak valid.');
    }
  }
  if (!partial || Object.prototype.hasOwnProperty.call(result, 'priority')) {
    result.priority = String(result.priority || 'medium');
    if (!['low', 'medium', 'high'].includes(result.priority)) {
      throw apiError_('VALIDATION_ERROR', 'priority tidak valid.');
    }
  }
  return result;
}

function scheduleToRow_(item) {
  return [
    item.schedule_id, item.user_id, item.title, item.label || '', item.date,
    item.start_time, Number(item.duration_min), Boolean(item.is_completed),
    item.repeat_rule, String(item.reminder_offset), String(item.priority || 'medium')
  ];
}

function normalizeSchedule_(row) {
  return {
    schedule_id: String(row.schedule_id),
    user_id: String(row.user_id),
    title: String(row.title),
    label: String(row.label || ''),
    date: normalizeDateCell_(row.date),
    start_time: normalizeTimeCell_(row.start_time),
    duration_min: Number(row.duration_min),
    is_completed: row.is_completed === true || String(row.is_completed) === 'true',
    repeat_rule: String(row.repeat_rule),
    reminder_offset: String(row.reminder_offset),
    priority: String(row.priority || 'medium')
  };
}

function validDate_(value) {
  const date = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw apiError_('VALIDATION_ERROR', 'Tanggal harus berformat YYYY-MM-DD.');
  const parsed = new Date(date + 'T00:00:00Z');
  if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw apiError_('VALIDATION_ERROR', 'Tanggal tidak valid.');
  }
  return date;
}

function normalizeDateCell_(value) {
  // Google Sheets returns date-formatted cells as Date objects at the spreadsheet timezone.
  // Formatting them as UTC can shift the calendar date (e.g. 14 Dec becomes 13 Dec in UTC+7).
  if (value instanceof Date) {
    return Utilities.formatDate(value, spreadsheet_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return String(value);
}

function normalizeTimeCell_(value) {
  // A time-formatted Sheets cell is also returned as a Date based on 30 Dec 1899.
  // Return only HH:mm so the frontend never receives the 1899 date portion.
  if (value instanceof Date) {
    return Utilities.formatDate(value, spreadsheet_().getSpreadsheetTimeZone(), 'HH:mm');
  }
  return String(value);
}

function passwordHash_(password) {
  const salt = Utilities.getUuid().replace(/-/g, '');
  return salt + ':' + bytesToHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, salt + String(password), Utilities.Charset.UTF_8
  ));
}

function verifyPassword_(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const expected = bytesToHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, parts[0] + String(password), Utilities.Charset.UTF_8
  ));
  return constantTimeEqual_(expected, parts[1]);
}

function signToken_(claims) {
  const payload = base64Url_(JSON.stringify(claims));
  const signature = Utilities.computeHmacSha256Signature(payload, signingSecret_());
  return payload + '.' + base64UrlBytes_(signature);
}

function verifyToken_(token) {
  const parts = token.split('.');
  if (parts.length !== 2) throw apiError_('UNAUTHORIZED', 'Sesi tidak valid.');
  const expected = base64UrlBytes_(Utilities.computeHmacSha256Signature(parts[0], signingSecret_()));
  if (!constantTimeEqual_(expected, parts[1])) throw apiError_('UNAUTHORIZED', 'Sesi tidak valid.');
  let claims;
  try {
    claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  } catch (_) {
    throw apiError_('UNAUTHORIZED', 'Sesi tidak valid.');
  }
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== CONFIG.TOKEN_ISSUER || !claims.sub || !claims.exp || claims.exp <= now) {
    throw apiError_('UNAUTHORIZED', 'Sesi kedaluwarsa atau tidak valid.');
  }
  return claims;
}

function signingSecret_() {
  const secret = PropertiesService.getScriptProperties().getProperty('SESSION_SIGNING_SECRET');
  if (!secret) throw new Error('Jalankan setupDatabase() terlebih dahulu.');
  return secret;
}

function base64Url_(text) {
  return Utilities.base64EncodeWebSafe(text, Utilities.Charset.UTF_8).replace(/=+$/, '');
}
function base64UrlBytes_(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}
function bytesToHex_(bytes) {
  return bytes.map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}
function constantTimeEqual_(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function parseBody_(e) {
  if (!e || !e.postData || !e.postData.contents) throw apiError_('BAD_REQUEST', 'Body JSON wajib diisi.');
  try { return JSON.parse(e.postData.contents); }
  catch (_) { throw apiError_('BAD_REQUEST', 'Format JSON tidak valid.'); }
}

function spreadsheet_() {
  if (!CONFIG.SPREADSHEET_ID) throw new Error('CONFIG.SPREADSHEET_ID belum diatur di Code.gs.');
  return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
}
function sheet_(name) {
  const sheet = spreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('Tab ' + name + ' belum tersedia. Jalankan setupDatabase().');
  return sheet;
}
function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  else {
    const existing = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const missing = headers.filter(header => existing.indexOf(header) < 0);
    if (missing.length) sheet.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
  }
  sheet.setFrozenRows(1);
}
function ensureProperty_(key, value) {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(key)) props.setProperty(key, value);
}
function readRows_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values.shift();
  return values.filter(row => row.some(cell => cell !== '')).map(row => rowToObject_(headers, row));
}
function rowToObject_(headers, row) {
  return headers.reduce((obj, key, i) => { obj[key] = row[i]; return obj; }, {});
}
function normalizeUsername_(value) {
  return String(value || '').trim().toLowerCase();
}
function validatePassword_(password) {
  if (typeof password !== 'string' || password.length < 12) {
    throw apiError_('VALIDATION_ERROR','Password minimal 12 karakter.');
  }
}
function apiError_(code, message) {
  const err = new Error(message);
  err.apiCode = code;
  return err;
}
function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}


/* Firebase Cloud Messaging: device registration and scheduled reminders. */
function registerPushSubscription_(userId, token, deviceLabel) {
  const fcmToken = String(token || '').trim();
  if (fcmToken.length < 40 || fcmToken.length > 4096) throw apiError_('VALIDATION_ERROR','Token perangkat tidak valid.');
  const sh = sheet_(CONFIG.PUSH_SHEET);
  const data = sh.getDataRange().getValues();
  const headers = data[0];
  const tokenCol = headers.indexOf('fcm_token');
  const row = data.findIndex((r,i)=>i>0 && String(r[tokenCol])===fcmToken);
  const values = [userId, fcmToken, String(deviceLabel||'').slice(0,180), new Date()];
  if (row > 0) sh.getRange(row+1,1,1,values.length).setValues([values]);
  else sh.appendRow(values);
  return true;
}

function removePushSubscription_(userId, token) {
  const sh=sheet_(CONFIG.PUSH_SHEET), data=sh.getDataRange().getValues(), h=data[0];
  const u=h.indexOf('user_id'), t=h.indexOf('fcm_token');
  for(let i=data.length-1;i>0;i--) if(String(data[i][u])===String(userId) && String(data[i][t])===String(token)) sh.deleteRow(i+1);
  return true;
}

/** Run once after adding FCM service-account Script Properties. */
function installReminderTrigger() {
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='sendDuePushReminders').forEach(t=>ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendDuePushReminders').timeBased().everyMinutes(1).create();
  console.log('Trigger pengingat FCM dipasang.');
}

/** Runs every minute and sends due reminders to each user's registered devices. */
function sendDuePushReminders() {
  const props=PropertiesService.getScriptProperties();
  if(!props.getProperty('FCM_SERVICE_ACCOUNT_EMAIL') || !props.getProperty('FCM_PRIVATE_KEY') || !props.getProperty('FCM_PROJECT_ID')) {
    console.log('FCM belum dikonfigurasi: isi FCM_SERVICE_ACCOUNT_EMAIL, FCM_PRIVATE_KEY, dan FCM_PROJECT_ID.');
    return;
  }
  const tz=spreadsheet_().getSpreadsheetTimeZone();
  const local=Utilities.formatDate(new Date(),tz,'yyyy-MM-dd|HH:mm').split('|');
  const p=local[0].split('-').map(Number), tm=local[1].split(':').map(Number);
  const nowStamp=Date.UTC(p[0],p[1]-1,p[2],tm[0],tm[1]);
  const schedules=readRows_(sheet_(CONFIG.SCHEDULES_SHEET)).map(normalizeSchedule_);
  const subscriptions=readRows_(sheet_(CONFIG.PUSH_SHEET));
  if(!subscriptions.length) return;
  const logSheet=sheet_(CONFIG.PUSH_LOG_SHEET), logData=logSheet.getDataRange().getValues(), logHeaders=logData[0];
  const logged=new Set(logData.slice(1).map(r=>String(r[logHeaders.indexOf('occurrence_key')])));
  const today=local[0], todayParts=today.split('-').map(Number);
  let accessToken=null;
  schedules.forEach(item=>{
    if(item.is_completed || item.reminder_offset==='none') return;
    if(!isScheduleOccurrenceToday_(item,today,todayParts)) return;
    const time=item.start_time.split(':').map(Number);
    const startStamp=Date.UTC(todayParts[0],todayParts[1]-1,todayParts[2],time[0],time[1]);
    const reminderStamp=startStamp-Number(item.reminder_offset||0)*60000;
    const elapsed=nowStamp-reminderStamp;
    if(elapsed<0 || elapsed>120000) return;
    const occurrenceKey=item.schedule_id+'|'+today+'|'+item.start_time;
    if(logged.has(occurrenceKey)) return;
    const targets=subscriptions.filter(s=>String(s.user_id)===item.user_id);
    if(!targets.length) return;
    if(!accessToken) accessToken=getFcmAccessToken_();
    let sent=false;
    targets.forEach(target=>{
      const ok=sendFcmMessage_(accessToken,String(target.fcm_token),{
        title:'Pengingat Jadwal',
        body:item.title+' · '+item.start_time+(item.label?' · '+item.label:''),
        tag:occurrenceKey,
        url:'/Jadwal/'
      });
      if(ok) sent=true;
    });
    if(sent) {
      logSheet.appendRow([item.user_id,item.schedule_id,occurrenceKey,new Date()]);
      logged.add(occurrenceKey);
    }
  });
}

function isScheduleOccurrenceToday_(item,today,todayParts) {
  if(item.date>today) return false;
  const base=item.date.split('-').map(Number);
  const baseUtc=Date.UTC(base[0],base[1]-1,base[2]);
  const todayUtc=Date.UTC(todayParts[0],todayParts[1]-1,todayParts[2]);
  const days=Math.floor((todayUtc-baseUtc)/86400000);
  if(days<0) return false;
  if(item.repeat_rule==='once') return days===0;
  if(item.repeat_rule==='daily') return true;
  if(item.repeat_rule==='weekly') return days%7===0;
  if(item.repeat_rule==='monthly') return base[2]===todayParts[2];
  return false;
}

function getFcmAccessToken_() {
  const cache=CacheService.getScriptCache(), cached=cache.get('FCM_ACCESS_TOKEN');
  if(cached) return cached;
  const props=PropertiesService.getScriptProperties();
  const email=props.getProperty('FCM_SERVICE_ACCOUNT_EMAIL');
  const privateKey=String(props.getProperty('FCM_PRIVATE_KEY')||'').replace(/\\n/g,'\n');
  const now=Math.floor(Date.now()/1000);
  const header=base64Url_(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const claim=base64Url_(JSON.stringify({
    iss:email,
    scope:'https://www.googleapis.com/auth/firebase.messaging',
    aud:'https://oauth2.googleapis.com/token',
    iat:now,
    exp:now+3600
  }));
  const unsigned=header+'.'+claim;
  const signature=Utilities.computeRsaSha256Signature(unsigned,privateKey);
  const assertion=unsigned+'.'+base64UrlBytes_(signature);
  const response=UrlFetchApp.fetch('https://oauth2.googleapis.com/token',{
    method:'post',
    payload:{grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion},
    muteHttpExceptions:true
  });
  const status=response.getResponseCode(), body=JSON.parse(response.getContentText()||'{}');
  if(status<200||status>=300||!body.access_token) throw new Error('FCM OAuth gagal ('+status+'): '+(body.error_description||body.error||'unknown'));
  cache.put('FCM_ACCESS_TOKEN',body.access_token,Math.min(3300,Number(body.expires_in||3600)-60));
  return body.access_token;
}

function sendFcmMessage_(accessToken, fcmToken, notification) {
  const projectId=PropertiesService.getScriptProperties().getProperty('FCM_PROJECT_ID');
  const response=UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(projectId)+'/messages:send',{
    method:'post',
    contentType:'application/json',
    headers:{Authorization:'Bearer '+accessToken},
    payload:JSON.stringify({message:{
      token:fcmToken,
      data:{
        title:notification.title,
        body:notification.body,
        tag:notification.tag,
        url:notification.url
      }
    }}),
    muteHttpExceptions:true
  });
  const status=response.getResponseCode();
  if(status>=200&&status<300) return true;
  const textBody=response.getContentText();
  if(status===404 || textBody.indexOf('UNREGISTERED')>=0) removeInvalidFcmToken_(fcmToken);
  console.error('FCM send failed ('+status+'): '+textBody.slice(0,500));
  return false;
}

function removeInvalidFcmToken_(token) {
  const sh=sheet_(CONFIG.PUSH_SHEET), data=sh.getDataRange().getValues(), h=data[0], col=h.indexOf('fcm_token');
  for(let i=data.length-1;i>0;i--) if(String(data[i][col])===String(token)) sh.deleteRow(i+1);
}
