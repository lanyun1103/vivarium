import type Database from "better-sqlite3";
import { BUILTIN_LINES, INBOX_AGENT_ID, policyJson, type BuiltinLine } from "./lines.js";

const V1_SQL = `
  CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    agent_id TEXT,
    harness TEXT,
    model TEXT,
    cwd TEXT,
    task TEXT,
    host TEXT,
    started_at TEXT,
    updated_at TEXT NOT NULL,
    ended_at TEXT,
    outcome TEXT,
    summary TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_agent ON sessions(agent_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    type TEXT NOT NULL,
    at TEXT NOT NULL,
    payload TEXT NOT NULL,
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_events_session_id ON events(session_id, id);
  CREATE INDEX IF NOT EXISTS idx_events_session_type ON events(session_id, type, id);

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`;

function currentVersion(db: Database.Database): number {
  const row = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as { v: number | null } | undefined;
  return row?.v ?? 0;
}

function addColumn(db: Database.Database, table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (cols.some((col) => col.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

export function ensureBuiltinAgents(db: Database.Database, now = new Date().toISOString(), lines: BuiltinLine[] = BUILTIN_LINES): void {
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO agents (
      agent_id, display_name, line, avatar, archived, description, policy_json, created_at, updated_at
    ) VALUES (
      @agent_id, @display_name, @line, @avatar, 0, @description, @policy_json, @created_at, @updated_at
    )
  `);
  for (const line of lines) {
    stmt.run({
      agent_id: line.agent_id,
      display_name: line.display_name,
      line: line.line,
      avatar: line.avatar,
      description: line.description,
      policy_json: policyJson(line.policy),
      created_at: now,
      updated_at: now,
    });
  }
}

function applyV2(db: Database.Database, seeds: BuiltinLine[]): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      agent_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      line TEXT NOT NULL,
      avatar TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      description TEXT,
      policy_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  addColumn(db, "sessions", "reported_agent_id", "TEXT");
  addColumn(db, "sessions", "route_confidence", "REAL");
  addColumn(db, "sessions", "route_source", "TEXT");
  addColumn(db, "sessions", "route_reason", "TEXT");
  addColumn(db, "sessions", "agent_locked", "INTEGER NOT NULL DEFAULT 0");
  ensureBuiltinAgents(db, undefined, seeds);
  db.exec(`UPDATE sessions SET reported_agent_id = COALESCE(reported_agent_id, agent_id)`);
  db.prepare(`
    UPDATE sessions
    SET
      agent_id = ?,
      route_source = 'migrate',
      route_confidence = 0,
      route_reason = 'legacy agent_id was not a product line; moved to inbox'
    WHERE agent_id IS NULL
       OR agent_id NOT IN (SELECT agent_id FROM agents)
  `).run(INBOX_AGENT_ID);
}

function applyV3(db: Database.Database): void {
  // A quiet legacy session is not evidence of a pause or a need for input.
  addColumn(db, "sessions", "runtime_state", "TEXT CHECK (runtime_state IN ('running', 'paused', 'waiting_input'))");
  addColumn(db, "sessions", "state_reason", "TEXT");
  addColumn(db, "sessions", "state_updated_at", "TEXT");
}

/** Additive migrations. v1 = events/sessions, v2 = product lines, v3 = explicit state. */
export function migrate(db: Database.Database, seeds: BuiltinLine[] = BUILTIN_LINES): void {
  db.exec(V1_SQL);
  if (currentVersion(db) < 1) {
    db.prepare("INSERT INTO schema_migrations (version) VALUES (1)").run();
  }
  if (currentVersion(db) < 2) {
    applyV2(db, seeds);
    db.prepare("INSERT INTO schema_migrations (version) VALUES (2)").run();
  }
  if (currentVersion(db) < 3) {
    db.transaction(() => {
      applyV3(db);
      db.prepare("INSERT INTO schema_migrations (version) VALUES (3)").run();
    })();
  }
  if (currentVersion(db) < 4) {
    db.transaction(() => {
      addColumn(db, "sessions", "archived_at", "TEXT");
      db.exec(`
        CREATE TABLE IF NOT EXISTS session_connections (
          session_id TEXT PRIMARY KEY REFERENCES sessions(session_id),
          remote_id TEXT NOT NULL UNIQUE,
          snapshot TEXT,
          synced_at TEXT,
          error TEXT
        );
        CREATE TABLE IF NOT EXISTS session_commands (
          command_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          status TEXT NOT NULL,
          detail TEXT,
          created_at TEXT NOT NULL
        );
      `);
      db.prepare("INSERT INTO schema_migrations (version) VALUES (4)").run();
    })();
  }
  if (currentVersion(db) < 5) {
    db.transaction(() => {
      addColumn(db, "events", "event_id", "TEXT");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_events_identity ON events(event_id) WHERE event_id IS NOT NULL");
      // v4 connections were exclusively verified Paseo bindings.
      db.exec(`
        ALTER TABLE session_connections RENAME TO session_connections_v4;
        CREATE TABLE session_connections (
          session_id TEXT PRIMARY KEY REFERENCES sessions(session_id),
          connector_id TEXT NOT NULL,
          remote_id TEXT NOT NULL,
          snapshot TEXT, synced_at TEXT, error TEXT,
          UNIQUE(connector_id, remote_id)
        );
        INSERT INTO session_connections SELECT session_id, 'paseo', remote_id, snapshot, synced_at, error FROM session_connections_v4;
        DROP TABLE session_connections_v4;
      `);
      db.prepare("INSERT INTO schema_migrations (version) VALUES (5)").run();
    })();
  }

}
