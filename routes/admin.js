const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const rateLimit = require('express-rate-limit');
const { OAuth2Client } = require('google-auth-library');
const db = require('../lib/db');
const cloud = require('../lib/cloud');
const { encrypt, decrypt } = require('../lib/crypto');
const { flash, requireOwner, csrfCheck } = require('../lib/middleware');

const router = express.Router();
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const PRESET_CAT_BANNERS = [
  { label: 'Banner FF Dưới 2M', url: '/static/images/cat-duoi-2m.jpg' },
  { label: 'Banner FF 2M - 5M', url: '/static/images/cat-2m-5m.jpg' },
  { label: 'Banner FF 5M - 10M', url: '/static/images/cat-5m-10m.jpg' },
  { label: 'Banner FF 10M - 30M', url: '/static/images/cat-10m-30m.jpg' },
  { label: 'Banner FF Trên 30M', url: '/static/images/cat-tren-30m.jpg' },
];

const MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, Boolean(MIME_EXT[file.mimetype])),
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    flash(req, 'error', 'Thử sai quá nhiều lần, vui lòng quay lại sau 15 phút.');
    res.redirect('/admin/login');
  },
});

const uploadMw = upload.fields([
  { name: 'demo_image', maxCount: 1 },
  { name: 'detail_images', maxCount: 20 },
  { name: 'detail_image', maxCount: 1 },
  { name: 'images', maxCount: 8 },
]);
router.use((req, res, next) => {
  uploadMw(req, res, (err) => {
    if (!err) return next();
    console.error('Admin upload error:', err.message);
    if ((req.headers.accept || '').includes('application/json')) {
      return res.status(400).json({ ok: false, error: 'Lỗi tải ảnh: ' + err.message });
    }
    flash(req, 'error', 'Lỗi tải ảnh: ' + err.message);
    res.redirect(req.get('referer') || '/admin');
  });
});
router.use(csrfCheck);
router.use((req, res, next) => {
  res.locals.admin = true;
  next();
});

async function saveMemFile(file) {
  return cloud.saveImageFile(file);
}

function getUploadedList(req, field) {
  if (!req.files) return [];
  if (Array.isArray(req.files)) return req.files;
  return req.files[field] || [];
}

function getAllUploaded(req) {
  if (!req.files) return [];
  if (Array.isArray(req.files)) return req.files;
  return Object.values(req.files).flat();
}

function cleanupUploaded(req) {
  getAllUploaded(req).forEach((f) => removeImage(f.filename));
}

function removeImage(name) {
  cloud.removeImage(name);
}

function dropIfUnused(name) {
  if (!name || name.startsWith('/')) return;
  const bannerVal = name.startsWith('http') ? name : '/uploads/' + name;
  const used =
    db.prepare('SELECT 1 FROM account_images WHERE filename = ?').get(name) ||
    db.prepare('SELECT 1 FROM accounts WHERE image = ?').get(name) ||
    db.prepare('SELECT 1 FROM categories WHERE image = ?').get(name) ||
    db.prepare("SELECT 1 FROM settings WHERE key = 'banner' AND value = ?").get(bannerVal);
  if (!used) removeImage(name);
}

function canEditRecord(user, record) {
  if (!user || !record) return false;
  if (user.role === 'admin') return true;
  return user.role === 'staff' && record.created_by === user.id;
}

/* ---------- Dang nhap CHI DUY NHAT cho Chu shop ('admin') ---------- */
router.get('/login', (req, res) => {
  if (req.user && req.user.role === 'admin') return res.redirect('/admin');
  res.render('admin/login', { title: 'Đăng nhập Chủ Shop' });
});

router.post('/login', loginLimiter, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get((req.body.username || '').trim());
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password_hash)) {
    flash(req, 'error', 'Sai thông tin đăng nhập quản trị.');
    return res.redirect('/admin/login');
  }
  if (u.role !== 'admin') {
    flash(req, 'error', 'Trang /admin chỉ dành cho Chủ Shop. Giao dịch viên vui lòng đăng nhập bằng Google ngoài trang chủ.');
    return res.redirect('/admin/login');
  }
  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.userId = u.id;
    res.redirect('/admin');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin/login'));
});

/* ---------- Dang nhap Chu Shop bang Google tai /admin/login ---------- */
const adminGoogleClients = new Map();
function getAdminGoogleClient(clientId) {
  if (!adminGoogleClients.has(clientId)) adminGoogleClients.set(clientId, new OAuth2Client(clientId));
  return adminGoogleClients.get(clientId);
}

router.post('/auth/google', loginLimiter, async (req, res) => {
  const fail = (status, error) => res.status(status).json({ ok: false, error });
  const clientId = res.locals.shop.googleClientId;
  if (!clientId) return fail(503, 'Chưa cấu hình Google OAuth Client ID.');
  const credential = String(req.body.credential || '');
  if (!credential) return fail(400, 'Thiếu thông tin xác thực từ Google.');

  let payload;
  try {
    const ticket = await getAdminGoogleClient(clientId).verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch (e) {
    return fail(401, 'Xác thực Google thất bại, vui lòng thử lại.');
  }
  if (!payload || !payload.sub || !payload.email_verified) return fail(403, 'Email Google chưa được xác minh.');

  const email = String(payload.email || '').trim().toLowerCase();
  const avatar = String(payload.picture || '').startsWith('https://') ? String(payload.picture).slice(0, 500) : '';
  const owner = db
    .prepare("SELECT * FROM users WHERE role = 'admin' AND (google_id = ? OR (email != '' AND LOWER(email) = ?)) LIMIT 1")
    .get(payload.sub, email);

  if (!owner) {
    return fail(
      403,
      `Email ${email} không phải Gmail Chủ Shop. Nếu đây là Gmail của bạn, hãy đăng nhập /admin/login bằng mật khẩu 1 lần rồi lưu Gmail này trong mục Giao diện & Thông báo.`
    );
  }

  // Luu avatar cho Chu shop (tranh xung dot google_id neu cung Gmail tung dung thu o tai khoan khac)
  const subUsedByOther = db.prepare('SELECT id FROM users WHERE google_id = ? AND id != ?').get(payload.sub, owner.id);
  if (!subUsedByOther) {
    db.prepare('UPDATE users SET google_id = ?, email = ?, avatar = ? WHERE id = ?').run(payload.sub, email, avatar, owner.id);
  } else {
    db.prepare('UPDATE users SET email = ?, avatar = ? WHERE id = ?').run(email, avatar, owner.id);
  }

  req.session.regenerate((err) => {
    if (err) return fail(500, 'Không tạo được phiên đăng nhập.');
    req.session.userId = owner.id;
    res.json({ ok: true, redirect: '/admin' });
  });
});

// Toan bo cac route /admin/* ben duoi CHI DUY NHAT Chu shop ('admin') moi duoc phep vao
router.use(requireOwner);

/* ---------- Tong quan ---------- */
router.get('/', (req, res) => {
  const one = (sql, ...p) => db.prepare(sql).get(...p).c;
  if (req.user.role === 'admin') {
    const stats = {
      available: one("SELECT COUNT(*) c FROM accounts WHERE status='available'"),
      sold: one("SELECT COUNT(*) c FROM accounts WHERE status='sold'"),
      users: one("SELECT COUNT(*) c FROM users WHERE role='user'"),
      staff: one("SELECT COUNT(*) c FROM users WHERE role='staff'"),
      revenue: db.prepare('SELECT COALESCE(SUM(price),0) c FROM orders').get().c,
      pendingDeposits: one("SELECT COUNT(*) c FROM deposits WHERE status='pending'"),
    };
    const orders = db
      .prepare(
        `SELECT o.id, o.title, o.price, o.created_at, u.username,
                COALESCE(NULLIF(s.display_name,''), s.username, 'Chủ Shop') AS seller_name
         FROM orders o
         JOIN users u ON u.id = o.user_id
         LEFT JOIN accounts a ON a.id = o.account_id
         LEFT JOIN users s ON s.id = a.created_by
         ORDER BY o.id DESC LIMIT 8`
      )
      .all();
    return res.render('admin/dashboard', { title: 'Tổng quan Chủ Shop', stats, orders, health: db.healthReport() });
  }

  const stats = {
    myAvailable: one("SELECT COUNT(*) c FROM accounts WHERE status='available' AND created_by = ?", req.user.id),
    mySold: one("SELECT COUNT(*) c FROM accounts WHERE status='sold' AND created_by = ?", req.user.id),
    myCategories: one('SELECT COUNT(*) c FROM categories WHERE created_by = ?', req.user.id),
  };
  const orders = db
    .prepare(
      `SELECT o.id, o.title, o.price, o.created_at, u.username
       FROM orders o
       JOIN accounts a ON a.id = o.account_id
       JOIN users u ON u.id = o.user_id
       WHERE a.created_by = ?
       ORDER BY o.id DESC LIMIT 8`
    )
    .all(req.user.id);
  res.render('admin/dashboard', { title: 'Tổng quan Giao dịch viên', stats, orders });
});

/* ---------- Danh muc ---------- */
router.get('/categories', (req, res) => {
  const categories = db
    .prepare(
      `SELECT c.*,
              COALESCE(NULLIF(u.display_name,''), u.username, 'Chủ Shop') AS creator_name,
              u.role AS creator_role,
              (SELECT COUNT(*) FROM accounts a WHERE a.category_id = c.id) AS n
       FROM categories c
       LEFT JOIN users u ON u.id = c.created_by
       ORDER BY c.sort_order ASC, c.id ASC`
    )
    .all()
    .map((c) => ({ ...c, canManage: canEditRecord(req.user, c) }));
  res.render('admin/categories', { title: 'Danh mục Free Fire', categories, presets: PRESET_CAT_BANNERS });
});

router.post('/categories', async (req, res) => {
  const name = (req.body.name || '').trim().slice(0, 50);
  const sortOrder = parseInt(req.body.sort_order, 10) || 0;
  const imgFiles = getUploadedList(req, 'images');
  const preset = (req.body.preset_image || '').trim();

  if (!name) {
    flash(req, 'error', 'Nhập tên danh mục.');
  } else if (db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) {
    flash(req, 'error', 'Danh mục đã tồn tại.');
  } else {
    try {
      const uploaded = imgFiles[0] ? await saveMemFile(imgFiles[0]) : null;
      const image = uploaded || (PRESET_CAT_BANNERS.some((p) => p.url === preset) ? preset : PRESET_CAT_BANNERS[0].url);
      db.prepare('INSERT INTO categories (name, image, sort_order, created_by) VALUES (?, ?, ?, ?)').run(
        name,
        image,
        sortOrder,
        req.user.id
      );
      flash(req, 'ok', 'Đã thêm danh mục mới.');
    } catch (e) {
      console.error(e);
      flash(req, 'error', 'Tải ảnh danh mục thất bại.');
    }
  }
  res.redirect('/admin/categories');
});

router.post('/categories/:id/update', async (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  const imgFiles = getUploadedList(req, 'images');
  if (!cat) return res.redirect('/admin/categories');
  if (!canEditRecord(req.user, cat)) {
    flash(req, 'error', 'Bạn không có quyền sửa danh mục của Chủ Shop hoặc Admin khác.');
    return res.redirect('/admin/categories');
  }

  const name = (req.body.name || '').trim().slice(0, 50) || cat.name;
  const sortOrder = parseInt(req.body.sort_order, 10) || 0;
  const preset = (req.body.preset_image || '').trim();

  const dup = db.prepare('SELECT 1 FROM categories WHERE name = ? AND id != ?').get(name, cat.id);
  if (dup) {
    flash(req, 'error', 'Tên danh mục bị trùng.');
    return res.redirect('/admin/categories');
  }

  let uploaded = null;
  try {
    uploaded = imgFiles[0] ? await saveMemFile(imgFiles[0]) : null;
  } catch (e) {
    console.error(e);
    flash(req, 'error', 'Tải ảnh danh mục thất bại.');
    return res.redirect('/admin/categories');
  }
  let nextImage = cat.image;
  if (uploaded) nextImage = uploaded;
  else if (PRESET_CAT_BANNERS.some((p) => p.url === preset)) nextImage = preset;

  db.prepare('UPDATE categories SET name = ?, image = ?, sort_order = ? WHERE id = ?').run(name, nextImage, sortOrder, cat.id);
  if (uploaded && cat.image && cat.image !== nextImage) dropIfUnused(cat.image);
  flash(req, 'ok', 'Đã cập nhật danh mục.');
  res.redirect('/admin/categories');
});

router.post('/categories/:id/delete', (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!cat) return res.redirect('/admin/categories');
  if (!canEditRecord(req.user, cat)) {
    flash(req, 'error', 'Bạn không có quyền xoá danh mục của Chủ Shop hoặc Admin khác.');
    return res.redirect('/admin/categories');
  }
  if (req.user.role !== 'admin') {
    const hasOthersAcc = db
      .prepare('SELECT 1 FROM accounts WHERE category_id = ? AND (created_by IS NULL OR created_by != ?) LIMIT 1')
      .get(cat.id, req.user.id);
    if (hasOthersAcc) {
      flash(req, 'error', 'Không thể xoá danh mục đang chứa acc của Chủ Shop hoặc Admin khác.');
      return res.redirect('/admin/categories');
    }
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
  if (cat.image) dropIfUnused(cat.image);
  flash(req, 'ok', 'Đã xoá danh mục.');
  res.redirect('/admin/categories');
});

/* ---------- Quan ly acc (Tach rieng Anh Demo & Anh Chi Tiet) ---------- */
router.get('/accounts', (req, res) => {
  const status = req.query.status === 'sold' ? 'sold' : 'available';
  const scope = req.query.scope === 'all' ? 'all' : req.query.scope === 'mine' ? 'mine' : req.user.role === 'admin' ? 'all' : 'mine';

  const where = ['a.status = ?'];
  const params = [status];
  if (scope === 'mine') {
    where.push('a.created_by = ?');
    params.push(req.user.id);
  }

  const accounts = db
    .prepare(
      `SELECT a.id, a.title, a.price, a.image, a.status, a.created_at, a.created_by,
              c.name AS category,
              (SELECT COUNT(*) FROM account_images ai WHERE ai.account_id = a.id) AS detail_count,
              COALESCE(NULLIF(u.display_name,''), u.username, 'Chủ Shop') AS creator_name,
              u.role AS creator_role
       FROM accounts a
       LEFT JOIN categories c ON c.id = a.category_id
       LEFT JOIN users u ON u.id = a.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY a.id DESC LIMIT 300`
    )
    .all(...params)
    .map((a) => ({ ...a, canManage: canEditRecord(req.user, a) }));

  res.render('admin/accounts', { title: 'Quản lý acc', accounts, status, scope });
});

function nextMsForCategory(catId) {
  const rows = catId
    ? db.prepare('SELECT title FROM accounts WHERE category_id = ?').all(catId)
    : db.prepare('SELECT title FROM accounts WHERE category_id IS NULL').all();
  let max = 0;
  for (const r of rows) {
    const m = String(r.title || '').match(/^MS(\d+)/i);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return 'MS' + String(Math.max(max, rows.length) + 1).padStart(3, '0');
}

function buildCatCodes(categories) {
  const map = { '': nextMsForCategory(null) };
  for (const c of categories) map[String(c.id)] = nextMsForCategory(c.id);
  return map;
}

router.get('/accounts/new', (req, res) => {
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all();
  const defaultCat = parseInt(req.query.cat, 10) || null;
  const catCodes = buildCatCodes(categories);
  res.render('admin/account-form', {
    title: 'Đăng acc mới',
    acc: null,
    categories,
    detailImages: [],
    defaultCat,
    catCodes,
    nextCode: catCodes[defaultCat ? String(defaultCat) : ''],
  });
});

function readForm(req) {
  const category_id = parseInt(req.body.category_id, 10) || null;
  const title = (req.body.title || '').trim().slice(0, 120) || nextMsForCategory(category_id);
  const price = parseInt(req.body.price, 10);
  const description = (req.body.description || '').trim().slice(0, 4000);
  const error = !Number.isInteger(price) || price < 0 ? 'Giá không hợp lệ.' : null;
  return { title, price, description, category_id, error };
}

router.post('/accounts', async (req, res) => {
  const wantsJson = (req.headers.accept || '').includes('application/json');
  const fail = (msg) => {
    if (wantsJson) return res.status(400).json({ ok: false, error: msg });
    flash(req, 'error', msg);
    return res.redirect('/admin/accounts/new');
  };

  const f = readForm(req);
  const demoFiles = getUploadedList(req, 'demo_image');
  const detailFiles = getUploadedList(req, 'detail_images');
  const demoMem = demoFiles[0] || detailFiles[0] || null;

  if (f.error || !demoMem) return fail(f.error || 'Vui lòng tải lên ít nhất 1 Ảnh Demo cho acc.');
  if (f.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(f.category_id)) {
    return fail('Danh mục không tồn tại (có thể vừa bị xoá).');
  }

  const written = [];
  let newId;
  try {
    const demoFilename = await saveMemFile(demoMem);
    written.push(demoFilename);
    const detailNames = [];
    for (const file of detailFiles) {
      const n = await saveMemFile(file);
      written.push(n);
      detailNames.push(n);
    }

    const insert = db.prepare(
      'INSERT INTO accounts (category_id, created_by, title, description, price, image, login_enc) VALUES (?,?,?,?,?,?,?)'
    );
    const insDetail = db.prepare('INSERT INTO account_images (account_id, filename, position) VALUES (?,?,?)');
    const defaultNote = `Liên hệ Zalo ${res.locals.shop.zalo} kèm mã ${f.title} để nhận bàn giao tài khoản.`;
    db.transaction(() => {
      newId = insert
        .run(f.category_id, req.user.id, f.title, f.description, f.price, demoFilename, encrypt(defaultNote))
        .lastInsertRowid;
      detailNames.forEach((name, i) => insDetail.run(newId, name, i));
    })();
  } catch (e) {
    console.error(e);
    written.forEach(removeImage);
    return fail('Lưu acc thất bại, không có dữ liệu nào bị ghi. Vui lòng thử lại.');
  }

  if (wantsJson) return res.json({ ok: true, id: newId, title: f.title });
  flash(req, 'ok', `Đã đăng acc ${f.title} (1 ảnh Demo + ${detailFiles.length} ảnh Chi tiết).`);
  res.redirect('/admin/accounts');
});

router.post('/accounts/:id/detail-image', async (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc || acc.status !== 'available') return res.status(403).json({ ok: false, error: 'Không thể thêm ảnh cho acc này.' });
  const file = getUploadedList(req, 'detail_image')[0] || getUploadedList(req, 'detail_images')[0];
  if (!file) return res.status(400).json({ ok: false, error: 'Thiếu file ảnh chi tiết.' });
  let filename;
  try {
    filename = await saveMemFile(file);
    const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) m FROM account_images WHERE account_id = ?').get(acc.id).m;
    db.prepare('INSERT INTO account_images (account_id, filename, position) VALUES (?,?,?)').run(acc.id, filename, maxPos + 1);
    return res.json({ ok: true, filename });
  } catch (e) {
    if (filename) removeImage(filename);
    return res.status(500).json({ ok: false, error: 'Lưu ảnh thất bại.' });
  }
});

router.get('/accounts/:id/edit', (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc) return res.redirect('/admin/accounts');
  if (!canEditRecord(req.user, acc)) {
    flash(req, 'error', 'Bạn chỉ được phép xem/sửa acc do chính bạn đăng lên.');
    return res.redirect('/admin/accounts');
  }
  if (acc.status === 'sold') {
    flash(req, 'error', 'Acc đã bán không thể sửa (thông tin đã giao cho khách).');
    return res.redirect('/admin/accounts?status=sold');
  }
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all();
  const detailImages = db
    .prepare('SELECT id, filename FROM account_images WHERE account_id = ? ORDER BY position, id')
    .all(acc.id);
  res.render('admin/account-form', {
    title: `Sửa ${acc.title}`,
    acc,
    categories,
    detailImages,
    defaultCat: acc.category_id,
    catCodes: buildCatCodes(categories),
    nextCode: acc.title,
  });
});

router.post('/accounts/:id', async (req, res) => {
  const wantsJson = (req.headers.accept || '').includes('application/json');
  const fail = (msg, redir = '/admin/accounts') => {
    if (wantsJson) return res.status(400).json({ ok: false, error: msg });
    flash(req, 'error', msg);
    return res.redirect(redir);
  };

  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc) return fail('Không tìm thấy acc.');
  if (!canEditRecord(req.user, acc)) return fail('Bạn không có quyền sửa acc của Chủ Shop hoặc Admin khác.');
  if (acc.status === 'sold') return fail('Acc đã bán không thể sửa.', '/admin/accounts?status=sold');

  const f = readForm(req);
  if (!f.error && f.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(f.category_id)) {
    f.error = 'Danh mục không tồn tại (có thể vừa bị xoá).';
  }
  if (f.error) return fail(f.error, `/admin/accounts/${acc.id}/edit`);

  const demoFiles = getUploadedList(req, 'demo_image');
  const detailFiles = getUploadedList(req, 'detail_images');
  const removeIds = [].concat(req.body.remove_img || []).map(Number).filter(Number.isInteger);
  const removedNames = [];
  const written = [];

  try {
    const nextDemo = demoFiles[0] ? await saveMemFile(demoFiles[0]) : acc.image;
    if (demoFiles[0]) written.push(nextDemo);
    const detailNames = [];
    for (const file of detailFiles) {
      const n = await saveMemFile(file);
      written.push(n);
      detailNames.push(n);
    }

    db.transaction(() => {
      const fresh = db.prepare('SELECT status FROM accounts WHERE id = ?').get(acc.id);
      if (!fresh || fresh.status !== 'available') throw new Error('SOLD_DURING_EDIT');
      for (const imgId of removeIds) {
        const row = db.prepare('SELECT * FROM account_images WHERE id = ? AND account_id = ?').get(imgId, acc.id);
        if (row) {
          db.prepare('DELETE FROM account_images WHERE id = ?').run(row.id);
          removedNames.push(row.filename);
        }
      }
      const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) m FROM account_images WHERE account_id = ?').get(acc.id).m;
      const insDetail = db.prepare('INSERT INTO account_images (account_id, filename, position) VALUES (?,?,?)');
      detailNames.forEach((name, i) => insDetail.run(acc.id, name, maxPos + 1 + i));

      db.prepare('UPDATE accounts SET category_id=?, title=?, description=?, price=?, image=? WHERE id=?').run(
        f.category_id, f.title, f.description, f.price, nextDemo, acc.id
      );
    })();

    if (demoFiles[0] && acc.image && acc.image !== nextDemo) dropIfUnused(acc.image);
    removedNames.forEach(dropIfUnused);
  } catch (e) {
    written.forEach(removeImage);
    return fail(e.message === 'SOLD_DURING_EDIT' ? 'Acc vừa được khách mua, không thể sửa nữa.' : 'Lưu thay đổi thất bại.');
  }

  if (wantsJson) return res.json({ ok: true, id: acc.id, title: f.title });
  flash(req, 'ok', 'Đã cập nhật acc thành công.');
  res.redirect('/admin/accounts');
});

router.post('/accounts/:id/status', (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  const back = req.get('referer') || '/admin/accounts';
  if (!acc) return res.redirect('/admin/accounts');
  if (acc.status === 'available') {
    db.prepare("UPDATE accounts SET status = 'sold', sold_at = datetime('now') WHERE id = ?").run(acc.id);
    flash(req, 'ok', `Đã đánh dấu ${acc.title} là ĐÃ BÁN.`);
  } else {
    const hasWebOrder = db.prepare('SELECT 1 FROM orders WHERE account_id = ? LIMIT 1').get(acc.id);
    if (hasWebOrder) {
      flash(req, 'error', 'Acc đã có đơn hàng thanh toán trên web, không thể mở bán lại.');
      return res.redirect(back);
    }
    db.prepare("UPDATE accounts SET status = 'available', sold_at = NULL WHERE id = ?").run(acc.id);
    flash(req, 'ok', `Đã mở bán lại ${acc.title}.`);
  }
  res.redirect(back);
});

router.post('/accounts/:id/delete', (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc) return res.redirect('/admin/accounts');
  if (!canEditRecord(req.user, acc)) {
    flash(req, 'error', 'Bạn không có quyền xoá acc của Chủ Shop hoặc Admin khác.');
    return res.redirect('/admin/accounts');
  }
  if (acc.status === 'sold') {
    flash(req, 'error', 'Acc đã bán không thể xoá (còn lưu trong đơn hàng).');
    return res.redirect('/admin/accounts?status=sold');
  }
  const names = db.prepare('SELECT filename FROM account_images WHERE account_id = ?').all(acc.id).map((r) => r.filename);
  db.prepare('DELETE FROM accounts WHERE id = ?').run(acc.id);
  names.forEach(dropIfUnused);
  dropIfUnused(acc.image);
  flash(req, 'ok', 'Đã xoá acc.');
  res.redirect('/admin/accounts');
});

/* ---------- Doi mat khau ca nhan ---------- */
router.get('/password', (req, res) => res.render('admin/password', { title: 'Đổi mật khẩu' }));

router.post('/password', (req, res) => {
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(req.body.current || '', me.password_hash)) flash(req, 'error', 'Mật khẩu hiện tại không đúng.');
  else if ((req.body.password || '').length < 6) flash(req, 'error', 'Mật khẩu mới tối thiểu 6 ký tự.');
  else {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(req.body.password, 10), me.id);
    flash(req, 'ok', 'Đã đổi mật khẩu thành công.');
  }
  res.redirect('/admin/password');
});

/* ============================================================================
   CAC MUC CHI DUY NHAT CHU SHOP ('admin') MOI CO QUYEN TRUY CAP VA XU LY
   ============================================================================ */

router.get('/staff', requireOwner, (req, res) => {
  const admins = db
    .prepare(
      `SELECT u.id, u.username, u.email, u.avatar, u.google_id, u.role, u.banned, u.display_name, u.phone, u.facebook, u.badge, u.note, u.show_gdv, u.created_at,
              (SELECT COUNT(*) FROM accounts a WHERE a.created_by = u.id AND a.status = 'available') AS acc_available,
              (SELECT COUNT(*) FROM accounts a WHERE a.created_by = u.id AND a.status = 'sold') AS acc_sold
       FROM users u
       WHERE u.role IN ('admin', 'staff')
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.id ASC`
    )
    .all();
  res.render('admin/staff', { title: 'Quản lý Giao dịch viên & Quyền Staff', admins });
});

router.post('/staff', requireOwner, (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase().slice(0, 200);
  const displayName = (req.body.display_name || '').trim().slice(0, 60);
  const phone = (req.body.phone || '').trim().slice(0, 30);
  const facebook = (req.body.facebook || '').trim().slice(0, 200);
  const badge = (req.body.badge || '').trim().slice(0, 80) || 'Giao Dịch Viên Chính Thức';
  const note = (req.body.note || '').trim().slice(0, 200);
  const showGdv = req.body.show_gdv === '1' ? 1 : 0;

  const wantsJson = (req.headers.accept || '').includes('application/json');
  const fail = (msg) => {
    if (wantsJson) return res.status(400).json({ ok: false, error: msg });
    flash(req, 'error', msg);
    return res.redirect('/admin/staff');
  };

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail('Vui lòng nhập đúng địa chỉ Email Google của Giao dịch viên.');
  }

  let existing = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email);
  if (existing && existing.role === 'admin') {
    return fail('Email này đang là tài khoản Chủ Shop.');
  }

  let staffRow;
  if (existing) {
    db.prepare(
      "UPDATE users SET role = 'staff', display_name = ?, phone = ?, facebook = ?, badge = ?, note = ?, show_gdv = ? WHERE id = ?"
    ).run(displayName || existing.display_name || existing.username, phone, facebook, badge, note, showGdv, existing.id);
    staffRow = db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id);
  } else {
    let base = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 14);
    if (base.length < 4) base = ('gdv_' + base).slice(0, 14);
    let username = base;
    while (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
      username = base + '_' + crypto.randomInt(1000, 9999);
    }
    const newId = db.prepare(
      `INSERT INTO users (username, password_hash, role, email, display_name, phone, facebook, badge, note, show_gdv)
       VALUES (?, ?, 'staff', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      username,
      bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10),
      email,
      displayName || username,
      phone,
      facebook,
      badge,
      note,
      showGdv
    ).lastInsertRowid;
    staffRow = db.prepare('SELECT * FROM users WHERE id = ?').get(newId);
  }

  if (wantsJson) {
    return res.json({
      ok: true,
      staff: {
        id: staffRow.id,
        username: staffRow.username,
        email: staffRow.email,
        role: 'staff',
        banned: staffRow.banned,
        display_name: staffRow.display_name,
        phone: staffRow.phone,
        facebook: staffRow.facebook,
        badge: staffRow.badge,
        note: staffRow.note,
        show_gdv: staffRow.show_gdv,
        acc_available: 0,
        acc_sold: 0,
      },
    });
  }
  flash(req, 'ok', `Đã cấp quyền Staff (Giao dịch viên) cho ${staffRow.display_name} (${email}). Khi đăng nhập Google ngoài shop sẽ tự hiện chức năng Staff.`);
  res.redirect('/admin/staff');
});

router.post('/staff/:id/demote', requireOwner, (req, res) => {
  const target = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'staff'").get(req.params.id);
  if (!target) return res.redirect('/admin/staff');
  db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(target.id);
  flash(req, 'ok', `Đã thu hồi quyền Staff của ${target.display_name || target.email} về tài khoản Khách hàng thường.`);
  res.redirect('/admin/staff');
});

router.post('/staff/:id/update', requireOwner, (req, res) => {
  const target = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('admin', 'staff')").get(req.params.id);
  if (!target) return res.redirect('/admin/staff');

  const displayName = (req.body.display_name || '').trim().slice(0, 60) || target.username;
  const phone = (req.body.phone || '').trim().slice(0, 30);
  const facebook = (req.body.facebook || '').trim().slice(0, 200);
  const badge = (req.body.badge || '').trim().slice(0, 80);
  const note = (req.body.note || '').trim().slice(0, 200);
  const showGdv = req.body.show_gdv === '1' ? 1 : 0;
  const newPass = (req.body.new_password || '').trim();

  if (newPass && newPass.length < 6) {
    flash(req, 'error', 'Mật khẩu mới tối thiểu 6 ký tự.');
    return res.redirect('/admin/staff');
  }

  db.prepare(
    'UPDATE users SET display_name = ?, phone = ?, facebook = ?, badge = ?, note = ?, show_gdv = ? WHERE id = ?'
  ).run(displayName, phone, facebook, badge, note, showGdv, target.id);

  if (newPass) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(newPass, 10), target.id);
  }
  flash(req, 'ok', `Đã cập nhật thông tin của ${displayName}.`);
  res.redirect('/admin/staff');
});

router.post('/staff/:id/ban', requireOwner, (req, res) => {
  const target = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'staff'").get(req.params.id);
  if (!target) {
    flash(req, 'error', 'Không thể khoá tài khoản Chủ Shop.');
    return res.redirect('/admin/staff');
  }
  db.prepare('UPDATE users SET banned = 1 - banned WHERE id = ?').run(target.id);
  flash(req, 'ok', `Đã ${target.banned ? 'mở khoá' : 'tạm khoá'} Giao dịch viên ${target.display_name || target.username}.`);
  res.redirect('/admin/staff');
});

router.post('/staff/:id/delete', requireOwner, (req, res) => {
  const target = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'staff'").get(req.params.id);
  if (!target) {
    flash(req, 'error', 'Chỉ có thể xoá tài khoản Giao dịch viên phụ.');
    return res.redirect('/admin/staff');
  }
  db.transaction(() => {
    db.prepare('UPDATE accounts SET created_by = ? WHERE created_by = ?').run(req.user.id, target.id);
    db.prepare('UPDATE categories SET created_by = ? WHERE created_by = ?').run(req.user.id, target.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  })();
  flash(req, 'ok', `Đã xoá Giao dịch viên ${target.display_name || target.username} (các acc họ từng đăng được chuyển về Chủ Shop quản lý).`);
  res.redirect('/admin/staff');
});

router.get('/settings', requireOwner, (req, res) => {
  res.render('admin/settings', { title: 'Giao diện & Thông báo', ownerEmail: req.user.email || '' });
});

router.post('/settings', requireOwner, async (req, res) => {
  const fields = [
    ['shop_name', (req.body.shop_name || '').trim().slice(0, 60)],
    ['shop_tagline', (req.body.shop_tagline || '').trim().slice(0, 140)],
    ['group_title', (req.body.group_title || '').trim().slice(0, 60)],
    ['zalo', (req.body.zalo || '').trim().slice(0, 30)],
    ['facebook', (req.body.facebook || '').trim().slice(0, 200)],
    ['shop_contact', (req.body.shop_contact || '').trim().slice(0, 140)],
    ['notice', (req.body.notice || '').trim().slice(0, 2000)],
    ['bank_bin', (req.body.bank_bin || '').trim().slice(0, 10)],
    ['bank_name', (req.body.bank_name || '').trim().slice(0, 60)],
    ['bank_account', (req.body.bank_account || '').trim().slice(0, 30)],
    ['bank_owner', (req.body.bank_owner || '').trim().slice(0, 80)],
    ['google_client_id', (req.body.google_client_id || '').trim().slice(0, 200)],
    ['google_site_verification', (req.body.google_site_verification || '').trim().slice(0, 120)],
  ];
  for (const [k, v] of fields) {
    db.setSetting(k, v);
  }
  const ownerEmail = (req.body.owner_email || '').trim().toLowerCase().slice(0, 200);
  if (!ownerEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    const prevEmail = (req.user.email || '').toLowerCase();
    if (ownerEmail !== prevEmail) {
      db.prepare("UPDATE users SET email = ?, google_id = NULL WHERE id = ? AND role = 'admin'").run(ownerEmail, req.user.id);
    }
  }
  const imgFiles = getUploadedList(req, 'images');
  let uploaded = null;
  try {
    uploaded = imgFiles[0] ? await saveMemFile(imgFiles[0]) : null;
  } catch (e) {
    console.error(e);
  }
  if (uploaded) {
    db.setSetting('banner', uploaded.startsWith('http') ? uploaded : '/uploads/' + uploaded);
  } else if (req.body.reset_banner === '1') {
    db.setSetting('banner', '');
  }
  flash(req, 'ok', 'Đã lưu cài đặt giao diện & thông báo shop.');
  res.redirect('/admin/settings');
});

router.get('/deposits', requireOwner, (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const deposits = db
    .prepare(
      `SELECT d.*, u.username FROM deposits d JOIN users u ON u.id = d.user_id
       WHERE d.status = ? ORDER BY d.id DESC LIMIT 200`
    )
    .all(status);
  res.render('admin/deposits', { title: 'Duyệt nạp tiền', deposits, status });
});

router.post('/deposits/:id/:action(approve|reject)', requireOwner, (req, res) => {
  try {
    db.handleDeposit(req.params.id, req.params.action === 'approve');
    flash(req, 'ok', req.params.action === 'approve' ? 'Đã duyệt và cộng tiền.' : 'Đã từ chối lệnh nạp.');
  } catch (e) {
    flash(req, 'error', e.message);
  }
  res.redirect('/admin/deposits');
});

router.get('/users', requireOwner, (req, res) => {
  const users = db
    .prepare(
      "SELECT id, username, display_name, email, avatar, role, balance, banned, created_at FROM users WHERE role IN ('user','staff') ORDER BY CASE WHEN role='staff' THEN 0 ELSE 1 END, id DESC LIMIT 300"
    )
    .all();
  res.render('admin/users', { title: 'Thành viên & Số dư', users });
});

router.post('/users/:id/role', requireOwner, (req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('user','staff')").get(req.params.id);
  if (!u) return res.redirect('/admin/users');
  const nextRole = u.role === 'staff' ? 'user' : 'staff';
  db.prepare("UPDATE users SET role = ?, badge = CASE WHEN ? = 'staff' AND badge = '' THEN 'Giao Dịch Viên Chính Thức' ELSE badge END WHERE id = ?").run(
    nextRole,
    nextRole,
    u.id
  );
  flash(
    req,
    'ok',
    nextRole === 'staff'
      ? `Đã cấp quyền Staff (Giao dịch viên) cho ${u.display_name || u.email || u.username}. Khi vào trang chủ sẽ có thêm chức năng Staff!`
      : `Đã thu hồi quyền Staff của ${u.display_name || u.email || u.username} về Khách hàng thường.`
  );
  res.redirect('/admin/users');
});

router.post('/users/:id/balance', requireOwner, (req, res) => {
  const delta = parseInt(req.body.delta, 10);
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('user','staff')").get(req.params.id);
  if (!u || !Number.isInteger(delta) || delta === 0) {
    flash(req, 'error', 'Số tiền điều chỉnh không hợp lệ.');
  } else if (u.balance + delta < 0) {
    flash(req, 'error', 'Số dư không thể âm.');
  } else {
    db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(delta, u.id);
    flash(req, 'ok', `Đã cập nhật số dư của ${u.display_name || u.username}.`);
  }
  res.redirect('/admin/users');
});

router.post('/users/:id/ban', requireOwner, (req, res) => {
  db.prepare("UPDATE users SET banned = 1 - banned WHERE id = ? AND role IN ('user','staff')").run(req.params.id);
  flash(req, 'ok', 'Đã đổi trạng thái khoá tài khoản.');
  res.redirect('/admin/users');
});

router.get('/orders', requireOwner, (req, res) => {
  const orders = db
    .prepare(
      `SELECT o.id, o.title, o.price, o.created_at, u.username,
              COALESCE(NULLIF(s.display_name,''), s.username, 'Chủ Shop') AS seller_name
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN accounts a ON a.id = o.account_id
       LEFT JOIN users s ON s.id = a.created_by
       ORDER BY o.id DESC LIMIT 300`
    )
    .all();
  res.render('admin/orders', { title: 'Đơn hàng toàn shop', orders });
});

/* ---------- Quan ly & Tra loi Feedback (Chu Shop) ---------- */
router.get('/feedback', requireOwner, (req, res) => {
  const filter = ['all', 'unreplied', 'replied'].includes(req.query.filter) ? req.query.filter : 'all';
  const where =
    filter === 'unreplied'
      ? "WHERE COALESCE(TRIM(f.admin_reply), '') = ''"
      : filter === 'replied'
        ? "WHERE COALESCE(TRIM(f.admin_reply), '') != ''"
        : '';

  const items = db
    .prepare(
      `SELECT f.*,
              COALESCE(NULLIF(u.display_name,''), u.username, 'Ẩn danh') AS author_name,
              u.role AS author_role,
              u.email AS author_email
       FROM feedbacks f
       LEFT JOIN users u ON u.id = f.created_by
       ${where}
       ORDER BY f.id DESC LIMIT 200`
    )
    .all();

  const counts = {
    all: db.prepare('SELECT COUNT(*) c FROM feedbacks').get().c,
    unreplied: db.prepare("SELECT COUNT(*) c FROM feedbacks WHERE COALESCE(TRIM(admin_reply), '') = ''").get().c,
    replied: db.prepare("SELECT COUNT(*) c FROM feedbacks WHERE COALESCE(TRIM(admin_reply), '') != ''").get().c,
  };

  res.render('admin/feedback', { title: 'Quản lý & Trả lời Feedback', items, filter, counts });
});

router.post('/feedback/:id/reply', requireOwner, (req, res) => {
  const fb = db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(req.params.id);
  if (!fb) {
    flash(req, 'error', 'Không tìm thấy bài Feedback này.');
    return res.redirect('/admin/feedback');
  }
  const reply = (req.body.admin_reply || '').trim().slice(0, 1500);
  if (reply) {
    db.prepare("UPDATE feedbacks SET admin_reply = ?, replied_at = datetime('now') WHERE id = ?").run(reply, fb.id);
    flash(req, 'ok', `Đã lưu phản hồi của Chủ Shop cho Feedback #${fb.id}.`);
  } else {
    db.prepare("UPDATE feedbacks SET admin_reply = '', replied_at = NULL WHERE id = ?").run(fb.id);
    flash(req, 'ok', `Đã xoá phản hồi của Feedback #${fb.id}.`);
  }
  const back = req.get('referer') || '/admin/feedback';
  res.redirect(back.includes('/admin/feedback') ? back : '/admin/feedback');
});

router.post('/feedback/:id/delete', requireOwner, (req, res) => {
  const fb = db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(req.params.id);
  if (!fb) return res.redirect('/admin/feedback');
  db.prepare('DELETE FROM feedbacks WHERE id = ?').run(fb.id);
  if (fb.image) cloud.removeImage(fb.image);
  flash(req, 'ok', `Đã xoá Feedback #${fb.id}.`);
  res.redirect('/admin/feedback');
});

module.exports = router;
