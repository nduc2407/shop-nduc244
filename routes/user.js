const express = require('express');
const QRCode = require('qrcode');
const db = require('../lib/db');
const { buildVietQR } = require('../lib/vietqr');
const { decrypt } = require('../lib/crypto');
const { flash, requireLogin } = require('../lib/middleware');

const router = express.Router();
router.use(requireLogin);

router.get('/me', (req, res) => {
  const recent = db
    .prepare('SELECT id, title, price, created_at FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 5')
    .all(req.user.id);
  const pending = db
    .prepare("SELECT COUNT(*) c FROM deposits WHERE user_id = ? AND status = 'pending'")
    .get(req.user.id).c;
  const myAccounts =
    req.user.role === 'staff'
      ? db
          .prepare(
            `SELECT a.id, a.title, a.price, a.image, a.status, a.created_at, c.name AS category,
                    (SELECT COUNT(*) FROM account_images ai WHERE ai.account_id = a.id) AS detail_count
             FROM accounts a LEFT JOIN categories c ON c.id = a.category_id
             WHERE a.created_by = ? ORDER BY a.id DESC LIMIT 50`
          )
          .all(req.user.id)
      : [];
  res.render('user/profile', { title: 'Tài khoản của tôi', recent, pending, myAccounts });
});

router.get('/me/orders', (req, res) => {
  const orders = db
    .prepare('SELECT id, title, price, created_at FROM orders WHERE user_id = ? ORDER BY id DESC')
    .all(req.user.id);
  res.render('user/orders', { title: 'Acc đã mua', orders });
});

router.get('/me/orders/:id', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!order) return res.status(404).render('error', { title: '404', message: 'Không tìm thấy đơn hàng.' });
  res.render('user/order', { title: `Đơn #${order.id}`, order, login: decrypt(order.login_enc) });
});

router.post('/buy/:id', (req, res) => {
  try {
    const orderId = db.buyAccount(req.user.id, req.params.id);
    flash(req, 'ok', 'Mua acc thành công! Thông tin đăng nhập ở bên dưới.');
    res.redirect(`/me/orders/${orderId}`);
  } catch (e) {
    flash(req, 'error', e.message);
    res.redirect(`/acc/${req.params.id}`);
  }
});

// Ma QR VietQR: da dien san so tai khoan, so tien (neu hop le) va noi dung NAP<ID>
router.get('/me/deposit/qr.svg', async (req, res, next) => {
  try {
    const { bank } = res.locals.shop;
    if (!bank.bin) return res.status(404).end();
    const n = parseInt(req.query.amount, 10);
    const amount = Number.isInteger(n) && n >= 10000 && n <= 50000000 ? n : 0;
    const payload = buildVietQR({ bin: bank.bin, account: bank.account, amount, content: `NAP${req.user.id}` });
    const svg = await QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  } catch (e) {
    next(e);
  }
});

router.get('/me/deposit', (req, res) => {
  const deposits = db
    .prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC LIMIT 30')
    .all(req.user.id);
  res.render('user/deposit', { title: 'Nạp tiền', deposits, code: `NAP${req.user.id}` });
});

router.post('/me/deposit', (req, res) => {
  const amount = parseInt(req.body.amount, 10);
  if (!Number.isInteger(amount) || amount < 10000 || amount > 50000000) {
    flash(req, 'error', 'Số tiền nạp từ 10.000đ đến 50.000.000đ.');
    return res.redirect('/me/deposit');
  }
  const pending = db
    .prepare("SELECT COUNT(*) c FROM deposits WHERE user_id = ? AND status = 'pending'")
    .get(req.user.id).c;
  if (pending >= 5) {
    flash(req, 'error', 'Bạn đang có quá nhiều lệnh nạp chờ duyệt, vui lòng đợi admin xử lý.');
    return res.redirect('/me/deposit');
  }
  const note = (req.body.note || '').trim().slice(0, 200);
  db.prepare('INSERT INTO deposits (user_id, amount, note) VALUES (?, ?, ?)').run(req.user.id, amount, note);
  flash(req, 'ok', 'Đã gửi lệnh nạp. Admin sẽ cộng tiền sau khi kiểm tra chuyển khoản.');
  res.redirect('/me/deposit');
});

module.exports = router;
