const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const cloud = require('./lib/cloud');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data.db');

async function boot() {
  await cloud.restoreDatabaseIfNeeded(DB_FILE);

  const db = require('./lib/db');
  const { loadUser, csrfToken, csrfCheck } = require('./lib/middleware');

const app = express();
const PORT = process.env.PORT || 3000;

const OWNER_PHONE = '0855754647';

const DEFAULT_NOTICE = [
  'Cảm Ơn Anh Em Đã Tin Tưởng Và Ghé Shop Mình Nha',
  `Cho Thuê & Mượn Acc Liên Hệ Zalo : ${OWNER_PHONE}`,
  'Thuê / Mượn Acc Đăng Tik Tok Nhận 50k',
  'Cho Thuê & Mượn Giao Lưu Acc Giá Hợp Lý',
].join('\n');

// Thong tin mac dinh cua shop - co the doi qua bien moi truong hoac trong trang /admin/settings
const SHOP_DEFAULTS = {
  name: process.env.SHOP_NAME || 'Shop Acc Nduc244',
  tagline: process.env.SHOP_TAGLINE || 'Shop Cho Thuê & Mượn Acc Free Fire Uy Tín - Chất Lượng 24/7',
  contact: process.env.SHOP_CONTACT || `Zalo hỗ trợ: ${OWNER_PHONE}`,
  zalo: process.env.SHOP_ZALO || OWNER_PHONE,
  facebook: process.env.SHOP_FB || 'https://facebook.com',
  groupTitle: process.env.SHOP_GROUP_TITLE || 'ACC FREEFIRE CHẤT',
  banner: '/static/images/hero-banner.jpg',
  notice: DEFAULT_NOTICE,
  bank: {
    bin: process.env.BANK_BIN || '',
    name: process.env.BANK_NAME || 'MB Bank',
    account: process.env.BANK_ACCOUNT || '0000000000',
    owner: process.env.BANK_OWNER || 'TEN CHU TAI KHOAN',
  },
};

function buildShopConfig() {
  const s = db.getSettings();
  const noticeText = s.notice !== undefined ? s.notice : SHOP_DEFAULTS.notice;
  return {
    name: s.shop_name || SHOP_DEFAULTS.name,
    tagline: s.shop_tagline || SHOP_DEFAULTS.tagline,
    contact: s.shop_contact || SHOP_DEFAULTS.contact,
    zalo: s.zalo || SHOP_DEFAULTS.zalo,
    facebook: s.facebook || SHOP_DEFAULTS.facebook,
    groupTitle: s.group_title || SHOP_DEFAULTS.groupTitle,
    banner:
      s.banner && (s.banner.startsWith('/uploads/') || s.banner.startsWith('https://') || s.banner.startsWith('http://'))
        ? s.banner
        : null,
    googleClientId: (s.google_client_id || process.env.GOOGLE_CLIENT_ID || '').trim(),
    googleVerification: (s.google_site_verification || process.env.GOOGLE_SITE_VERIFICATION || '').trim(),
    noticeText,
    notices: noticeText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
    bank: {
      bin: s.bank_bin !== undefined ? s.bank_bin : SHOP_DEFAULTS.bank.bin,
      name: s.bank_name || SHOP_DEFAULTS.bank.name,
      account: s.bank_account || SHOP_DEFAULTS.bank.account,
      owner: s.bank_owner || SHOP_DEFAULTS.bank.owner,
    },
  };
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
// Luon tin cay 1 lop proxy (Serveo / Caddy / Nginx) de rate-limit hoat dong chuan
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // Google Sign-In popup can COOP same-origin-allow-popups & strict-origin-when-cross-origin
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { maxAge: '7d' }));
app.use(express.urlencoded({ extended: false }));

// Secret cho session: tu sinh va luu lai neu chua co
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(__dirname, '.session-secret');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}

app.use(
  session({
    name: 'sid',
    secret: sessionSecret(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === '1',
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  })
);

// Dem so phien truy cap thuc te trong 10 phut gan nhat
const activeVisitors = new Map();
const VISITOR_TTL_MS = 10 * 60 * 1000;

function trackVisitor(req) {
  const now = Date.now();
  const key = req.sessionID || req.ip || 'anon';
  activeVisitors.set(key, now);
  if (activeVisitors.size > 500 || Math.random() < 0.1) {
    for (const [k, ts] of activeVisitors) {
      if (now - ts > VISITOR_TTL_MS) activeVisitors.delete(k);
    }
  }
  return Math.max(1, activeVisitors.size);
}

const fmt = (n) => Number(n).toLocaleString('vi-VN') + ' đ';
const fmtTime = (raw, dateOnly = false) => {
  if (!raw) return '';
  const s = String(raw).trim();
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return s.slice(0, dateOnly ? 10 : 16);
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .formatToParts(d)
    .reduce((acc, p) => ((acc[p.type] = p.value), acc), {});
  const dateStr = `${parts.day}/${parts.month}/${parts.year}`;
  return dateOnly ? dateStr : `${parts.hour}:${parts.minute} · ${dateStr}`;
};
const rarity = (price) =>
  price >= 10000000
    ? { k: 'legend', label: 'VIP Huyền Thoại' }
    : price >= 5000000
      ? { k: 'epic', label: 'Siêu Phẩm' }
      : price >= 2000000
        ? { k: 'rare', label: 'Acc Ngon' }
        : { k: 'common', label: 'Giá Rẻ' };

const imgUrl = (img, fallback = '/static/images/acc-showcase.jpg') => {
  if (!img) return fallback;
  if (img.startsWith('/') || img.startsWith('http://') || img.startsWith('https://')) return img;
  return '/uploads/' + img;
};

app.use((req, res, next) => {
  res.locals.shop = buildShopConfig();
  res.locals.fmt = fmt;
  res.locals.fmtTime = fmtTime;
  res.locals.rarity = rarity;
  res.locals.imgUrl = imgUrl;
  res.locals.path = req.path;
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = req.get('host') || 'shopnduc244.onrender.com';
  res.locals.siteUrl = (process.env.SITE_URL || `${proto}://${host}`).replace(/\/+$/, '');
  res.locals.onlineCount = trackVisitor(req);
  next();
});
app.use(loadUser);
app.use(csrfToken);
// Form upload anh (multipart) o /admin, /staff va /feedback: multer doc body truoc roi router goi csrfCheck.
app.use((req, res, next) => {
  if ((req.path.startsWith('/admin') || req.path.startsWith('/staff') || req.path === '/feedback') && req.is('multipart/form-data')) return next();
  csrfCheck(req, res, next);
});

// SEO: robots.txt & sitemap.xml dong cho Google Search Console
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /staff',
      'Disallow: /me',
      'Disallow: /login',
      `Sitemap: ${res.locals.siteUrl}/sitemap.xml`,
    ].join('\n')
  );
});

app.get('/sitemap.xml', (req, res) => {
  const base = res.locals.siteUrl;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const urls = [
    { loc: `${base}/`, priority: '1.0', freq: 'daily' },
    { loc: `${base}/feedback`, priority: '0.8', freq: 'daily' },
    { loc: `${base}/gdv`, priority: '0.8', freq: 'weekly' },
  ];
  const cats = db.prepare('SELECT id FROM categories ORDER BY sort_order ASC, id ASC').all();
  for (const c of cats) {
    urls.push({ loc: `${base}/?cat=${c.id}`, priority: '0.8', freq: 'daily' });
  }
  const accs = db
    .prepare("SELECT id, created_at FROM accounts WHERE status = 'available' ORDER BY id DESC LIMIT 500")
    .all();
  for (const a of accs) {
    urls.push({ loc: `${base}/acc/${a.id}`, priority: '0.7', freq: 'weekly', lastmod: (a.created_at || '').slice(0, 10) });
  }
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map(
        (u) =>
          `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ''}<changefreq>${u.freq}</changefreq><priority>${u.priority}</priority></url>`
      )
      .join('\n') +
    '\n</urlset>';
  res.type('application/xml').send(xml);
});

app.use('/admin', require('./routes/admin'));
app.use('/staff', require('./routes/staff'));
app.use('/', require('./routes/public'));
app.use('/', require('./routes/user'));

app.use((req, res) => {
  res.status(404).render('error', { title: '404', message: 'Không tìm thấy trang bạn yêu cầu.' });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Lỗi', message: 'Có lỗi xảy ra, vui lòng thử lại sau.' });
});

// Khoi tao tai khoan Chu shop ('admin'), cap nhat SDT & gan quyen so huu du lieu goc
(function seedInitial() {
  let owner = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
  if (!owner) {
    const username = process.env.ADMIN_USER || 'admin';
    const generated = !process.env.ADMIN_PASS;
    const password = process.env.ADMIN_PASS || crypto.randomBytes(6).toString('hex');
    const id = db
      .prepare(
        "INSERT INTO users (username, password_hash, role, display_name, phone, badge, note, show_gdv) VALUES (?, ?, 'admin', ?, ?, ?, ?, 1)"
      )
      .run(
        username,
        bcrypt.hashSync(password, 10),
        'Chủ Shop Admin',
        OWNER_PHONE,
        'Chủ Shop · Quản Trị Tối Cao',
        'Quản lý cho thuê, mượn & bảo lãnh mọi giao dịch tại shop'
      ).lastInsertRowid;
    owner = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    console.log('\n=== TAI KHOAN CHU SHOP ADMIN DA DUOC TAO ===');
    console.log('Trang admin : /admin/login');
    console.log('Tai khoan   :', username);
    console.log('Mat khau    :', password, generated ? '(tu sinh - hay dang nhap va ghi lai)' : '');
    console.log('============================================\n');
  } else {
    // Dien thong tin GDV mac dinh cho Chu shop neu chua co hoac con SDT cu
    const nextName = owner.display_name || 'Chủ Shop Admin';
    const nextPhone = !owner.phone || owner.phone === '0777648722' ? OWNER_PHONE : owner.phone;
    const nextBadge = owner.badge || 'Chủ Shop · Quản Trị Tối Cao';
    const nextNote =
      !owner.note || /nạp tiền|thu mua/i.test(owner.note)
        ? 'Chủ shop quản lý cho thuê, mượn & bảo lãnh mọi giao dịch uy tín tại shop'
        : owner.note;
    db.prepare('UPDATE users SET display_name = ?, phone = ?, badge = ?, note = ? WHERE id = ?').run(
      nextName,
      nextPhone,
      nextBadge,
      nextNote,
      owner.id
    );
  }

  // Cap nhat SDT & ten shop mac dinh neu chua doi rieng
  const s = db.getSettings();
  if (s.shop_name === 'Shop Acc FF' || s.shop_name === 'Shop Nduc') db.setSetting('shop_name', 'Shop Acc Nduc244');
  if (s.zalo === '0777648722') db.setSetting('zalo', OWNER_PHONE);
  if (s.shop_contact && s.shop_contact.includes('0777648722')) {
    db.setSetting('shop_contact', s.shop_contact.replace(/0777648722/g, OWNER_PHONE));
  }
  if (s.notice && s.notice.includes('0777648722')) {
    db.setSetting('notice', s.notice.replace(/0777648722/g, OWNER_PHONE));
  }
  if (s.notice && /Mua\s*(?:Or|hoặc|\/)?\s*Bán|Thu Mua|Mua Acc/i.test(s.notice)) {
    db.setSetting(
      'notice',
      s.notice
        .replace(/Thu\s+Mua\s+Bán/gi, 'Cho Thuê & Mượn')
        .replace(/Mua\s+Or\s+Bán/gi, 'Thuê Hoặc Mượn')
        .replace(/Mua\s+hoặc\s+Bán/gi, 'Thuê Hoặc Mượn')
        .replace(/Mua\s*\/\s*Bán/gi, 'Thuê / Mượn')
        .replace(/Mua\s+Bán/gi, 'Cho Thuê & Mượn')
        .replace(/Mua\s+Acc/gi, 'Thuê / Mượn Acc')
    );
  }

  const catCount = db.prepare('SELECT COUNT(*) c FROM categories').get().c;
  if (catCount === 0) {
    const defaultCats = [
      ['ACC Dưới 2m', '/static/images/cat-duoi-2m.jpg', 1],
      ['ACC 2m-5m', '/static/images/cat-2m-5m.jpg', 2],
      ['ACC 5m-10m', '/static/images/cat-5m-10m.jpg', 3],
      ['Acc 10m-30m', '/static/images/cat-10m-30m.jpg', 4],
      ['Acc Trên 30m', '/static/images/cat-tren-30m.jpg', 5],
    ];
    const insCat = db.prepare('INSERT INTO categories (name, image, sort_order, created_by) VALUES (?, ?, ?, ?)');
    for (const [name, image, order] of defaultCats) {
      insCat.run(name, image, order, owner.id);
    }
  }

  // Gan quyen so huu cac danh muc & acc cu chua co created_by ve cho Chu shop
  db.prepare('UPDATE categories SET created_by = ? WHERE created_by IS NULL').run(owner.id);
  db.prepare('UPDATE accounts SET created_by = ? WHERE created_by IS NULL').run(owner.id);
})();

  const server = app.listen(PORT, () => {
    console.log(
      `${buildShopConfig().name} dang chay tai http://localhost:${PORT} (Cloud storage: ${cloud.isEnabled() ? 'ON - Cloudinary' : 'OFF - Local disk'})`
    );
  });

  // Dong bo ban sao luu DB cuoi cung len Cloudinary truoc khi Render ngu / khoi dong lai
  let shuttingDown = false;
  async function gracefulShutdown(sig) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Nhan tin hieu ${sig}, dang luu du lieu truoc khi tat...`);
    try {
      await db.flushSync();
    } catch (err) {
      console.error('[server] Loi flushSync:', err.message);
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
  }
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

boot().catch((err) => {
  console.error('Loi khoi dong server:', err);
  process.exit(1);
});
