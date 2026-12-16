// อ่านไฟล์เสียงจาก Google Drive ด้วย service account (สิทธิ์อ่านอย่างเดียว) แล้วสตรีมต่อให้ผู้ฟัง
// เสียงไม่ถูกเก็บไว้ที่ Cloudflare และเบราว์เซอร์ไม่เคยเรียก Drive โดยตรง
import { b64url } from "./util.js";

const enc = new TextEncoder();
let cached = { token: null, exp: 0, key: "" };

function pemToDer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function fetchToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claim = b64url(
    enc.encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: "https://www.googleapis.com/auth/drive.readonly",
        aud: sa.token_uri,
        iat: now,
        exp: now + 3600,
      }),
    ),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${header}.${claim}`));
  const res = await fetch(sa.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claim}.${b64url(sig)}`,
    }),
  });
  if (!res.ok) throw new Error(`drive token ${res.status}`);
  const j = await res.json();
  return { token: j.access_token, exp: now + (j.expires_in || 3600) - 120 };
}

async function accessToken(env, force = false) {
  if (!env.GOOGLE_SA_JSON) throw new Error("GOOGLE_SA_JSON is not set");
  const now = Math.floor(Date.now() / 1000);
  if (!force && cached.token && cached.exp > now && cached.key === env.GOOGLE_SA_JSON) return cached.token;
  const sa = JSON.parse(env.GOOGLE_SA_JSON);
  const t = await fetchToken(sa);
  cached = { ...t, key: env.GOOGLE_SA_JSON };
  return t.token;
}

export async function streamDriveAudio(env, fileId, request) {
  const base = env.DRIVE_API_BASE || "https://www.googleapis.com";
  const url = `${base}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const range = request.headers.get("Range");
  const call = async (force) => {
    const headers = { Authorization: `Bearer ${await accessToken(env, force)}` };
    if (range) headers.Range = range;
    return fetch(url, { headers });
  };
  let res = await call(false);
  if (res.status === 401) res = await call(true);
  if (![200, 206, 416].includes(res.status)) {
    return new Response("audio unavailable", { status: 502 });
  }
  const headers = new Headers({
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "Content-Disposition": "inline",
  });
  for (const h of ["Content-Length", "Content-Range"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers });
}
