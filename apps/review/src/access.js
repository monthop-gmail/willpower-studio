// ตรวจ JWT ของ Cloudflare Access สำหรับหน้าหลังบ้านของทีม
// ถ้าไม่ได้ตั้ง ACCESS_TEAM_DOMAIN และ ACCESS_AUD จะปฏิเสธทุกคำขอ (ปิดไว้ก่อน)
import { b64url, b64urlDecode, getCookie, isLocal, sha256hex } from "./util.js";

let jwks = { keys: null, at: 0, domain: "" };

async function getKeys(domain) {
  if (jwks.keys && jwks.domain === domain && Date.now() - jwks.at < 3600_000) return jwks.keys;
  const res = await fetch(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("access certs");
  const j = await res.json();
  jwks = { keys: j.keys || [], at: Date.now(), domain };
  return jwks.keys;
}

export async function adminIdentity(request, env) {
  // ใช้ได้เฉพาะตอนรันบนเครื่องตัวเอง (localhost) เพื่อพัฒนาและทดสอบ
  if (env.DEV_ADMIN_BYPASS_EMAIL && isLocal(request)) return env.DEV_ADMIN_BYPASS_EMAIL;
  if (await adminCookieValid(request, env)) return "admin";
  const domain = env.ACCESS_TEAM_DOMAIN, aud = env.ACCESS_AUD;
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!domain || !aud || !jwt) return null;
  try {
    const [h, p, s] = jwt.split(".");
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
    if (header.alg !== "RS256") return null;
    const jwk = (await getKeys(domain)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (payload.iss !== `https://${domain}`) return null;
    if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
    return payload.email || payload.sub || null;
  } catch {
    return null;
  }
}

// ---------- ทางเลือกที่ง่ายกว่า Access: รหัสผ่านหลังบ้าน (ADMIN_PASSWORD) ----------
// คุกกี้ไม่เก็บในฐานข้อมูล: เป็นเวลาหมดอายุ + ลายเซ็น HMAC ที่ผูกกับรหัสผ่าน เปลี่ยนรหัสผ่าน = ทุกเครื่องหลุด
export const ADMIN_COOKIE = "wr_a";
const ADMIN_HOURS = 12;

async function adminKey(env) {
  const raw = new TextEncoder().encode("wr-admin:" + (await sha256hex(env.ADMIN_PASSWORD)));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function adminCookieValue(env) {
  const exp = String(Date.now() + ADMIN_HOURS * 3600_000);
  const sig = await crypto.subtle.sign("HMAC", await adminKey(env), new TextEncoder().encode(exp));
  return { value: `${exp}.${b64url(sig)}`, maxAge: ADMIN_HOURS * 3600 };
}

async function adminCookieValid(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const c = getCookie(request, ADMIN_COOKIE);
  if (!c) return false;
  const [exp, sig] = c.split(".");
  if (!/^\d+$/.test(exp || "") || !sig || Number(exp) < Date.now()) return false;
  try {
    return await crypto.subtle.verify("HMAC", await adminKey(env), b64urlDecode(sig), new TextEncoder().encode(exp));
  } catch {
    return false;
  }
}
