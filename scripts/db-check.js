// Kiem tra dong nhat database + file anh. Chay: npm run db:check
const fs = require('fs');
const path = require('path');
const db = require('../lib/db');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const report = db.healthReport();

// File anh duoc DB tham chieu nhung khong con tren o dia
const referenced = new Set();
const isUpload = (n) => n && !n.startsWith('/') && !n.startsWith('http');
db.prepare('SELECT image FROM accounts').all().forEach((r) => isUpload(r.image) && referenced.add(r.image));
db.prepare('SELECT filename FROM account_images').all().forEach((r) => isUpload(r.filename) && referenced.add(r.filename));
db.prepare('SELECT image FROM categories').all().forEach((r) => isUpload(r.image) && referenced.add(r.image));
const banner = db.getSettings().banner;
if (banner && banner.startsWith('/uploads/')) referenced.add(banner.slice('/uploads/'.length));

const onDisk = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => !f.startsWith('.')) : [];
const missingFiles = [...referenced].filter((f) => !onDisk.includes(f));
const unusedFiles = onDisk.filter((f) => !referenced.has(f));

const counts = {
  users: db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'user'").get().c,
  staff: db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'staff'").get().c,
  categories: db.prepare('SELECT COUNT(*) c FROM categories').get().c,
  accountsAvailable: db.prepare("SELECT COUNT(*) c FROM accounts WHERE status = 'available'").get().c,
  accountsSold: db.prepare("SELECT COUNT(*) c FROM accounts WHERE status = 'sold'").get().c,
  detailImages: db.prepare('SELECT COUNT(*) c FROM account_images').get().c,
  orders: db.prepare('SELECT COUNT(*) c FROM orders').get().c,
  deposits: db.prepare('SELECT COUNT(*) c FROM deposits').get().c,
};

const fix = process.argv.includes('--fix');
if (fix) unusedFiles.forEach((f) => fs.unlinkSync(path.join(UPLOAD_DIR, f)));

console.log('So luong:', counts);
console.log('Kiem tra DB:', report);
console.log('Anh bi mat file:', missingFiles.length, missingFiles);
console.log('Anh thua tren o dia:', unusedFiles.length, fix ? '(da xoa)' : '(chay voi --fix de xoa)');
const ok = report.ok && missingFiles.length === 0;
console.log(ok ? 'KET QUA: DATABASE DONG NHAT' : 'KET QUA: CO VAN DE CAN XU LY');
process.exit(ok ? 0 : 1);

