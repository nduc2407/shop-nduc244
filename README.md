# Shop Nduc – Shop bán acc game

Website bán tài khoản game gồm 3 khu vực tách biệt:

| Khu vực | Đường dẫn | Dành cho |
|---|---|---|
| Cửa hàng | `/` , `/acc/:id` | Khách xem và tìm acc |
| Trang người dùng | `/login`, `/register`, `/me`, `/me/deposit`, `/me/orders` | Thành viên: đăng ký, nạp tiền, mua acc, xem acc đã mua |
| Trang quản trị | `/admin/login`, `/admin` | Admin: đăng acc, duyệt nạp tiền, quản lý thành viên |

Admin và user **đăng nhập ở hai trang riêng**. Tài khoản admin không đăng nhập được ở trang user và ngược lại.

## Chạy thử

```bash
npm install
npm start
```

Mở http://localhost:3000. Lần chạy đầu tiên, terminal sẽ in ra tài khoản admin
(mặc định `admin`, mật khẩu tự sinh ngẫu nhiên). Đăng nhập tại `/admin/login`,
rồi vào **Đổi mật khẩu** để đặt mật khẩu của bạn.

Muốn tự đặt ngay từ đầu: `ADMIN_USER=tenadmin ADMIN_PASS=matkhau_manh npm start`

## Cách dùng cho admin

1. **Danh mục**: tạo danh mục game (Liên Quân, Free Fire, Roblox...).
2. **Đăng acc mới**: điền tiêu đề, giá, mô tả, ảnh, thông tin đăng nhập.
   - Đăng hàng loạt: mỗi dòng trong ô thông tin đăng nhập (`taikhoan|matkhau`) là một acc riêng.
3. **Duyệt nạp tiền**: khách chuyển khoản kèm nội dung `NAP<ID>` rồi gửi lệnh nạp. Bạn đối chiếu sao kê ngân hàng và bấm **Duyệt** để cộng tiền (mỗi lệnh chỉ cộng một lần).
4. **Thành viên**: điều chỉnh số dư, khoá/mở khoá tài khoản.

## Cấu hình (biến môi trường)

| Biến | Ý nghĩa |
|---|---|
| `PORT` | Cổng chạy (mặc định 3000) |
| `SHOP_NAME`, `SHOP_TAGLINE`, `SHOP_CONTACT` | Tên, slogan, thông tin liên hệ hiển thị |
| `BANK_NAME`, `BANK_ACCOUNT`, `BANK_OWNER` | Thông tin ngân hàng nhận tiền, hiện ở trang nạp tiền |
| `ADMIN_USER`, `ADMIN_PASS` | Tài khoản admin tạo ở lần chạy đầu |
| `SESSION_SECRET` | Khoá phiên (tự sinh vào `.session-secret` nếu không đặt) |
| `DATA_KEY` | Khoá mã hoá thông tin acc (tự sinh vào `.datakey` nếu không đặt) |
| `COOKIE_SECURE=1` | Bật khi chạy HTTPS |
| `TRUST_PROXY=1` | Bật khi chạy sau Nginx/Cloudflare |
| `DB_FILE` | Đường dẫn file SQLite (mặc định `data.db`) |

## Triển khai thật

- Chạy sau Nginx/Caddy có **HTTPS**, đặt `COOKIE_SECURE=1` và `TRUST_PROXY=1`.
- Giữ tiến trình chạy bằng `pm2 start server.js --name shopnduc` hoặc systemd.
- **Sao lưu `data.db` và `.datakey` cùng nhau.** Mất `.datakey` (hoặc `DATA_KEY`) thì không giải mã được thông tin các acc đã đăng.
- Thông tin đăng nhập acc được mã hoá AES-256-GCM trong database, chỉ người mua mới xem được.
- Phiên đăng nhập đang lưu trong bộ nhớ nên sẽ mất khi khởi động lại server (người dùng chỉ cần đăng nhập lại). Nếu cần bền hơn, thay bằng session store như `connect-sqlite3`.
- Nạp tiền hiện là duyệt thủ công. Muốn tự động cần tích hợp cổng thanh toán/webhook ngân hàng của nhà cung cấp bạn chọn.

## Cấu trúc

```
server.js          khởi động, session, bảo mật cơ bản
lib/db.js          schema SQLite + giao dịch mua acc / duyệt nạp
lib/crypto.js      mã hoá thông tin acc
lib/middleware.js  đăng nhập, phân quyền, CSRF
routes/            public.js (khách), user.js (thành viên), admin.js (quản trị)
views/             giao diện EJS
public/style.css   giao diện
uploads/           ảnh acc do admin tải lên
```

## Ảnh cho từng acc

Khi đăng hoặc sửa acc, chọn **nhiều ảnh chụp màn hình thật** của acc đó (sảnh, tướng, skin, rank...), tối đa 8 ảnh mỗi lần.
Ảnh đầu tiên là ảnh bìa hiện ngoài trang chủ; trang chi tiết có thư viện ảnh để khách bấm xem từng ảnh.
Khi sửa acc, tick "Xoá ảnh này" để gỡ ảnh, hoặc chọn thêm ảnh mới.

## Mã QR nạp tiền (VietQR)

Trang `/me/deposit` tự hiện mã QR đã điền sẵn **số tài khoản, số tiền và nội dung `NAP<ID>`**.
Khách chọn số tiền thì QR đổi theo; quét bằng app ngân hàng nào cũng được. Mã được tạo ngay trên server, không gọi dịch vụ bên ngoài.

Bật QR bằng cách đặt thêm `BANK_BIN` (mã 6 số của ngân hàng nhận tiền):

```bash
BANK_BIN=970436 BANK_NAME="Vietcombank" BANK_ACCOUNT=0123456789 BANK_OWNER="NGUYEN VAN A" npm start
```

Một số mã BIN thường gặp (hãy đối chiếu lại với danh sách ngân hàng của NAPAS trước khi dùng):

| Ngân hàng | BIN | Ngân hàng | BIN |
|---|---|---|---|
| Vietcombank | 970436 | MB Bank | 970422 |
| VietinBank | 970415 | Techcombank | 970407 |
| BIDV | 970418 | ACB | 970416 |
| Agribank | 970405 | VPBank | 970432 |
| TPBank | 970423 | Sacombank | 970403 |

**Trước khi mở bán, hãy tự quét thử** bằng app ngân hàng của bạn: kiểm tra đúng tên chủ tài khoản, số tiền và nội dung.
Không đặt `BANK_BIN` thì trang nạp tiền chỉ hiện thông tin chuyển khoản dạng chữ.
Việc cộng tiền vẫn do admin duyệt thủ công sau khi đối chiếu sao kê.
