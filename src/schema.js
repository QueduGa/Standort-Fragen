// Datenbankschema. Wird beim ersten API-Aufruf automatisch angelegt
// (CREATE ... IF NOT EXISTS), daher ist nach dem Deploy kein manueller
// Migrationsschritt nötig.

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    email TEXT,
    password_hash TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS login_throttle (
    ip TEXT PRIMARY KEY,
    failures INTEGER NOT NULL DEFAULT 0,
    window_start INTEGER NOT NULL
  )`,
  // Ein Datenaufnahmebogen je Firma. token = Ausfüll-Link für die Firma.
  `CREATE TABLE IF NOT EXISTS boegen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    firma TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    data TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen','in_bearbeitung','abgeschlossen')),
    notify_email TEXT,
    link_active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    submitted_at INTEGER
  )`,
  // Versandprotokoll, auch für die Begrenzung der E-Mails pro Stunde
  `CREATE TABLE IF NOT EXISTS mail_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bogen_id INTEGER NOT NULL REFERENCES boegen(id) ON DELETE CASCADE,
    user_id INTEGER,
    recipients TEXT NOT NULL,
    sent_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mail_log_sent ON mail_log(sent_at)`,
];

// Nachträgliche Schemaänderungen. Jede Migration läuft genau einmal (atomar als Batch)
// und wird in schema_migrations vermerkt. Neue Migrationen nur hinten anhängen.
const MIGRATIONS = [];

let ready = false;

export async function ensureSchema(db) {
  if (ready) return;
  await db.batch([
    ...STATEMENTS.map((s) => db.prepare(s)),
    db.prepare(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER)`),
  ]);
  if (MIGRATIONS.length) {
    const { results } = await db.prepare("SELECT version FROM schema_migrations").all();
    const done = new Set(results.map((r) => r.version));
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      await db.batch([
        ...m.statements.map((s) => db.prepare(s)),
        db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").bind(m.version, m.name, Date.now()),
      ]);
    }
  }
  ready = true;
}
