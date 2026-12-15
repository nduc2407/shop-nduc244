const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const DB_PUBLIC_ID = (process.env.CLOUD_DB_ID || 'shop-nduc244-db/data.db').trim();
const UPLOAD_FOLDER = (process.env.CLOUD_UPLOAD_FOLDER || 'shop-nduc244/uploads').trim();

let cloudinary = null;
let enabled = false;

function initCloudinary() {
  let rawUrl = (process.env.CLOUDINARY_URL || '').trim();
  // Ho tro nguoi dung dan nham ca tien to "CLOUDINARY_URL=" vao o Value tren Render
  if (rawUrl.startsWith('CLOUDINARY_URL=')) {
    rawUrl = rawUrl.slice('CLOUDINARY_URL='.length).trim();
    process.env.CLOUDINARY_URL = rawUrl;
  }

  const hasSeparate =
    Boolean((process.env.CLOUDINARY_CLOUD_NAME || '').trim()) &&
    Boolean((process.env.CLOUDINARY_API_KEY || '').trim()) &&
    Boolean((process.env.CLOUDINARY_API_SECRET || '').trim());

  if (!rawUrl.startsWith('cloudinary://') && !hasSeparate) {
    enabled = false;
    return;
  }

  try {
    const v2 = require('cloudinary').v2;
    if (rawUrl.startsWith('cloudinary://')) {
      const u = new URL(rawUrl);
      v2.config({
        cloud_name: u.hostname,
        api_key: decodeURIComponent(u.username),
        api_secret: decodeURIComponent(u.password),
        secure: true,
      });
    } else {
      v2.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME.trim(),
        api_key: process.env.CLOUDINARY_API_KEY.trim(),
        api_secret: process.env.CLOUDINARY_API_SECRET.trim(),
        secure: true,
      });
    }
    cloudinary = v2;
    enabled = true;
  } catch (err) {
    console.error('[cloud] Khong khoi tao duoc Cloudinary:', err.message);
    enabled = false;
  }
}

initCloudinary();

function isEnabled() {
  return enabled;
}

async function saveImageFile(file) {
  if (!file || !file.buffer) return null;
  if (enabled && cloudinary) {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: UPLOAD_FOLDER,
          resource_type: 'image',
          unique_filename: true,
          overwrite: false,
        },
        (err, result) => {
          if (err) return reject(err);
          resolve(result.secure_url);
        }
      );
      stream.end(file.buffer);
    });
  }
  const ext = MIME_EXT[file.mimetype] || '.jpg';
  const name = crypto.randomBytes(12).toString('hex') + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), file.buffer);
  return name;
}

function extractCloudinaryPublicId(url) {
  if (!url || typeof url !== 'string') return null;
  const marker = '/' + UPLOAD_FOLDER + '/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  let rel = url.slice(idx + 1); // shop-nduc244/uploads/xxxx.jpg
  rel = rel.split('?')[0];
  const dot = rel.lastIndexOf('.');
  return dot > 0 ? rel.slice(0, dot) : rel;
}

function removeImage(nameOrUrl) {
  if (!nameOrUrl) return;
  if (nameOrUrl.startsWith('http://') || nameOrUrl.startsWith('https://')) {
    if (enabled && cloudinary) {
      const pubId = extractCloudinaryPublicId(nameOrUrl);
      if (pubId) {
        cloudinary.uploader.destroy(pubId, { resource_type: 'image' }).catch((err) => {
          console.error('[cloud] Loi xoa anh tren Cloudinary:', err.message);
        });
      }
    }
    return;
  }
  if (nameOrUrl.startsWith('/')) return;
  fs.unlink(path.join(UPLOAD_DIR, path.basename(nameOrUrl)), () => {});
}

async function restoreDatabaseIfNeeded(dbPath) {
  if (!enabled || !cloudinary) return { restored: false, reason: 'disabled' };
  if (fs.existsSync(dbPath)) return { restored: false, reason: 'local_exists' };

  const url = cloudinary.utils.private_download_url(DB_PUBLIC_ID, '', {
    resource_type: 'raw',
    type: 'private',
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.status === 404) {
      console.log('[cloud] Chua co ban sao luu DB tren Cloudinary -> tao DB moi.');
      return { restored: false, reason: 'not_found' };
    }
    if (!res.ok) {
      console.error('[cloud] Khong tai duoc DB tu Cloudinary, HTTP', res.status);
      return { restored: false, reason: 'http_' + res.status };
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const header = buf.subarray(0, 16).toString('utf8');
    if (header !== 'SQLite format 3\0') {
      console.error('[cloud] File tai ve tu Cloudinary khong phai SQLite hop le.');
      return { restored: false, reason: 'invalid_sqlite' };
    }

    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    for (const suffix of ['-wal', '-shm']) {
      try {
        fs.unlinkSync(dbPath + suffix);
      } catch (_) {}
    }
    const tmp = dbPath + '.restore.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dbPath);
    console.log(`[cloud] Da khoi phuc thanh cong database tu Cloudinary (${buf.length} bytes).`);
    return { restored: true, bytes: buf.length };
  } catch (err) {
    console.error('[cloud] Loi khi khoi phuc DB tu Cloudinary:', err.message);
    return { restored: false, reason: err.message };
  }
}

function createDbSyncer(rawDb, dbPath) {
  let timer = null;
  let syncing = false;
  let dirty = false;
  let currentPromise = null;

  async function runSyncLoop() {
    if (!enabled || !cloudinary) return;
    if (syncing) return currentPromise;
    syncing = true;
    currentPromise = (async () => {
      while (dirty) {
        dirty = false;
        const snapPath = path.join(os.tmpdir(), `nduc244-db-${process.pid}-${Date.now()}.db`);
        try {
          const escaped = snapPath.replace(/'/g, "''");
          rawDb.exec(`VACUUM INTO '${escaped}'`);
          await cloudinary.uploader.upload(snapPath, {
            resource_type: 'raw',
            type: 'private',
            public_id: DB_PUBLIC_ID,
            overwrite: true,
            invalidate: true,
          });
          console.log('[cloud] Da sao luu database len Cloudinary.');
        } catch (err) {
          console.error('[cloud] Loi sao luu database len Cloudinary:', err.message);
        } finally {
          try {
            fs.unlinkSync(snapPath);
          } catch (_) {}
        }
      }
    })().finally(() => {
      syncing = false;
      currentPromise = null;
    });
    return currentPromise;
  }

  function schedule() {
    if (!enabled || !cloudinary) return;
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      runSyncLoop();
    }, 1500);
  }

  async function flush() {
    if (!enabled || !cloudinary) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (dirty || syncing) {
      await runSyncLoop();
    }
  }

  return { schedule, flush };
}

module.exports = {
  isEnabled,
  saveImageFile,
  removeImage,
  restoreDatabaseIfNeeded,
  createDbSyncer,
  MIME_EXT,
  UPLOAD_DIR,
};
