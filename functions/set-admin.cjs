/**
 * Cấp / thu hồi quyền quản trị bằng custom claim (an toàn hơn kiểm tra email).
 *
 *   1. Firebase Console → Project settings → Service accounts → Generate new private key
 *      (lưu file JSON ở máy, KHÔNG đưa lên Git / gửi cho ai).
 *   2. cd functions && npm install
 *   3. GOOGLE_APPLICATION_CREDENTIALS=/đường/dẫn/key.json node set-admin.cjs admin@anhson.vn
 *      (thu hồi: thêm --revoke)
 *   4. Người được cấp đăng xuất rồi đăng nhập lại để nhận quyền.
 */
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

const email = process.argv[2];
const revoke = process.argv.includes('--revoke');
if (!email) { console.error('Cách dùng: node set-admin.cjs <email> [--revoke]'); process.exit(1); }

initializeApp({ credential: applicationDefault() });
(async () => {
  const user = await getAuth().getUserByEmail(email);
  const claims = { ...(user.customClaims || {}) };
  if (revoke) delete claims.admin; else claims.admin = true;
  await getAuth().setCustomUserClaims(user.uid, claims);
  console.log((revoke ? 'Đã thu hồi' : 'Đã cấp') + ' quyền quản trị cho ' + email + ' (uid ' + user.uid + ').');
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
