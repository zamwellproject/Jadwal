/**
 * Jadwal API — Google Apps Script Web App
 *
 * Required Script Property:
 *   SPREADSHEET_ID = ID of the Google Spreadsheet used by this deployment
 *
 * Run setupDatabase() once, then provision accounts with adminCreateUser().
 * Deploy as a Web App (execute as deployment owner). All user-data operations
 * require a signed session token; there is intentionally no public sign-up.
 */

const CONFIG = Object.freeze({
  USERS_SHEET: 'Users',
  SCHEDULES_SHEET: 'Schedules',
  SESSION_TTL_SECONDS: 60 * 60 * 24 * 14,
  TOKEN_ISSUER: 'jadwal-api',
  USERS_HEADERS: ['user_id', 'username', 'password_hash', 'display_name', 'status', 'password_temp'],
  SCHEDULES_HEADERS: [
    'schedule_id', 'user_id', 'title', 'label', 'date', 'start_time',
    'duration_min', 'is_completed', 'repeat_rule', 'reminder_offset'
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

    if (action === 'auth.login') {
      result = login_(body);
    } else if (action === 'auth.me') {
      result = { user: requireSession_(body.token) };
    } else if (action === 'auth.logout') {
      // Tokens are stateless. Logout is client-side token disposal; expiration
      // bounds the lifetime. A future phase may add a revocation store.
      result = { logged_out: true };
    } else {
      const user = requireSession_(body.token);
      switch (action) {
        case 'auth.changePassword':
          result = changePassword_(user.user_id, body.current_password, body.new_password);
          break;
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
  ensureProperty_('SESSION_SIGNING_SECRET', Utilities.getUuid() + Utilities.getUuid());
  console.log('Jadwal database siap: ' + ss.getUrl());
}

/**
 * Admin-only account provisioning. Run manually in Apps Script editor.
 * Example: adminCreateUser('azzam', 'a-long-unique-password', 'Azzam')
 * This function is not exposed through doPost.
 */
function adminCreateUser(username, password, displayName) {
  const cleanUsername = normalizeUsername_(username);
  validatePassword_(password);
  if (!displayName || !String(displayName).trim()) {
    throw new Error('displayName wajib diisi.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = sheet_(CONFIG.USERS_SHEET);
    const rows = readRows_(sheet);
    if (rows.some(row => normalizeUsername_(row.username) === cleanUsername)) {
      throw new Error('Username sudah digunakan.');
    }
    const userId = Utilities.getUuid();
    sheet.appendRow([
      userId,
      cleanUsername,
      passwordHash_(password),
      String(displayName).trim(),
      'active',
      ''
    ]);
    return { user_id: userId, username: cleanUsername };
  } finally {
    lock.releaseLock();
  }
}

/** Optional admin helper to deactivate an account from the editor. */
function adminSetUserStatus(username, status) {
  if (!['active', 'inactive'].includes(status)) throw new Error('Status tidak valid.');
  const target = normalizeUsername_(username);
  const sheet = sheet_(CONFIG.USERS_SHEET);
  const values = sheet.getDataRange().getValues();
  const headers = values.shift();
  const idx = headers.indexOf('username');
  const statusIdx = headers.indexOf('status');
  for (let i = 0; i < values.length; i++) {
    if (normalizeUsername_(values[i][idx]) === target) {
      sheet.getRange(i + 2, statusIdx + 1).setValue(status);
      return true;
    }
  }
  throw new Error('Pengguna tidak ditemukan.');
}

function onEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  if (sheet.getName() !== CONFIG.USERS_SHEET || e.range.getRow() < 2) return;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const tempIdx = headers.indexOf('password_temp');
  if (tempIdx < 0 || e.range.getColumn() !== tempIdx + 1) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const rowNum = e.range.getRow();
    const tempCell = sheet.getRange(rowNum, tempIdx + 1);
    const temporaryPassword = String(tempCell.getValue() || '');
    if (!temporaryPassword) return;
    try {
      validatePassword_(temporaryPassword);
      const row = rowToObject_(headers, sheet.getRange(rowNum, 1, 1, headers.length).getValues()[0]);
      const username = normalizeUsername_(row.username);
      if (!username || !String(row.display_name || '').trim()) throw new Error('Isi username dan display_name terlebih dahulu.');
      const rows = readRows_(sheet);
      if (rows.some((item, i) => i !== rowNum - 2 && normalizeUsername_(item.username) === username)) throw new Error('Username sudah digunakan.');
      if (!row.user_id) sheet.getRange(rowNum, headers.indexOf('user_id') + 1).setValue(Utilities.getUuid());
      sheet.getRange(rowNum, headers.indexOf('username') + 1).setValue(username);
      const statusIdx = headers.indexOf('status');
      if (statusIdx >= 0 && !row.status) sheet.getRange(rowNum, statusIdx + 1).setValue('active');
      sheet.getRange(rowNum, headers.indexOf('password_hash') + 1).setValue(passwordHash_(temporaryPassword));
      tempCell.clearContent();
      sheet.getParent().toast('Password diproses; password_temp dikosongkan.', 'Jadwal', 5);
    } catch (err) {
      tempCell.clearContent();
      sheet.getParent().toast('Gagal memproses akun: ' + err.message, 'Jadwal', 8);
      console.error(err);
    }
  } finally { lock.releaseLock(); }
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
  return { password_changed: true };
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
    display_name: String(account.display_name)
  };
  const now = Math.floor(Date.now() / 1000);
  const token = signToken_({
    iss: CONFIG.TOKEN_ISSUER,
    sub: user.user_id,
    username: user.username,
    iat: now,
    exp: now + CONFIG.SESSION_TTL_SECONDS
  });
  return { token: token, expires_at: now + CONFIG.SESSION_TTL_SECONDS, user: user };
}

function requireSession_(token) {
  const claims = verifyToken_(String(token || ''));
  const rows = readRows_(sheet_(CONFIG.USERS_SHEET));
  const account = rows.find(row => String(row.user_id) === claims.sub);
  if (!account || account.status !== 'active') {
    throw apiError_('UNAUTHORIZED', 'Sesi tidak valid atau akun tidak aktif.');
  }
  return {
    user_id: String(account.user_id),
    username: String(account.username),
    display_name: String(account.display_name)
  };
}

function listSchedules_(userId, filters) {
  const from = filters.from ? validDate_(filters.from) : null;
  const to = filters.to ? validDate_(filters.to) : null;
  return readRows_(sheet_(CONFIG.SCHEDULES_SHEET))
    .filter(row => String(row.user_id) === userId)
    .filter(row => !from || String(row.date) >= from)
    .filter(row => !to || String(row.date) <= to)
    .map(normalizeSchedule_)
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
    const current = rowToObject_(headers, data[rowIndex]);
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
  const fields = ['title', 'label', 'date', 'start_time', 'duration_min', 'repeat_rule', 'reminder_offset'];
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
  return result;
}

function scheduleToRow_(item) {
  return [
    item.schedule_id, item.user_id, item.title, item.label || '', item.date,
    item.start_time, Number(item.duration_min), Boolean(item.is_completed),
    item.repeat_rule, String(item.reminder_offset)
  ];
}

function normalizeSchedule_(row) {
  return {
    schedule_id: String(row.schedule_id),
    user_id: String(row.user_id),
    title: String(row.title),
    label: String(row.label || ''),
    date: normalizeDateCell_(row.date),
    start_time: String(row.start_time),
    duration_min: Number(row.duration_min),
    is_completed: row.is_completed === true || String(row.is_completed) === 'true',
    repeat_rule: String(row.repeat_rule),
    reminder_offset: String(row.reminder_offset)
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
  if (value instanceof Date) return Utilities.formatDate(value, 'UTC', 'yyyy-MM-dd');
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
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('Script Property SPREADSHEET_ID belum diatur.');
  return SpreadsheetApp.openById(id);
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
    const compatible = existing.length <= headers.length && existing.every((header, i) => headers[i] === header);
    if (!compatible) throw new Error('Header tab ' + name + ' tidak sesuai. Expected prefix: ' + headers.join(', '));
    if (existing.length < headers.length) sheet.getRange(1, existing.length + 1, 1, headers.length - existing.length).setValues([headers.slice(existing.length)]);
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
    throw new Error('Password minimal 12 karakter.');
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
