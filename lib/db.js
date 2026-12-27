const path = require('path');
const cloud = require('./cloud');

const dbPath = process.env.DB_FILE || path.join(__dirname, '..', 'data.db');
let readyForSync = false;
let onWriteHook = () => {};

function openDatabase(file) {
  let base;
  try {
    const BetterSqlite3 = require('better-sqlite3');
    base = new BetterSqlite3(file);
  } catch (_) {
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(file);
    let txDepth = 0;

    base = {
      exec: (sql) => raw.exec(sql),
      pragma: (stmt) => raw.exec(`PRAGMA ${stmt};`),
      prepare: (sql) => {
        const st = raw.prepare(sql);
        const norm = (args) => args.map((v) => (v === undefined ? null : v));
        return {
          run: (...args) => {
            const r = st.run(...norm(args));
            return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
          },
          get: (...args) => st.get(...norm(args)),
          all: (...args) => st.all(...norm(args)),
        };
      },
      transaction: (fn) => (...args) => {
        const sp = `sp_${txDepth++}`;
        raw.exec(txDepth === 1 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
        try {
          const out = fn(...args);
          txDepth--;
          raw.exec(txDepth === 0 ? 'COMMIT' : `RELEASE SAVEPOINT ${sp}`);
          return out;
        } catch (err) {
          txDepth--;
          raw.exec(txDepth === 0 ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp}`);
          throw err;
        }
      },
    };
  }

  return {
    exec: (sql) => base.exec(sql),
    pragma: (stmt) => base.pragma(stmt),
    transaction: (fn) => base.transaction(fn),
    prepare: (sql) => {
      const st = base.prepare(sql);
      return {
        run: (...args) => {
          const res = st.run(...args);
          if (readyForSync && res && res.changes > 0) onWriteHook();
          return res;
        },
        get: (...args) => st.get(...args),
        all: (...args) => st.all(...args),
      };
    },
  };
}

const db = openDatabase(dbPath);
const syncer = cloud.createDbSyncer(db, dbPath);
onWriteHook = () => syncer.schedule();
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Nang cap bang users cu (chi cho phep 'user','admin') sang ho tro them 'staff' (Giao dich vien)
const existingUsersTable = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
  .get();
if (existingUsersTable && !existingUsersTable.sql.includes("'staff'")) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    BEGIN;
    CREATE TABLE users_v2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin','staff')),
      balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
      banned INTEGER NOT NULL DEFAULT 0,
      display_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      facebook TEXT NOT NULL DEFAULT '',
      badge TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      show_gdv INTEGER NOT NULL DEFAULT 1,
      google_id TEXT,
      email TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO users_v2 (id, username, password_hash, role, balance, banned, created_at)
    SELECT id, username, password_hash, role, balance, banned, created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_v2 RENAME TO users;
    COMMIT;
  `);
  db.pragma('foreign_keys = ON');
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin','staff')),
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  banned INTEGER NOT NULL DEFAULT 0,
  display_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  facebook TEXT NOT NULL DEFAULT '',
  badge TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  show_gdv INTEGER NOT NULL DEFAULT 1,
  google_id TEXT,
  email TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  image TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK (price >= 0),
  image TEXT,
  login_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','sold')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sold_at TEXT
);

CREATE TABLE IF NOT EXISTS account_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_account_images ON account_images(account_id, position);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  title TEXT NOT NULL,
  price INTEGER NOT NULL,
  login_enc TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  handled_at TEXT
);

CREATE TABLE IF NOT EXISTS feedbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  image TEXT,
  rating INTEGER NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  admin_reply TEXT NOT NULL DEFAULT '',
  replied_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_accounts_status ON accounts(status, category_id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_deposits_status ON deposits(status);
CREATE INDEX IF NOT EXISTS idx_feedbacks_created ON feedbacks(id DESC);
`);

// Tu dong bo sung cac cot con thieu neu nang cap tu DB cu
const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userCols.includes('display_name')) db.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('phone')) db.exec("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('facebook')) db.exec("ALTER TABLE users ADD COLUMN facebook TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('badge')) db.exec("ALTER TABLE users ADD COLUMN badge TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('note')) db.exec("ALTER TABLE users ADD COLUMN note TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('show_gdv')) db.exec('ALTER TABLE users ADD COLUMN show_gdv INTEGER NOT NULL DEFAULT 1');
// Dang nhap Google: google_id (sub cua Google, duy nhat), email, anh dai dien
if (!userCols.includes('google_id')) db.exec('ALTER TABLE users ADD COLUMN google_id TEXT');
if (!userCols.includes('email')) db.exec("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('avatar')) db.exec("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''");
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_id) WHERE google_id IS NOT NULL');

const catCols = db.prepare('PRAGMA table_info(categories)').all().map((c) => c.name);
if (!catCols.includes('image')) db.exec('ALTER TABLE categories ADD COLUMN image TEXT');
if (!catCols.includes('sort_order')) db.exec('ALTER TABLE categories ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
if (!catCols.includes('created_by')) db.exec('ALTER TABLE categories ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL');

const accCols = db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
if (!accCols.includes('created_by')) db.exec('ALTER TABLE accounts ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_accounts_creator ON accounts(created_by, status)');

const fbCols = db.prepare('PRAGMA table_info(feedbacks)').all().map((c) => c.name);
if (!fbCols.includes('admin_reply')) db.exec("ALTER TABLE feedbacks ADD COLUMN admin_reply TEXT NOT NULL DEFAULT ''");
if (!fbCols.includes('replied_at')) db.exec('ALTER TABLE feedbacks ADD COLUMN replied_at TEXT');

// Mua acc: tru tien + danh dau da ban + tao don trong 1 transaction de khong ban trung.
const buyAccount = db.transaction((userId, accountId) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId);
  if (!acc || acc.status !== 'available') throw new Error('Acc đã được bán hoặc không tồn tại.');

  const user = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
  if (!user || user.balance < acc.price) throw new Error('Số dư không đủ, vui lòng nạp thêm tiền.');

  db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?').run(acc.price, userId);
  db.prepare("UPDATE accounts SET status = 'sold', sold_at = datetime('now') WHERE id = ?").run(accountId);
  return db
    .prepare('INSERT INTO orders (user_id, account_id, title, price, login_enc) VALUES (?,?,?,?,?)')
    .run(userId, accountId, acc.title, acc.price, acc.login_enc).lastInsertRowid;
});

// Duyet / tu choi lenh nap. Chi xu ly khi dang pending de khong cong tien 2 lan.
const handleDeposit = db.transaction((depositId, approve) => {
  const dep = db.prepare('SELECT * FROM deposits WHERE id = ?').get(depositId);
  if (!dep || dep.status !== 'pending') throw new Error('Lệnh nạp không còn ở trạng thái chờ.');
  if (approve) {
    db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(dep.amount, dep.user_id);
  }
  db.prepare("UPDATE deposits SET status = ?, handled_at = datetime('now') WHERE id = ?").run(
    approve ? 'approved' : 'rejected',
    depositId
  );
});

// Kiem tra tinh dong nhat cua database (dung cho trang Tong quan Chu shop va scripts/db-check.js)
function healthReport() {
  const one = (sql) => db.prepare(sql).get().c;
  const integrity = db.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]);
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all().length;
  const report = {
    integrity: integrity.join(', '),
    fkViolations,
    orphanImages: one('SELECT COUNT(*) c FROM account_images ai LEFT JOIN accounts a ON a.id = ai.account_id WHERE a.id IS NULL'),
    badCategory: one('SELECT COUNT(*) c FROM accounts a LEFT JOIN categories c ON c.id = a.category_id WHERE a.category_id IS NOT NULL AND c.id IS NULL'),
    badCreator: one('SELECT COUNT(*) c FROM accounts a LEFT JOIN users u ON u.id = a.created_by WHERE a.created_by IS NOT NULL AND u.id IS NULL'),
    soldWithoutOrder: one("SELECT COUNT(*) c FROM accounts a WHERE a.status = 'sold' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.account_id = a.id)"),
    availableWithOrder: one("SELECT COUNT(*) c FROM accounts a WHERE a.status = 'available' AND EXISTS (SELECT 1 FROM orders o WHERE o.account_id = a.id)"),
    ordersMissingAccount: one('SELECT COUNT(*) c FROM orders o LEFT JOIN accounts a ON a.id = o.account_id WHERE a.id IS NULL'),
    negativeBalance: one('SELECT COUNT(*) c FROM users WHERE balance < 0'),
  };
  report.ok =
    report.integrity === 'ok' &&
    report.fkViolations === 0 &&
    report.orphanImages === 0 &&
    report.badCategory === 0 &&
    report.badCreator === 0 &&
    report.availableWithOrder === 0 &&
    report.ordersMissingAccount === 0 &&
    report.negativeBalance === 0;
  return report;
}

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

readyForSync = true;

module.exports = db;
module.exports.buyAccount = buyAccount;
module.exports.handleDeposit = handleDeposit;
module.exports.getSettings = getSettings;
module.exports.setSetting = setSetting;
module.exports.healthReport = healthReport;
module.exports.flushSync = () => syncer.flush();
module.exports.scheduleSync = () => syncer.schedule();
