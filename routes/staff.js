const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const db = require('../lib/db');
const cloud = require('../lib/cloud');
const { encrypt } = require('../lib/crypto');
const { flash, requireStaff, csrfCheck } = require('../lib/middleware');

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

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

// Dung memoryStorage: KHONG ghi file ra uploads/ khi request dang chay -> neu dut mang thi 0 file rac!
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, Boolean(MIME_EXT[file.mimetype])),
});

const uploadMw = upload.fields([
  { name: 'demo_image', maxCount: 1 },
  { name: 'detail_images', maxCount: 20 },
  { name: 'detail_image', maxCount: 1 },
  { name: 'images', maxCount: 4 },
]);

router.use((req, res, next) => {
  uploadMw(req, res, (err) => {
    if (!err) return next();
    console.error('Staff upload error:', err.message);
    if ((req.headers.accept || '').includes('application/json')) {
      return res.status(400).json({ ok: false, error: 'Lỗi tải ảnh: ' + err.message });
    }
    flash(req, 'error', err.code === 'LIMIT_FILE_SIZE' ? 'Có ảnh vượt quá 8MB, vui lòng chọn ảnh nhẹ hơn.' : 'Lỗi tải ảnh lên: ' + err.message);
    res.redirect(req.get('referer') || '/staff/accounts/new');
  });
});
router.use(csrfCheck);
router.use(requireStaff);

function getUploadedList(req, field) {
  if (!req.files) return [];
  return req.files[field] || [];
}

async function saveMemFile(file) {
  return cloud.saveImageFile(file);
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

function canOwn(user, record) {
  if (!user || !record) return false;
  if (user.role === 'admin') return true;
  return record.created_by === user.id;
}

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

function readAccForm(req) {
  const category_id = parseInt(req.body.category_id, 10) || null;
  const title = (req.body.title || '').trim().slice(0, 120) || nextMsForCategory(category_id);
  const price = parseInt(req.body.price, 10);
  const description = (req.body.description || '').trim().slice(0, 4000);
  const error = !Number.isInteger(price) || price < 0 ? 'Giá không hợp lệ.' : null;
  return { title, price, description, category_id, error };
}

router.get('/', (req, res) => res.redirect('/staff/accounts'));

/* ---------- Danh sach acc cua chinh Staff ---------- */
router.get('/accounts', (req, res) => {
  const status = req.query.status === 'sold' ? 'sold' : 'available';
  const accounts = db
    .prepare(
      `SELECT a.id, a.title, a.price, a.image, a.status, a.created_at,
              c.name AS category,
              (SELECT COUNT(*) FROM account_images ai WHERE ai.account_id = a.id) AS detail_count
       FROM accounts a
       LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.created_by = ? AND a.status = ?
       ORDER BY a.id DESC LIMIT 200`
    )
    .all(req.user.id, status);

  const counts = {
    available: db.prepare("SELECT COUNT(*) c FROM accounts WHERE created_by = ? AND status = 'available'").get(req.user.id).c,
    sold: db.prepare("SELECT COUNT(*) c FROM accounts WHERE created_by = ? AND status = 'sold'").get(req.user.id).c,
  };
  res.render('staff/accounts', { title: 'Khu vực Staff · Acc của tôi', accounts, status, counts });
});

/* ---------- Dang acc moi ---------- */
router.get('/accounts/new', (req, res) => {
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all();
  const defaultCat = parseInt(req.query.cat, 10) || null;
  const catCodes = buildCatCodes(categories);
  res.render('staff/account-form', {
    title: 'Staff · Đăng acc mới',
    acc: null,
    categories,
    detailImages: [],
    defaultCat,
    catCodes,
    nextCode: catCodes[defaultCat ? String(defaultCat) : ''],
  });
});

router.post('/accounts', async (req, res) => {
  const wantsJson = (req.headers.accept || '').includes('application/json');
  const fail = (msg) => {
    if (wantsJson) return res.status(400).json({ ok: false, error: msg });
    flash(req, 'error', msg);
    return res.redirect('/staff/accounts/new');
  };

  const f = readAccForm(req);
  const demoFiles = getUploadedList(req, 'demo_image');
  const detailFiles = getUploadedList(req, 'detail_images');
  const demoMem = demoFiles[0] || detailFiles[0] || null;

  if (f.error || !demoMem) {
    return fail(f.error || 'Vui lòng tải lên ít nhất 1 Ảnh Demo cho acc.');
  }
  if (f.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(f.category_id)) {
    return fail('Danh mục không tồn tại.');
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

    const ins = db.prepare(
      'INSERT INTO accounts (category_id, created_by, title, description, price, image, login_enc) VALUES (?,?,?,?,?,?,?)'
    );
    const insDet = db.prepare('INSERT INTO account_images (account_id, filename, position) VALUES (?,?,?)');
    const defaultNote = `Liên hệ Zalo ${res.locals.shop.zalo} kèm mã ${f.title} để nhận bàn giao tài khoản.`;
    db.transaction(() => {
      newId = ins.run(f.category_id, req.user.id, f.title, f.description, f.price, demoFilename, encrypt(defaultNote)).lastInsertRowid;
      detailNames.forEach((name, i) => insDet.run(newId, name, i));
    })();
  } catch (e) {
    console.error(e);
    written.forEach(removeImage);
    return fail('Đăng acc thất bại, vui lòng thử lại.');
  }

  if (wantsJson) {
    return res.json({ ok: true, id: newId, title: f.title });
  }
  flash(req, 'ok', `Đã đăng acc ${f.title} lên cửa hàng!`);
  res.redirect('/staff/accounts');
});

/* ---------- Tai tung Anh Chi Tiet 1 (khong bao gio bi Serveo ngat ket noi) ---------- */
router.post('/accounts/:id/detail-image', async (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc || !canOwn(req.user, acc) || acc.status !== 'available') {
    return res.status(403).json({ ok: false, error: 'Không có quyền thêm ảnh cho acc này.' });
  }
  const files = getUploadedList(req, 'detail_image');
  const file = files[0] || getUploadedList(req, 'detail_images')[0];
  if (!file) return res.status(400).json({ ok: false, error: 'Thiếu file ảnh chi tiết.' });

  let filename;
  try {
    filename = await saveMemFile(file);
    const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) m FROM account_images WHERE account_id = ?').get(acc.id).m;
    db.prepare('INSERT INTO account_images (account_id, filename, position) VALUES (?,?,?)').run(acc.id, filename, maxPos + 1);
    return res.json({ ok: true, filename });
  } catch (e) {
    if (filename) removeImage(filename);
    console.error(e);
    return res.status(500).json({ ok: false, error: 'Lưu ảnh thất bại.' });
  }
});

/* ---------- Sua acc cua chinh Staff ---------- */
router.get('/accounts/:id/edit', (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc || !canOwn(req.user, acc)) {
    flash(req, 'error', 'Bạn chỉ có quyền sửa acc do chính bạn đăng lên.');
    return res.redirect('/staff/accounts');
  }
  if (acc.status === 'sold') {
    flash(req, 'error', 'Acc đã bán không thể sửa.');
    return res.redirect('/staff/accounts?status=sold');
  }
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all();
  const detailImages = db.prepare('SELECT id, filename FROM account_images WHERE account_id = ? ORDER BY position, id').all(acc.id);
  res.render('staff/account-form', {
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
  const fail = (msg, redir = '/staff/accounts') => {
    if (wantsJson) return res.status(400).json({ ok: false, error: msg });
    flash(req, 'error', msg);
    return res.redirect(redir);
  };

  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc || !canOwn(req.user, acc)) return fail('Bạn không có quyền sửa acc này.');
  if (acc.status === 'sold') return fail('Acc đã bán không thể sửa.', '/staff/accounts?status=sold');

  const f = readAccForm(req);
  if (!f.error && f.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(f.category_id)) {
    f.error = 'Danh mục không tồn tại.';
  }
  if (f.error) return fail(f.error, `/staff/accounts/${acc.id}/edit`);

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
      const insDet = db.prepare('INSERT INTO account_images (account_id, filename, position) VALUES (?,?,?)');
      detailNames.forEach((name, i) => insDet.run(acc.id, name, maxPos + 1 + i));
      db.prepare('UPDATE accounts SET category_id=?, title=?, description=?, price=?, image=? WHERE id=?').run(
        f.category_id, f.title, f.description, f.price, nextDemo, acc.id
      );
    })();

    if (demoFiles[0] && acc.image && acc.image !== nextDemo) dropIfUnused(acc.image);
    removedNames.forEach(dropIfUnused);
  } catch (e) {
    written.forEach(removeImage);
    return fail(e.message === 'SOLD_DURING_EDIT' ? 'Acc vừa được mua, không thể sửa.' : 'Lưu thất bại.');
  }

  if (wantsJson) return res.json({ ok: true, id: acc.id, title: f.title });
  flash(req, 'ok', 'Đã cập nhật acc của bạn.');
  res.redirect('/staff/accounts');
});

/* ---------- Danh dau Da ban / Mo ban lai (khi giao dich ngoai Zalo) ---------- */
router.post('/accounts/:id/status', (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  const back = req.get('referer') || '/staff/accounts';
  if (!acc || !canOwn(req.user, acc)) {
    flash(req, 'error', 'Bạn chỉ có quyền cập nhật trạng thái acc do chính bạn đăng lên.');
    return res.redirect('/staff/accounts');
  }
  if (acc.status === 'available') {
    db.prepare("UPDATE accounts SET status = 'sold', sold_at = datetime('now') WHERE id = ?").run(acc.id);
    flash(req, 'ok', `Đã đánh dấu ${acc.title} là ĐÃ BÁN (đã ẩn khỏi danh sách đang bán).`);
  } else {
    const hasWebOrder = db.prepare('SELECT 1 FROM orders WHERE account_id = ? LIMIT 1').get(acc.id);
    if (hasWebOrder) {
      flash(req, 'error', 'Acc này đã được khách thanh toán tự động trên web, không thể mở bán lại.');
      return res.redirect(back);
    }
    db.prepare("UPDATE accounts SET status = 'available', sold_at = NULL WHERE id = ?").run(acc.id);
    flash(req, 'ok', `Đã mở bán lại ${acc.title}.`);
  }
  res.redirect(back.includes('/acc/') ? `/acc/${acc.id}` : back);
});

/* ---------- Xoa acc cua chinh Staff ---------- */
router.post('/accounts/:id/delete', (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!acc || !canOwn(req.user, acc)) {
    flash(req, 'error', 'Bạn chỉ có quyền xoá acc do chính bạn đăng lên.');
    return res.redirect('/staff/accounts');
  }
  if (acc.status === 'sold') {
    flash(req, 'error', 'Acc đã bán không thể xoá.');
    return res.redirect('/staff/accounts?status=sold');
  }
  const names = db.prepare('SELECT filename FROM account_images WHERE account_id = ?').all(acc.id).map((r) => r.filename);
  db.prepare('DELETE FROM accounts WHERE id = ?').run(acc.id);
  names.forEach(dropIfUnused);
  dropIfUnused(acc.image);
  flash(req, 'ok', 'Đã xoá acc.');
  res.redirect('/staff/accounts');
});

/* ---------- Danh muc cua chinh Staff ---------- */
router.get('/categories', (req, res) => {
  const categories = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM accounts a WHERE a.category_id = c.id) AS n
       FROM categories c WHERE c.created_by = ? ORDER BY c.sort_order ASC, c.id ASC`
    )
    .all(req.user.id);
  res.render('staff/categories', { title: 'Staff · Danh mục của tôi', categories, presets: PRESET_CAT_BANNERS });
});

router.post('/categories', async (req, res) => {
  const name = (req.body.name || '').trim().slice(0, 50);
  const sortOrder = parseInt(req.body.sort_order, 10) || 10;
  const imgFiles = getUploadedList(req, 'images');
  const preset = (req.body.preset_image || '').trim();

  if (!name) {
    flash(req, 'error', 'Nhập tên danh mục.');
  } else if (db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name)) {
    flash(req, 'error', 'Tên danh mục đã tồn tại.');
  } else {
    try {
      const uploaded = imgFiles[0] ? await saveMemFile(imgFiles[0]) : null;
      const image = uploaded || (PRESET_CAT_BANNERS.some((p) => p.url === preset) ? preset : PRESET_CAT_BANNERS[0].url);
      db.prepare('INSERT INTO categories (name, image, sort_order, created_by) VALUES (?, ?, ?, ?)').run(name, image, sortOrder, req.user.id);
      flash(req, 'ok', 'Đã tạo danh mục mới của bạn.');
    } catch (e) {
      console.error(e);
      flash(req, 'error', 'Tải ảnh danh mục thất bại, vui lòng thử lại.');
    }
  }
  res.redirect('/staff/categories');
});

router.post('/categories/:id/delete', (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!cat || !canOwn(req.user, cat)) {
    flash(req, 'error', 'Bạn chỉ có quyền xoá danh mục do chính bạn tạo.');
    return res.redirect('/staff/categories');
  }
  const hasOthers = db.prepare('SELECT 1 FROM accounts WHERE category_id = ? AND (created_by IS NULL OR created_by != ?) LIMIT 1').get(cat.id, req.user.id);
  if (hasOthers) {
    flash(req, 'error', 'Danh mục đang có acc của người khác nên không thể xoá.');
    return res.redirect('/staff/categories');
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
  if (cat.image) dropIfUnused(cat.image);
  flash(req, 'ok', 'Đã xoá danh mục.');
  res.redirect('/staff/categories');
});

/* ---------- Ho so GDV cua chinh Staff ---------- */
router.get('/profile', (req, res) => {
  res.render('staff/profile', { title: 'Staff · Hồ sơ Giao dịch viên' });
});

router.post('/profile', (req, res) => {
  const displayName = (req.body.display_name || '').trim().slice(0, 60) || req.user.display_name || req.user.username;
  const phone = (req.body.phone || '').trim().slice(0, 30);
  const facebook = (req.body.facebook || '').trim().slice(0, 200);
  const note = (req.body.note || '').trim().slice(0, 200);
  db.prepare('UPDATE users SET display_name = ?, phone = ?, facebook = ?, note = ? WHERE id = ?').run(
    displayName, phone, facebook, note, req.user.id
  );
  flash(req, 'ok', 'Đã cập nhật hồ sơ Giao dịch viên của bạn trên Tab /gdv.');
  res.redirect('/staff/profile');
});

module.exports = router;
