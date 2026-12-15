# Hướng dẫn đưa Shop Acc Nduc244 lên VPS (Chạy 24/7 + Tên miền + HTTPS)

## Chuẩn bị
1. **1 VPS Ubuntu 22.04 hoặc 24.04** (chỉ cần gói nhỏ **1 vCPU / 1GB–2GB RAM / 20GB SSD** là chạy rất mượt, giá khoảng 50k–100k/tháng).
2. **1 Tên miền thật** (VD: `shopnduc244.com`).

---

## Bước 1: Trỏ tên miền về IP của VPS
Vào trang quản lý DNS của nơi mua tên miền (Cloudflare, Tenten, PA Việt Nam, Namecheap...), thêm 2 bản ghi **A**:

| Loại (Type) | Tên (Host / Name) | Giá trị (Value) |
|---|---|---|
| `A` | `@` | `<IP_VPS_CUA_BAN>` |
| `A` | `www` | `<IP_VPS_CUA_BAN>` |

*(Nếu dùng Cloudflare thì tạm tắt đám mây cam sang **DNS only** lúc đầu để Caddy cấp chứng chỉ SSL nhanh trong 10 giây, sau đó bật lại thoải mái.)*

---

## Bước 2: Upload mã nguồn lên VPS
Dùng phần mềm **WinSCP** hoặc **FileZilla** (giao thức SFTP, cổng `22`, tài khoản `root` + mật khẩu VPS) tải toàn bộ thư mục `acc-shop` lên đường dẫn:

```text
/var/www/acc-shop
```

> **Lưu ý khi upload:**
> - **KHÔNG cần upload** thư mục `node_modules` (script trên VPS sẽ tự cài mới nhanh hơn).
> - **NHỚ upload kèm** các file sau nếu muốn giữ nguyên dữ liệu đã cài sẵn trên máy: `data.db`, `.datakey`, `.session-secret`, và thư mục `uploads/`.

---

## Bước 3: Chạy 1 lệnh cài đặt tự động trên VPS
Mở SSH vào VPS (bằng PowerShell trên Windows: `ssh root@<IP_VPS_CUA_BAN>`), sau đó chạy đúng 2 lệnh:

```bash
cd /var/www/acc-shop
sudo bash deploy/setup-vps.sh shopnduc244.com
```
*(Thay `shopnduc244.com` bằng tên miền thật của bạn.)*

Script sẽ tự động:
- Cài **Node.js 22 LTS** (hỗ trợ sẵn SQLite gốc, không lỗi biên dịch).
- Cài **PM2** và bật shop chạy ngầm **24/7** (tự khởi động lại khi VPS reboot).
- Cài **Caddy** và tự cấp chứng chỉ **SSL HTTPS (ổ khoá xanh)** miễn phí tự gia hạn.

---

## Bước 4: Kích hoạt Đăng nhập Google trên tên miền thật
1. Vào **Google Cloud Console → APIs & Services → Credentials → OAuth Client ID** bạn đã tạo.
2. Mục **Authorized JavaScript origins**, bấm **+ ADD URI** thêm tên miền thật:
   - `https://shopnduc244.com`
   - `https://www.shopnduc244.com`
3. Bấm **Save**.
4. Vào `https://shopnduc244.com/admin/settings` kiểm tra ô **Google OAuth Client ID** đã điền đúng mã và **Lưu**.

---

## Bước 5: Bảo mật & Vận hành hằng ngày
- **Đổi mật khẩu Chủ Shop ngay:** truy cập `https://shopnduc244.com/admin/password`.
- **Kiểm tra trạng thái shop trên VPS:**
  ```bash
  pm2 status
  pm2 logs shop-acc-nduc244 --lines 50
  ```
- **Khởi động lại shop sau khi sửa code:**
  ```bash
  pm2 restart shop-acc-nduc244
  ```
- **Kiểm tra đồng nhất database:**
  ```bash
  cd /var/www/acc-shop && npm run db:check
  ```
- **Sao lưu quan trọng:** Định kỳ tải về máy 3 thứ này để không bao giờ mất dữ liệu & mật khẩu acc:
  1. `data.db` (database)
  2. `.datakey` (khoá giải mã mật khẩu acc đã đăng — **mất file này không giải mã lại được!**)
  3. Thư mục `uploads/` (toàn bộ ảnh acc & ảnh danh mục đã tải lên)
