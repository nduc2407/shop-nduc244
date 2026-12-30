const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { OAuth2Client } = require('google-auth-library');
const db = require('../lib/db');
const cloud = require('../lib/cloud');
const { flash, csrfCheck } = require('../lib/middleware');

const fbUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, Boolean(cloud.MIME_EXT[file.mimetype])),
});

const router = express.Router();
const PER_PAGE = 12;

const FALLBACK_CAT_IMAGES = [
  '/static/images/cat-duoi-2m.jpg',
  '/static/images/cat-2m-5m.jpg',
  '/static/images/cat-5m-10m.jpg',
  '/static/images/cat-10m-30m.jpg',
  '/static/images/cat-tren-30m.jpg',
];

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    flash(req, 'error', 'Bạn thử quá nhiều lần, vui lòng quay lại sau 15 phút.');
    res.redirect(req.path);
  },
});

router.get('/', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const cat = parseInt(req.query.cat, 10) || null;
  const seller = parseInt(req.query.seller, 10) || null;
  const q = (req.query.q || '').trim().slice(0, 60);
  const sort = req.query.sort || 'new';

  const where = ["a.status = 'available'"];
  const params = [];
  if (cat) {
    where.push('a.category_id = ?');
    params.push(cat);
  }
  if (seller) {
    where.push('a.created_by = ?');
    params.push(seller);
  }
  if (q) {
    where.push('(a.title LIKE ? OR a.description LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const orderBy = { new: 'a.id DESC', cheap: 'a.price ASC', pricey: 'a.price DESC' }[sort] || 'a.id DESC';

  const total = db.prepare(`SELECT COUNT(*) c FROM accounts a WHERE ${where.join(' AND ')}`).get(...params).c;
  const accounts = db
    .prepare(
      `SELECT a.id, a.title, a.description, a.price, a.image, a.created_by, c.name AS category,
              COALESCE(NULLIF(u.display_name,''), u.username, 'Chủ Shop') AS seller_name,
              u.role AS seller_role
       FROM accounts a
       LEFT JOIN categories c ON c.id = a.category_id
       LEFT JOIN users u ON u.id = a.created_by
       WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
    )
    .all(...params, PER_PAGE, (page - 1) * PER_PAGE);

  const categories = db
    .prepare(
      `SELECT c.id, c.name, c.image, c.sort_order, COUNT(a.id) AS n FROM categories c
       LEFT JOIN accounts a ON a.category_id = c.id AND a.status = 'available'
       GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC`
    )
    .all()
    .map((c, idx) => ({
      ...c,
      bannerUrl: c.image
        ? c.image.startsWith('/') || c.image.startsWith('http')
          ? c.image
          : '/uploads/' + c.image
        : FALLBACK_CAT_IMAGES[idx % FALLBACK_CAT_IMAGES.length],
    }));

  const activeCat = cat ? categories.find((c) => c.id === cat) || null : null;
  const activeSeller = seller
    ? db
        .prepare(
          "SELECT id, username, role, display_name, phone, badge FROM users WHERE id = ? AND role IN ('admin','staff') AND banned = 0"
        )
        .get(seller) || null
    : null;

  const stats = {
    available: db.prepare("SELECT COUNT(*) c FROM accounts WHERE status = 'available'").get().c,
    categories: categories.length,
    gdvCount: db
      .prepare("SELECT COUNT(*) c FROM users WHERE role IN ('admin','staff') AND banned = 0 AND show_gdv = 1")
      .get().c,
    feedbackCount: db.prepare('SELECT COUNT(*) c FROM feedbacks').get().c,
  };

  res.render('index', {
    title: activeCat ? activeCat.name : activeSeller ? `Acc của ${activeSeller.display_name || activeSeller.username}` : 'Trang chủ',
    stats,
    accounts,
    categories,
    activeCat,
    activeSeller,
    cat,
    seller,
    q,
    sort,
    page,
    pages: Math.max(1, Math.ceil(total / PER_PAGE)),
    total,
  });
});

// Tab Danh sach Giao Dich Vien & Admin chinh thuc
router.get('/gdv', (req, res) => {
  const gdvs = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.display_name, u.phone, u.facebook, u.badge, u.note,
              (SELECT COUNT(*) FROM accounts a WHERE a.created_by = u.id AND a.status = 'available') AS acc_available,
              (SELECT COUNT(*) FROM accounts a WHERE a.created_by = u.id AND a.status = 'sold') AS acc_sold
       FROM users u
       WHERE u.role IN ('admin', 'staff') AND u.banned = 0 AND u.show_gdv = 1
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.id ASC`
    )
    .all();

  res.render('gdv', { title: 'Danh sách Giao Dịch Viên & Admin', gdvs });
});

/* ---------- Bang tin Feedback (Khach xem, Chu Shop & Staff dang/xoa) ---------- */
function sanitizeFeedbackText(str) {
  if (!str) return '';
  return String(str)
    // Che email
    .replace(/\b([a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]*@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g, '***')
    // Che SDT (9-11 so)
    .replace(/\b(0|\+?84)[\s.-]?\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4}\b/g, '***')
    // Che so tien / gia tri giao dich
    .replace(/\b\d{1,3}(?:[.,]\d{3})+\s*(?:đ|d|vnd|vnđ)?\b/gi, '***')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:triệu|trieu|tr|củ|cu|m|k|nghìn|nghin|đ|vnd|vnđ)\b/gi, '***')
    // Bo cac tu nhay cam nhu tien, stk, chuyen khoan
    .replace(/\b(?:giá\s*tiền|số\s*tiền|tiền|chuyển\s*khoản|số\s*tài\s*khoản|stk|bank|bill)\b/gi, '***')
    .trim();
}

router.get('/feedback', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const perPage = 12;
  const total = db.prepare('SELECT COUNT(*) c FROM feedbacks').get().c;
  const items = db
    .prepare(
      `SELECT f.*,
              COALESCE(NULLIF(u.display_name,''), u.username, 'Chủ Shop') AS author_name,
              u.role AS author_role,
              u.avatar AS author_avatar
       FROM feedbacks f
       LEFT JOIN users u ON u.id = f.created_by
       ORDER BY f.id DESC LIMIT ? OFFSET ?`
    )
    .all(perPage, (page - 1) * perPage)
    .map((f) => ({
      ...f,
      customer_name: sanitizeFeedbackText(f.customer_name) || 'Khách hàng ẩn danh',
      caption: sanitizeFeedbackText(f.caption),
    }));

  res.render('feedback', {
    title: 'Bảng tin Feedback',
    items,
    total,
    page,
    pages: Math.max(1, Math.ceil(total / perPage)),
  });
});

const feedbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    flash(req, 'error', 'Bạn vừa đăng quá nhiều Feedback, vui lòng đợi ít phút rồi thử lại.');
    res.redirect('/feedback');
  },
});

router.post(
  '/feedback',
  feedbackLimiter,
  (req, res, next) => {
    fbUpload.single('image')(req, res, (err) => {
      if (!err) return next();
      flash(req, 'error', err.code === 'LIMIT_FILE_SIZE' ? 'Ảnh vượt quá 8MB, vui lòng chọn ảnh nhẹ hơn.' : 'Lỗi tải ảnh lên: ' + err.message);
      return res.redirect('/feedback');
    });
  },
  csrfCheck,
  async (req, res) => {
    if (!req.user) {
      flash(req, 'error', 'Vui lòng đăng nhập bằng Google để gửi Feedback.');
      return res.redirect('/feedback');
    }
    const customerName = sanitizeFeedbackText((req.body.customer_name || '').trim().slice(0, 80)) || 'Khách hàng ẩn danh';
    const caption = sanitizeFeedbackText((req.body.caption || '').trim().slice(0, 2000));
    const ratingRaw = parseInt(req.body.rating, 10);
    const rating = Number.isInteger(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : 5;

    if (!caption && !req.file) {
      flash(req, 'error', 'Vui lòng nhập nội dung feedback hoặc chọn ít nhất 1 ảnh.');
      return res.redirect('/feedback');
    }

    let imgName = null;
    try {
      if (req.file) imgName = await cloud.saveImageFile(req.file);
      db.prepare('INSERT INTO feedbacks (created_by, customer_name, caption, image, rating) VALUES (?, ?, ?, ?, ?)').run(
        req.user.id,
        customerName,
        caption,
        imgName,
        rating
      );
      flash(req, 'ok', 'Đã đăng Feedback mới lên bảng tin!');
    } catch (e) {
      if (imgName) cloud.removeImage(imgName);
      console.error('Feedback upload error:', e);
      flash(req, 'error', 'Đăng feedback thất bại, vui lòng thử lại.');
    }
    return res.redirect('/feedback');
  }
);

router.post('/feedback/:id/delete', (req, res) => {
  if (!req.user) {
    flash(req, 'error', 'Vui lòng đăng nhập để thực hiện thao tác này.');
    return res.redirect('/feedback');
  }
  const fb = db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(req.params.id);
  if (!fb) return res.redirect('/feedback');
  if (req.user.role !== 'admin' && fb.created_by !== req.user.id) {
    flash(req, 'error', 'Bạn chỉ được xoá bài feedback do chính mình đăng.');
    return res.redirect('/feedback');
  }
  db.prepare('DELETE FROM feedbacks WHERE id = ?').run(fb.id);
  if (fb.image) cloud.removeImage(fb.image);
  flash(req, 'ok', 'Đã xoá bài feedback.');
  return res.redirect('/feedback');
});

router.get('/acc/:id', (req, res) => {
  const acc = db
    .prepare(
      `SELECT a.id, a.title, a.description, a.price, a.image, a.status, a.created_at, a.category_id, a.created_by,
              c.name AS category,
              COALESCE(NULLIF(u.display_name,''), u.username, 'Chủ Shop') AS seller_name,
              u.role AS seller_role,
              u.phone AS seller_phone
       FROM accounts a
       LEFT JOIN categories c ON c.id = a.category_id
       LEFT JOIN users u ON u.id = a.created_by
       WHERE a.id = ?`
    )
    .get(req.params.id);
  if (!acc) return res.status(404).render('error', { title: '404', message: 'Không tìm thấy acc này.' });
  const detailImages = db
    .prepare('SELECT filename FROM account_images WHERE account_id = ? ORDER BY position, id')
    .all(acc.id)
    .map((r) => r.filename);
  const allImages = [];
  if (acc.image) allImages.push(acc.image);
  for (const img of detailImages) {
    if (!allImages.includes(img)) allImages.push(img);
  }
  const displayImages = allImages.length ? allImages : ['/static/images/acc-showcase.jpg'];
  const firstImg = res.locals.imgUrl(displayImages[0]);
  const ogImage = firstImg.startsWith('http') ? firstImg : `${res.locals.siteUrl}${firstImg}`;
  const ogTitle = `${acc.title} · ${acc.category || 'Acc Free Fire'} · ${res.locals.shop.name}`;
  const ogDesc = [
    acc.category || 'Acc Free Fire',
    acc.description ? acc.description.replace(/\s+/g, ' ').slice(0, 140) : 'Xem ảnh chi tiết và liên hệ thuê / mượn acc 24/7',
    `Zalo hỗ trợ: ${res.locals.shop.zalo}`,
  ].join(' · ');
  res.render('acc', {
    title: acc.title,
    acc,
    detailImages,
    images: displayImages,
    ogTitle,
    ogDesc,
    ogImage,
  });
});

router.get('/login', (req, res) => {
  if (req.user && (req.user.role === 'user' || req.user.role === 'staff')) return res.redirect('/me');
  res.render('login', { title: 'Đăng nhập bằng Google' });
});

router.post('/login', (req, res) => {
  flash(req, 'error', 'Shop sử dụng đăng nhập bằng tài khoản Google.');
  return res.redirect('/login');
});

router.get('/register', (req, res) => res.redirect('/login'));
router.post('/register', (req, res) => res.redirect('/login'));

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

/* ---------- Dang nhap bang tai khoan Google (Google Identity Services) ---------- */
const googleLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ ok: false, error: 'Bạn thử quá nhiều lần, vui lòng quay lại sau 15 phút.' }),
});

const googleClients = new Map();
function googleClient(clientId) {
  if (!googleClients.has(clientId)) googleClients.set(clientId, new OAuth2Client(clientId));
  return googleClients.get(clientId);
}

function uniqueUsername(email) {
  let base = String(email || '').split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 14);
  if (base.length < 4) base = ('gg_' + base).slice(0, 14);
  let name = base;
  while (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) {
    name = base + '_' + crypto.randomInt(1000, 9999);
  }
  return name;
}

router.post('/auth/google', googleLimiter, async (req, res) => {
  const fail = (status, error) => res.status(status).json({ ok: false, error });
  const clientId = res.locals.shop.googleClientId;
  if (!clientId) return fail(503, 'Shop chưa kích hoạt đăng nhập Google.');
  const credential = String(req.body.credential || '');
  if (!credential) return fail(400, 'Thiếu thông tin xác thực từ Google.');

  let payload;
  try {
    const ticket = await googleClient(clientId).verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch (e) {
    return fail(401, 'Xác thực Google thất bại, vui lòng thử lại.');
  }
  if (!payload || !payload.sub) return fail(401, 'Xác thực Google thất bại.');
  if (!payload.email_verified) return fail(403, 'Email Google chưa được xác minh.');

  const email = String(payload.email || '').trim().toLowerCase().slice(0, 200);
  const name = String(payload.name || '').slice(0, 60);
  const avatar = String(payload.picture || '').startsWith('https://') ? String(payload.picture).slice(0, 500) : '';

  let u = db.prepare('SELECT * FROM users WHERE google_id = ?').get(payload.sub);
  // Ho tro truong hop Chu shop da cap quyen Staff truoc theo Email Google
  if (!u && email) {
    const pre = db.prepare("SELECT * FROM users WHERE LOWER(email) = ? AND google_id IS NULL AND role IN ('user','staff')").get(email);
    if (pre) {
      db.prepare('UPDATE users SET google_id = ?, avatar = ?, display_name = ? WHERE id = ?').run(
        payload.sub,
        avatar,
        pre.display_name || name,
        pre.id
      );
      u = db.prepare('SELECT * FROM users WHERE id = ?').get(pre.id);
    }
  }
  if (!u) {
    const id = db
      .prepare(
        "INSERT INTO users (username, password_hash, role, google_id, email, avatar, display_name) VALUES (?, ?, 'user', ?, ?, ?, ?)"
      )
      .run(
        uniqueUsername(email),
        bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10),
        payload.sub,
        email,
        avatar,
        name
      ).lastInsertRowid;
    u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  } else {
    db.prepare('UPDATE users SET email = ?, avatar = ?, display_name = ? WHERE id = ?').run(
      email,
      avatar,
      u.display_name || name,
      u.id
    );
  }

  if (u.role === 'admin') return fail(403, 'Tài khoản Chủ Shop vui lòng đăng nhập tại trang /admin/login.');
  if (u.banned) return fail(403, 'Tài khoản đã bị khoá.');

  req.session.regenerate((err) => {
    if (err) return fail(500, 'Không tạo được phiên đăng nhập, vui lòng thử lại.');
    req.session.userId = u.id;
    res.json({ ok: true, redirect: u.role === 'staff' ? '/' : '/me' });
  });
});

module.exports = router;
