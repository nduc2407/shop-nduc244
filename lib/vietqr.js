// Tao noi dung ma VietQR (chuan EMVCo / NAPAS 247, chuyen nhanh toi so tai khoan).
// Khach quet bang app ngan hang nao cung duoc: tu dien san so tai khoan, so tien, noi dung.

const tlv = (id, value) => id + String(value.length).padStart(2, '0') + value;

// CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) theo yeu cau cua EMVCo
function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// Noi dung chuyen khoan: bo dau, chi giu chu/so/khoang trang, toi da 25 ky tu
function cleanContent(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 25);
}

function buildVietQR({ bin, account, amount, content }) {
  if (!/^\d{6}$/.test(bin || '')) throw new Error('BANK_BIN phải gồm 6 chữ số.');
  if (!/^[A-Za-z0-9]{3,19}$/.test(account || '')) throw new Error('Số tài khoản không hợp lệ.');

  const beneficiary = tlv('00', bin) + tlv('01', account);
  const merchantInfo = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');

  const hasAmount = Number.isInteger(amount) && amount > 0;
  let payload =
    tlv('00', '01') + // phien ban
    tlv('01', hasAmount ? '12' : '11') + // 12: QR dong (co so tien), 11: QR tinh
    tlv('38', merchantInfo) +
    tlv('53', '704'); // VND
  if (hasAmount) payload += tlv('54', String(amount));
  payload += tlv('58', 'VN');
  const note = cleanContent(content);
  if (note) payload += tlv('62', tlv('08', note));

  payload += '6304';
  return payload + crc16(payload);
}

module.exports = { buildVietQR, crc16, cleanContent };
