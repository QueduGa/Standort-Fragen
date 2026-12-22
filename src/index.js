import html from "./app.html";
import { ensureSchema } from "./schema.js";
import { buildPdf } from "./pdf.js";
import * as F from "./fields.js";

const BASE = "/standort-fragen";
const COOKIE = "sf_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100000;
const MAX_FAILED_LOGINS = 5;
const LOCK_MS = 5 * 60 * 1000;
const IP_MAX_FAILURES = 10;
const IP_WINDOW_MS = 15 * 60 * 1000;
const MAIL_WINDOW_MS = 60 * 60 * 1000;
const MAIL_MAX_PER_HOUR = 30; // alle Versendungen zusammen
const MAIL_MAX_PER_BOGEN_HOUR = 3; // Versand über den Ausfüll-Link
const MAX_RECIPIENTS = 5;

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-robots-tag": "noindex, nofollow",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
};

function contentSecurityPolicy(nonce) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

// Formularaufbau für die Oberfläche (wird in app.html eingesetzt)
const FIELDS_JSON = JSON.stringify({
  head: F.HEAD_FIELDS,
  sections: F.SECTIONS,
  notice: F.NOTICE,
  footer: F.FOOTER,
}).replace(/</g, "\\u003c");

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === BASE) return Response.redirect(url.origin + BASE + "/", 301);
    if (!path.startsWith(BASE + "/")) return new Response("Not found", { status: 404 });

    const sub = path.slice(BASE.length);
    if (sub.startsWith("/api/")) {
      try {
        await ensureSchema(env.DB);
        return await handleApi(request, env, sub.slice(4), url);
      } catch (err) {
        if (err instanceof HttpError) return json({ error: err.message, ...(err.extra || {}) }, err.status);
        console.error(err);
        return json({ error: "Interner Fehler" }, 500);
      }
    }

    if (request.method === "GET" || request.method === "HEAD") {
      const nonce = b64(crypto.getRandomValues(new Uint8Array(16)));
      const page = html.replace("/*FIELDS*/null", FIELDS_JSON).replaceAll("<script>", `<script nonce="${nonce}">`);
      return new Response(page, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": contentSecurityPolicy(nonce),
          ...SECURITY_HEADERS,
        },
      });
    }
    return new Response("Method not allowed", { status: 405 });
  },
};

// ---------------------------------------------------------------- Helpers

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

async function readBody(request) {
  try {
    const body = await request.json();
    if (body && typeof body === "object") return body;
  } catch {}
  throw new HttpError(400, "Ungültige Anfrage");
}

function str(v, field, { required = true, max = 200 } = {}) {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) throw new HttpError(400, `${field} fehlt`);
    return null;
  }
  if (typeof v !== "string") throw new HttpError(400, `${field} ist ungültig`);
  const s = v.trim();
  if (s.length > max) throw new HttpError(400, `${field} ist zu lang (max. ${max} Zeichen)`);
  return s;
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

function emailList(v, field, { required = true, max = MAX_RECIPIENTS } = {}) {
  const s = str(v, field, { required, max: 1000 });
  if (!s) return [];
  const list = [...new Set(s.split(/[,;\s]+/).filter(Boolean).map((e) => e.toLowerCase()))];
  if (list.length > max) throw new HttpError(400, `${field}: höchstens ${max} Adressen`);
  for (const e of list) if (!EMAIL_RE.test(e) || e.length > 200) throw new HttpError(400, `${field}: „${e}“ ist keine gültige Adresse`);
  return list;
}

function password(v) {
  if (typeof v !== "string" || v.length < 8) throw new HttpError(400, "Passwort muss mindestens 8 Zeichen haben");
  if (v.length > 200) throw new HttpError(400, "Passwort ist zu lang");
  return v;
}

function b64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function hex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));

async function pbkdf2(pw, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(pw, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

async function verifyPassword(pw, stored) {
  const [alg, iter, salt, hash] = String(stored).split("$");
  if (alg !== "pbkdf2") return false;
  const actual = await pbkdf2(pw, unb64(salt), Number(iter));
  const expected = unb64(hash);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

async function sha256Hex(s) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
}

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

function sessionCookie(token, url, maxAgeSec) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=${BASE}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

async function createSession(env, userId, url) {
  const token = newToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(
      await sha256Hex(token),
      userId,
      now + SESSION_TTL_MS,
    ),
  ]);
  return sessionCookie(token, url, SESSION_TTL_MS / 1000);
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, email: u.email, active: !!u.active });

async function currentUser(request, env) {
  const token = getCookie(request, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await env.DB.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
  )
    .bind(await sha256Hex(token), Date.now())
    .first();
  return row || null;
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "unknown";
}

async function checkIpThrottle(env, ip) {
  const row = await env.DB.prepare("SELECT failures, window_start FROM login_throttle WHERE ip = ?").bind(ip).first();
  if (row && row.failures >= IP_MAX_FAILURES && Date.now() - row.window_start < IP_WINDOW_MS) {
    throw new HttpError(429, "Zu viele Fehlversuche von dieser Verbindung. Bitte in 15 Minuten erneut versuchen.");
  }
}

async function recordIpFailure(env, ip) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_throttle WHERE window_start < ?").bind(now - IP_WINDOW_MS),
    env.DB.prepare(
      `INSERT INTO login_throttle (ip, failures, window_start) VALUES (?, 1, ?)
       ON CONFLICT(ip) DO UPDATE SET failures = failures + 1`,
    ).bind(ip, now),
  ]);
}

// ---------------------------------------------------------------- Router

async function handleApi(request, env, path, url) {
  const method = request.method;

  // Schutz gegen CSRF: schreibende Anfragen nur als JSON vom eigenen Origin.
  if (method !== "GET" && method !== "HEAD") {
    const ct = request.headers.get("content-type") || "";
    if (!ct.includes("application/json")) throw new HttpError(415, "JSON erwartet");
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) throw new HttpError(403, "Fremder Ursprung");
  }

  // --- Öffentliche Endpunkte
  if (path === "/status" && method === "GET") {
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first("n");
    const me = await currentUser(request, env);
    return json({ needsSetup: count === 0, user: me ? publicUser(me) : null, mail: mailConfigured(env) });
  }
  if (path === "/setup" && method === "POST") return setup(request, env, url);
  if (path === "/login" && method === "POST") return login(request, env, url);
  if (path === "/logout" && method === "POST") {
    const token = getCookie(request, COOKIE);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", url, 0) });
  }

  // --- Ausfüll-Link für die Firma (ohne Anmeldung)
  let m = path.match(/^\/b\/([0-9a-f]{64})(\/pdf|\/submit)?$/);
  if (m) {
    const bogen = await bogenByToken(request, env, m[1]);
    if (!m[2] && method === "GET") return json({ bogen: publicBogen(bogen, false) });
    if (!m[2] && method === "PUT") return saveBogen(request, env, bogen, { byFirma: true });
    if (m[2] === "/pdf" && method === "GET") return pdfResponse(bogen);
    if (m[2] === "/submit" && method === "POST") return submitBogen(request, env, bogen);
    throw new HttpError(405, "Nicht erlaubt");
  }

  // --- Ab hier nur angemeldet
  const me = await currentUser(request, env);
  if (!me) throw new HttpError(401, "Nicht angemeldet");

  if (path === "/password" && method === "POST") return changePassword(request, env, me);

  if (path === "/users") {
    if (method === "GET") return listUsers(env);
    if (method === "POST") return createUser(request, env);
  }
  m = path.match(/^\/users\/(\d+)$/);
  if (m && method === "PUT") return updateUser(request, env, me, Number(m[1]));

  if (path === "/boegen") {
    if (method === "GET") return listBoegen(env);
    if (method === "POST") return createBogen(request, env, me);
  }
  m = path.match(/^\/boegen\/(\d+)(\/pdf|\/mail|\/status|\/link)?$/);
  if (m) {
    const bogen = await env.DB.prepare("SELECT * FROM boegen WHERE id = ?").bind(Number(m[1])).first();
    if (!bogen) throw new HttpError(404, "Bogen nicht gefunden");
    const action = m[2];
    if (!action && method === "GET") return json({ bogen: publicBogen(bogen, true) });
    if (!action && method === "PUT") return saveBogen(request, env, bogen, { byFirma: false });
    if (!action && method === "DELETE") {
      await env.DB.prepare("DELETE FROM boegen WHERE id = ?").bind(bogen.id).run();
      return json({ ok: true });
    }
    if (action === "/pdf" && method === "GET") return pdfResponse(bogen);
    if (action === "/mail" && method === "POST") return mailBogen(request, env, me, bogen);
    if (action === "/status" && method === "POST") return setStatus(request, env, bogen);
    if (action === "/link" && method === "POST") return changeLink(request, env, bogen);
  }

  throw new HttpError(404, "Unbekannter Endpunkt");
}

// ---------------------------------------------------------------- Auth

async function setup(request, env, url) {
  const ip = clientIp(request);
  await checkIpThrottle(env, ip);
  const body = await readBody(request);
  const username = str(body.username, "Benutzername", { max: 50 });
  const name = str(body.name, "Name", { max: 100 });
  const email = emailList(body.email, "E-Mail", { required: false, max: 1 })[0] || null;
  const hash = await hashPassword(password(body.password));
  // Nur möglich, solange noch kein Nutzer existiert (atomar per INSERT ... WHERE NOT EXISTS).
  const res = await env.DB.prepare(
    `INSERT INTO users (username, name, email, password_hash, created_at)
     SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
  )
    .bind(username, name, email, hash, Date.now())
    .run();
  if (!res.meta.changes) {
    await recordIpFailure(env, ip);
    throw new HttpError(409, "Einrichtung bereits abgeschlossen");
  }
  const user = await env.DB.prepare("SELECT * FROM users WHERE username = ?").bind(username).first();
  return json({ user: publicUser(user) }, 200, { "set-cookie": await createSession(env, user.id, url) });
}

async function login(request, env, url) {
  const ip = clientIp(request);
  await checkIpThrottle(env, ip);
  const body = await readBody(request);
  const username = str(body.username, "Benutzername", { max: 50 });
  const pw = typeof body.password === "string" ? body.password : "";
  const user = await env.DB.prepare("SELECT * FROM users WHERE username = ?").bind(username).first();
  const now = Date.now();
  const fail = () => new HttpError(401, "Benutzername oder Passwort falsch");

  if (!user || !user.active) {
    await hashPassword(pw); // gleiche Antwortzeit wie bei existierenden Nutzern
    await recordIpFailure(env, ip);
    throw fail();
  }
  if (user.locked_until && user.locked_until > now) {
    throw new HttpError(429, "Zu viele Fehlversuche. Bitte in einigen Minuten erneut versuchen.");
  }
  if (!(await verifyPassword(pw, user.password_hash))) {
    const failed = user.failed_logins + 1;
    const lock = failed >= MAX_FAILED_LOGINS ? now + LOCK_MS : null;
    await env.DB.prepare("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?")
      .bind(lock ? 0 : failed, lock, user.id)
      .run();
    await recordIpFailure(env, ip);
    throw fail();
  }
  await env.DB.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?").bind(user.id).run();
  return json({ user: publicUser(user) }, 200, { "set-cookie": await createSession(env, user.id, url) });
}

async function changePassword(request, env, me) {
  const body = await readBody(request);
  if (!(await verifyPassword(String(body.current || ""), me.password_hash))) {
    throw new HttpError(400, "Aktuelles Passwort ist falsch");
  }
  const hash = await hashPassword(password(body.password));
  await env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, me.id).run();
  return json({ ok: true });
}

async function listUsers(env) {
  const { results } = await env.DB.prepare("SELECT * FROM users ORDER BY name COLLATE NOCASE").all();
  return json({ users: results.map(publicUser) });
}

async function createUser(request, env) {
  const body = await readBody(request);
  const username = str(body.username, "Benutzername", { max: 50 });
  const name = str(body.name, "Name", { max: 100 });
  const email = emailList(body.email, "E-Mail", { required: false, max: 1 })[0] || null;
  const hash = await hashPassword(password(body.password));
  try {
    await env.DB.prepare("INSERT INTO users (username, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(username, name, email, hash, Date.now())
      .run();
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new HttpError(409, "Benutzername ist bereits vergeben");
    throw err;
  }
  return listUsers(env);
}

async function updateUser(request, env, me, id) {
  const body = await readBody(request);
  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!user) throw new HttpError(404, "Nutzer nicht gefunden");
  const stmts = [];
  if (typeof body.active === "boolean") {
    if (id === me.id && !body.active) throw new HttpError(400, "Das eigene Konto kann nicht deaktiviert werden");
    stmts.push(env.DB.prepare("UPDATE users SET active = ? WHERE id = ?").bind(body.active ? 1 : 0, id));
    if (!body.active) stmts.push(env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  }
  if (body.password !== undefined) {
    const hash = await hashPassword(password(body.password));
    stmts.push(env.DB.prepare("UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?").bind(hash, id));
    if (id !== me.id) stmts.push(env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  }
  if (body.email !== undefined) {
    const email = emailList(body.email, "E-Mail", { required: false, max: 1 })[0] || null;
    stmts.push(env.DB.prepare("UPDATE users SET email = ? WHERE id = ?").bind(email, id));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return listUsers(env);
}

// ---------------------------------------------------------------- Bögen

function parseData(b) {
  try {
    return F.cleanData(JSON.parse(b.data || "{}"));
  } catch {
    return {};
  }
}

function publicBogen(b, admin) {
  const data = parseData(b);
  const out = {
    firma: b.firma,
    data,
    status: b.status,
    progress: F.progress(data),
    updated_at: b.updated_at,
    submitted_at: b.submitted_at,
  };
  if (admin) Object.assign(out, { id: b.id, token: b.token, link_active: !!b.link_active, notify_email: b.notify_email, created_at: b.created_at });
  return out;
}

async function bogenByToken(request, env, token) {
  const ip = clientIp(request);
  await checkIpThrottle(env, ip);
  const b = await env.DB.prepare("SELECT * FROM boegen WHERE token = ?").bind(token).first();
  if (!b || !b.link_active) {
    await recordIpFailure(env, ip);
    throw new HttpError(404, "Dieser Link ist ungültig oder wurde deaktiviert.");
  }
  return b;
}

async function listBoegen(env) {
  const { results } = await env.DB.prepare("SELECT * FROM boegen ORDER BY updated_at DESC").all();
  return json({
    boegen: results.map((b) => {
      const p = publicBogen(b, true);
      delete p.data;
      return p;
    }),
  });
}

async function createBogen(request, env, me) {
  const body = await readBody(request);
  const firma = str(body.firma, "Firma", { max: 200 });
  const notify = emailList(body.notify_email, "Benachrichtigung an", { required: false, max: 3 }).join(", ") || null;
  const now = Date.now();
  const data = JSON.stringify({ firma, datum: new Date(now).toISOString().slice(0, 10) });
  const res = await env.DB.prepare(
    `INSERT INTO boegen (firma, token, data, notify_email, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(firma, newToken(), data, notify, me.id, now, now)
    .run();
  const b = await env.DB.prepare("SELECT * FROM boegen WHERE id = ?").bind(res.meta.last_row_id).first();
  return json({ bogen: publicBogen(b, true) });
}

async function saveBogen(request, env, bogen, { byFirma }) {
  const body = await readBody(request);
  if (byFirma && bogen.status === "abgeschlossen") {
    throw new HttpError(409, "Der Bogen wurde bereits abgeschlossen und kann nicht mehr geändert werden.");
  }
  // Schutz gegen gleichzeitiges Bearbeiten: base = updated_at, auf dem die Änderung beruht
  if (body.base !== undefined && Number(body.base) !== bogen.updated_at) {
    throw new HttpError(409, "Der Bogen wurde inzwischen an anderer Stelle geändert. Bitte neu laden.", { conflict: true });
  }
  const sets = [];
  const binds = [];
  if (body.data !== undefined) {
    const data = F.cleanData(body.data);
    sets.push("data = ?");
    binds.push(JSON.stringify(data));
    if (data.firma) { sets.push("firma = ?"); binds.push(data.firma); }
  }
  if (!byFirma && body.notify_email !== undefined) {
    sets.push("notify_email = ?");
    binds.push(emailList(body.notify_email, "Benachrichtigung an", { required: false, max: 3 }).join(", ") || null);
  }
  if (byFirma && bogen.status === "offen") sets.push("status = 'in_bearbeitung'");
  const now = Math.max(Date.now(), bogen.updated_at + 1);
  sets.push("updated_at = ?");
  binds.push(now);
  const res = await env.DB.prepare(`UPDATE boegen SET ${sets.join(", ")} WHERE id = ? AND updated_at = ?`)
    .bind(...binds, bogen.id, bogen.updated_at)
    .run();
  if (!res.meta.changes) throw new HttpError(409, "Der Bogen wurde inzwischen an anderer Stelle geändert. Bitte neu laden.", { conflict: true });
  const b = await env.DB.prepare("SELECT * FROM boegen WHERE id = ?").bind(bogen.id).first();
  return json({ bogen: publicBogen(b, !byFirma) });
}

async function setStatus(request, env, bogen) {
  const body = await readBody(request);
  if (!["offen", "in_bearbeitung", "abgeschlossen"].includes(body.status)) throw new HttpError(400, "Status ist ungültig");
  const now = Date.now();
  await env.DB.prepare("UPDATE boegen SET status = ?, submitted_at = ?, updated_at = ? WHERE id = ?")
    .bind(body.status, body.status === "abgeschlossen" ? bogen.submitted_at || now : null, now, bogen.id)
    .run();
  const b = await env.DB.prepare("SELECT * FROM boegen WHERE id = ?").bind(bogen.id).first();
  return json({ bogen: publicBogen(b, true) });
}

async function changeLink(request, env, bogen) {
  const body = await readBody(request);
  const stmt =
    body.action === "renew" ? env.DB.prepare("UPDATE boegen SET token = ?, link_active = 1 WHERE id = ?").bind(newToken(), bogen.id)
    : body.action === "disable" ? env.DB.prepare("UPDATE boegen SET link_active = 0 WHERE id = ?").bind(bogen.id)
    : body.action === "enable" ? env.DB.prepare("UPDATE boegen SET link_active = 1 WHERE id = ?").bind(bogen.id)
    : null;
  if (!stmt) throw new HttpError(400, "Aktion ist ungültig");
  await stmt.run();
  const b = await env.DB.prepare("SELECT * FROM boegen WHERE id = ?").bind(bogen.id).first();
  return json({ bogen: publicBogen(b, true) });
}

// ---------------------------------------------------------------- PDF & E-Mail

function pdfFilename(b) {
  const data = parseData(b);
  const firma = (data.firma || b.firma).replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, "_") || "Firma";
  return `Standort-Fragen_${firma}_${data.datum || new Date().toISOString().slice(0, 10)}.pdf`;
}

function pdfBytes(b) {
  const data = parseData(b);
  if (!data.firma) data.firma = b.firma;
  return buildPdf(data);
}

function pdfResponse(b) {
  const name = pdfFilename(b);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  return new Response(pdfBytes(b), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "no-store",
      ...SECURITY_HEADERS,
    },
  });
}

function mailConfigured(env) {
  return !!(env.EMAIL && env.MAIL_FROM);
}

async function checkMailLimit(env, bogenId) {
  const since = Date.now() - MAIL_WINDOW_MS;
  const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE sent_at > ?").bind(since).first("n");
  if (total >= MAIL_MAX_PER_HOUR) throw new HttpError(429, "Zu viele E-Mails in der letzten Stunde. Bitte später erneut versuchen.");
  if (bogenId) {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE bogen_id = ? AND user_id IS NULL AND sent_at > ?")
      .bind(bogenId, since).first("n");
    if (n >= MAIL_MAX_PER_BOGEN_HOUR) throw new HttpError(429, "Für diesen Bogen wurden gerade schon E-Mails versendet. Bitte später erneut versuchen.");
  }
}

async function sendMail(env, { bogen, to, subject, intro, replyTo, userId }) {
  if (!mailConfigured(env)) throw new HttpError(503, "Der E-Mail-Versand ist noch nicht eingerichtet (siehe README).");
  const data = parseData(bogen);
  if (!data.firma) data.firma = bogen.firma;
  const text = `${intro}\n\n${"-".repeat(60)}\n\n${F.plainText(data)}\n`;
  try {
    await env.EMAIL.send({
      from: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME || "FK-Datenschutz" },
      to,
      ...(replyTo ? { replyTo } : {}),
      subject,
      text,
      attachments: [{ content: pdfBytes(bogen), filename: pdfFilename(bogen), type: "application/pdf", disposition: "attachment" }],
    });
  } catch (err) {
    console.error("E-Mail-Versand fehlgeschlagen", err?.code, err?.message);
    throw new HttpError(502, "Die E-Mail konnte nicht versendet werden" + (err?.code ? ` (${err.code})` : "") + ".");
  }
  await env.DB.prepare("INSERT INTO mail_log (bogen_id, user_id, recipients, sent_at) VALUES (?, ?, ?, ?)")
    .bind(bogen.id, userId ?? null, to.join(", "), Date.now())
    .run();
}

function defaultRecipients(env) {
  return (env.MAIL_TO || "").split(/[,;\s]+/).filter((e) => EMAIL_RE.test(e));
}

async function mailBogen(request, env, me, bogen) {
  const body = await readBody(request);
  const to = emailList(body.to, "Empfänger");
  const subject = str(body.subject, "Betreff", { required: false, max: 200 }) || `Datenaufnahme des Standorts – ${bogen.firma}`;
  const message = str(body.message, "Nachricht", { required: false, max: 5000 }) || "Anbei der Datenaufnahmebogen zum Standort als PDF.";
  await checkMailLimit(env, null);
  await sendMail(env, { bogen, to, subject, intro: message, replyTo: me.email || undefined, userId: me.id });
  return json({ ok: true, to });
}

async function submitBogen(request, env, bogen) {
  const body = await readBody(request);
  if (bogen.status === "abgeschlossen") throw new HttpError(409, "Der Bogen wurde bereits abgeschlossen.");
  const copy = emailList(body.copy_to, "Kopie an", { required: false, max: 1 });
  // Zuerst speichern und abschließen
  const data = body.data !== undefined ? F.cleanData(body.data) : parseData(bogen);
  const now = Math.max(Date.now(), bogen.updated_at + 1);
  const res = await env.DB.prepare(
    `UPDATE boegen SET data = ?, firma = ?, status = 'abgeschlossen', submitted_at = ?, updated_at = ?
     WHERE id = ? AND status != 'abgeschlossen'`,
  )
    .bind(JSON.stringify(data), data.firma || bogen.firma, now, now, bogen.id)
    .run();
  if (!res.meta.changes) throw new HttpError(409, "Der Bogen wurde bereits abgeschlossen.");
  const b = await env.DB.prepare("SELECT * FROM boegen WHERE id = ?").bind(bogen.id).first();

  // Danach benachrichtigen; ein Fehler beim Versand macht das Abschließen nicht rückgängig.
  const to = [...new Set([...defaultRecipients(env), ...(b.notify_email || "").split(/,\s*/).filter(Boolean)])];
  let mail = { sent: false, reason: null };
  if (!mailConfigured(env)) mail.reason = "Der E-Mail-Versand ist nicht eingerichtet.";
  else if (!to.length && !copy.length) mail.reason = "Kein Empfänger hinterlegt.";
  else {
    try {
      await checkMailLimit(env, b.id);
      const firma = data.firma || b.firma;
      if (to.length) {
        await sendMail(env, {
          bogen: b, to, subject: `Datenaufnahme des Standorts abgeschlossen – ${firma}`,
          intro: `Der Datenaufnahmebogen für ${firma} wurde über den Ausfüll-Link abgeschlossen.` + (copy.length ? ` Eine Kopie ging an ${copy[0]}.` : ""),
          replyTo: copy[0],
        });
      }
      if (copy.length) {
        await sendMail(env, {
          bogen: b, to: copy, subject: `Ihre Angaben zum Standort – ${firma}`,
          intro: "Vielen Dank für Ihre Angaben. Anbei erhalten Sie eine Kopie des ausgefüllten Datenaufnahmebogens als PDF.",
          replyTo: defaultRecipients(env)[0],
        });
      }
      mail.sent = true;
    } catch (err) {
      mail.reason = err instanceof HttpError ? err.message : "Die E-Mail konnte nicht versendet werden.";
    }
  }
  return json({ bogen: publicBogen(b, false), mail });
}
