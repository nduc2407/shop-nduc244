const crypto = require('crypto');
const db = require('./db');

// Nap user hien tai vao req.user / res.locals.user
function loadUser(req, res, next) {
  res.locals.user = null;
  res.locals.isOwner = false;
  res.locals.isStaff = false;
  if (req.session.userId) {
    const u = db
      .prepare('SELECT id, username, role, balance, banned, display_name, phone, facebook, badge, note, email, avatar, show_gdv FROM users WHERE id = ?')
      .get(req.session.userId);
    if (u && !u.banned) {
      req.user = u;
      res.locals.user = u;
      res.locals.isOwner = u.role === 'admin';
      res.locals.isStaff = u.role === 'staff';
    } else {
      req.session.userId = null;
    }
  }
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
}

function flash(req, type, msg) {
  req.session.flash = { type, msg };
}

// Khach hang ('user') va Giao dich vien ('staff') deu co the dung vi, nap tien, mua acc
function requireLogin(req, res, next) {
  if (!req.user || (req.user.role !== 'user' && req.user.role !== 'staff')) {
    flash(req, 'error', 'Vui lòng đăng nhập bằng tài khoản Google để tiếp tục.');
    return res.redirect('/login');
  }
  next();
}

// Chuc nang Staff ngay tren giao dien shop (danh cho 'staff' duoc Chu shop cap quyen va Chu shop 'admin')
function requireStaff(req, res, next) {
  if (!req.user || (req.user.role !== 'staff' && req.user.role !== 'admin')) {
    flash(req, 'error', 'Tài khoản của bạn chưa được Chủ Shop cấp quyền Giao dịch viên (Staff).');
    return res.redirect('/');
  }
  next();
}

// Trang /admin CHI DUY NHAT Chu shop ('admin') duoc truy cap
function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    if (req.user && req.user.role === 'staff') {
      flash(req, 'error', 'Trang /admin chỉ dành riêng cho Chủ Shop. Hãy dùng mục "Khu vực Staff" ngay trên giao diện shop.');
      return res.redirect('/staff/accounts');
    }
    return res.redirect('/admin/login');
  }
  next();
}

// CSRF token luu trong session
function csrfToken(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  next();
}

function csrfCheck(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const sent = req.body && req.body._csrf;
  if (!sent || sent !== req.session.csrf) {
    if ((req.headers.accept || '').includes('application/json')) {
      return res.status(403).json({ ok: false, error: 'Phiên làm việc hết hạn, vui lòng tải lại trang rồi bấm đăng nhập Google lại.' });
    }
    return res.status(403).render('error', { title: 'Lỗi', message: 'Phiên làm việc hết hạn, hãy tải lại trang và thử lại.' });
  }
  next();
}

module.exports = { loadUser, flash, requireLogin, requireStaff, requireOwner, csrfToken, csrfCheck };
