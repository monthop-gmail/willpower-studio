// willpower-youth: ทีมฟังท่อนธรรมะที่คัดไว้สำหรับเยาวชน แล้วให้ความเห็นว่าใช้ได้หรือไม่
// ใช้ส่วนล็อกอินหลังบ้าน การเล่นเสียงจาก Drive และเครื่องมือกลางร่วมกับ apps/review
import { ADMIN_COOKIE, adminCookieValue, adminIdentity } from "../../review/src/access.js";
import { streamDriveAudio } from "../../review/src/drive.js";
import { fail, getCookie, json, randomToken, readJson, safeEqual, sha256hex, withSecurity } from "../../review/src/util.js";

const COOKIE = "wy_s";
const NEED = 2; // จำนวนผู้ตรวจต่อท่อน
const CHOICES = {
  text_ok: ["yes", "minor", "no"],
  topic_ok: ["yes", "unsure", "no"],
  age: ["0-17", "18-30", "both", "none"],
  risk: ["no", "yes"],
  verdict: ["use", "fix", "drop"],
};
// ชุด "ช่วงวัย" (topics.ask = 'stages'): เลือกได้หลายวัย เก็บคั่นด้วยจุลภาค ไม่ถามว่าตรงหัวข้อไหม
const STAGES = ["child", "student", "work", "family", "mid", "old"];
function stageAnswer(b) {
  const a = b.age === "none" ? ["none"] : Array.isArray(b.age) ? STAGES.filter((s) => b.age.includes(s)) : [];
  return { ...b, topic_ok: "yes", age: a.length && (b.age === "none" || a.length === b.age.length) ? a.join(",") : "" };
}
// เพิ่มจากค่ากลาง: ฝังตัวเล่น YouTube ได้เท่านั้น
const CSP = "default-src 'self'; media-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const secure = (res) => withSecurity(res, { "Content-Security-Policy": CSP });

export default {
  async fetch(request, env) {
    try {
      return secure(await route(request, env));
    } catch (e) {
      console.error("unhandled", e && e.stack ? e.stack : e);
      return secure(fail(500, "server_error", "ระบบขัดข้อง ลองใหม่อีกครั้ง"));
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const get = request.method === "GET";
  const post = request.method === "POST";

  if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } });
  if (get && path === "/") return asset(request, env, "/home.html");
  if (get && /^\/r\/[A-Za-z0-9_-]{20,}$/.test(path)) {
    if (url.searchParams.has("manifest")) return manifest(path);
    return asset(request, env, "/youth.html"); // หน้าเดียวกันเสมอ ไม่บอกว่าลิงก์ใช้ได้หรือไม่
  }
  if (get && (path === "/admin" || path === "/admin/")) {
    if (!env.ADMIN_PASSWORD && !(await adminIdentity(request, env))) return new Response("Forbidden", { status: 403 });
    return asset(request, env, "/admin.html");
  }
  if (get && (/^\/(youth|admin)\.(js|css)$/.test(path) || /^\/icon-(180|192|512)\.png$/.test(path))) return env.ASSETS.fetch(request);
  if (get && path === "/favicon.ico") return env.ASSETS.fetch(new Request(new URL("/icon-192.png", url)));

  if (path.startsWith("/api/admin/")) {
    if (path === "/api/admin/login" && post) return adminLogin(request, env);
    if (path === "/api/admin/logout" && post) {
      return json({ ok: true }, 200, { "Set-Cookie": `${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    if (!(await adminIdentity(request, env))) return env.ADMIN_PASSWORD ? fail(401, "admin_login", "กรุณาใส่รหัสผ่านหลังบ้าน") : fail(403, "forbidden", "ไม่มีสิทธิ์");
    return adminApi(request, env, url);
  }
  if (path === "/api/login" && post) return login(request, env);
  if (path.startsWith("/api/")) {
    const reviewer = await currentReviewer(request, env);
    if (!reviewer) return fail(401, "login_required", "กรุณาใส่รหัสผ่าน");
    return reviewerApi(request, env, url, reviewer);
  }
  return new Response("ไม่พบหน้านี้", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

async function asset(request, env, name) {
  const res = await env.ASSETS.fetch(new Request(new URL(name, request.url), { headers: request.headers }));
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", "private, no-store");
  return out;
}

function manifest(path) {
  const icon = (n, purpose) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose });
  return new Response(JSON.stringify({
    name: "ฟังคัดธรรมะเพื่อเยาวชน", short_name: "ฟังคัด", lang: "th", start_url: path, scope: "/", display: "standalone",
    background_color: "#fbf8f1", theme_color: "#1f6b3a", icons: [icon(192, "any"), icon(512, "any"), icon(512, "maskable")],
  }), { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "private, no-store" } });
}

// ---------------------------------------------------------------- ล็อกอิน (หลักเดียวกับ apps/review)

async function login(request, env) {
  const body = await readJson(request);
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!token || !password) return fail(400, "bad_request", "กรุณาใส่รหัสผ่าน");
  const tokenHash = await sha256hex(token);
  const maxFails = parseInt(env.LOGIN_MAX_FAILS || "5", 10);
  await env.DB.prepare("DELETE FROM login_fails WHERE at < datetime('now','-1 day')").run();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM login_fails WHERE token_hash = ? AND at > datetime('now','-15 minutes')",
  ).bind(tokenHash).first();
  if (recent.n >= maxFails) return fail(429, "too_many", "ใส่รหัสผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่");
  const reviewer = await env.DB.prepare("SELECT id, code FROM reviewers WHERE token_hash = ? AND active = 1").bind(tokenHash).first();
  const passOk = !!env.REVIEW_PASSWORD && (await safeEqual(password, env.REVIEW_PASSWORD));
  if (!reviewer || !passOk) {
    await env.DB.prepare("INSERT INTO login_fails (token_hash) VALUES (?)").bind(tokenHash).run();
    return fail(401, "invalid", "รหัสผ่านไม่ถูกต้อง หรือลิงก์นี้ใช้ไม่ได้แล้ว");
  }
  const days = parseInt(env.SESSION_DAYS || "30", 10);
  const sid = randomToken(32);
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
  await env.DB.prepare("INSERT INTO sessions (id_hash, reviewer_id, expires_at) VALUES (?, ?, datetime('now', ?))")
    .bind(await sha256hex(sid), reviewer.id, `+${days} days`).run();
  return json({ ok: true, code: reviewer.code }, 200, {
    "Set-Cookie": `${COOKIE}=${sid}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function adminLogin(request, env) {
  if (!env.ADMIN_PASSWORD) return fail(403, "forbidden", "ไม่มีสิทธิ์");
  const body = await readJson(request);
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) return fail(400, "bad_request", "กรุณาใส่รหัสผ่าน");
  const ipKey = "admin:" + (await sha256hex(request.headers.get("CF-Connecting-IP") || "unknown"));
  const maxFails = parseInt(env.LOGIN_MAX_FAILS || "5", 10);
  const n = await env.DB.prepare(
    `SELECT SUM(token_hash = ?) AS mine, COUNT(*) AS everyone FROM login_fails
     WHERE token_hash LIKE 'admin:%' AND at > datetime('now','-15 minutes')`,
  ).bind(ipKey).first();
  if ((n.mine || 0) >= maxFails || n.everyone >= maxFails * 10) return fail(429, "too_many", "ใส่รหัสผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่");
  if (!(await safeEqual(password, env.ADMIN_PASSWORD))) {
    await env.DB.prepare("INSERT INTO login_fails (token_hash) VALUES (?)").bind(ipKey).run();
    return fail(401, "invalid", "รหัสผ่านไม่ถูกต้อง");
  }
  const c = await adminCookieValue(env);
  return json({ ok: true }, 200, { "Set-Cookie": `${ADMIN_COOKIE}=${c.value}; Path=/; Max-Age=${c.maxAge}; HttpOnly; Secure; SameSite=Strict` });
}

async function currentReviewer(request, env) {
  const sid = getCookie(request, COOKIE);
  if (!sid) return null;
  return env.DB.prepare(
    `SELECT r.id, r.code FROM sessions s JOIN reviewers r ON r.id = s.reviewer_id
     WHERE s.id_hash = ? AND s.expires_at > datetime('now') AND r.active = 1`,
  ).bind(await sha256hex(sid)).first();
}

// ---------------------------------------------------------------- เสียง

async function audio(request, env, clipId, onlyOpen) {
  const c = await env.DB.prepare(`SELECT episode_no FROM clips WHERE id = ?${onlyOpen ? " AND open = 1" : ""}`).bind(clipId).first();
  if (!c || !c.episode_no) return fail(404, "no_audio", "ไม่พบเสียงของท่อนนี้");
  try {
    const ep = await env.REVIEW_DB.prepare("SELECT drive_file_id FROM episodes WHERE no = ?").bind(c.episode_no).first();
    if (!ep || !ep.drive_file_id) return fail(404, "no_audio", "ยังไม่มีไฟล์เสียงของตอนนี้");
    return await streamDriveAudio(env, ep.drive_file_id, request);
  } catch (e) {
    console.error("audio", clipId, e && e.message);
    return fail(502, "audio_unavailable", "เปิดเสียงไม่ได้ในขณะนี้");
  }
}
const isRead = (r) => r.method === "GET" || r.method === "HEAD";

// ---------------------------------------------------------------- ผู้ตรวจ

async function reviewerApi(request, env, url, me) {
  const path = url.pathname;
  let m;

  if (path === "/api/me" && request.method === "GET") {
    // ท่อนที่ยังไม่ได้ตรวจขึ้นก่อน และท่อนที่ยังมีคนตรวจไม่ครบขึ้นก่อนในกลุ่มนั้น
    const rows = await env.DB.prepare(
      `SELECT c.id, c.topic, t.title AS topic_title, t.ask, c.source_title, c.form, c.start_ms, c.end_ms, v.verdict AS mine,
              (SELECT COUNT(*) FROM reviews x WHERE x.clip_id = c.id) >= ${NEED} AS enough,
              EXISTS (SELECT 1 FROM decisions d WHERE d.clip_id = c.id) AS decided
       FROM clips c JOIN topics t ON t.no = c.topic LEFT JOIN reviews v ON v.clip_id = c.id AND v.reviewer_id = ?
       WHERE c.open = 1 ORDER BY v.verdict IS NOT NULL, decided, enough, c.topic, c.star DESC, c.id`,
    ).bind(me.id).all();
    return json({ code: me.code, clips: rows.results });
  }

  if (path === "/api/logout" && request.method === "POST") {
    const sid = getCookie(request, COOKIE);
    if (sid) await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256hex(sid)).run();
    return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }

  if ((m = path.match(/^\/api\/clip\/(\d+)$/)) && request.method === "GET") {
    const c = await env.DB.prepare(
      `SELECT c.id, c.topic, t.title AS topic_title, t.ask, c.source_title, c.form, c.gist, c.transcript, c.youtube_id, c.start_ms, c.end_ms,
              EXISTS (SELECT 1 FROM decisions d WHERE d.clip_id = c.id) AS decided
       FROM clips c JOIN topics t ON t.no = c.topic WHERE c.id = ? AND c.open = 1`,
    ).bind(+m[1]).first();
    if (!c) return fail(404, "not_found", "ไม่พบท่อนนี้");
    // เห็นเฉพาะความเห็นของตัวเอง ไม่เห็นของคนอื่น เพื่อไม่ให้ชี้นำกัน
    const mine = await env.DB.prepare("SELECT text_ok, topic_ok, age, risk, verdict, note FROM reviews WHERE clip_id = ? AND reviewer_id = ?").bind(c.id, me.id).first();
    return json({ ...c, mine });
  }

  if ((m = path.match(/^\/api\/audio\/(\d+)$/)) && isRead(request)) return audio(request, env, +m[1], true);

  if (path === "/api/review" && request.method === "POST") {
    let b = await readJson(request);
    const id = Number.isInteger(b.clip_id) ? b.clip_id : 0;
    const c = await env.DB.prepare(
      "SELECT EXISTS (SELECT 1 FROM decisions d WHERE d.clip_id = c.id) AS decided, t.ask FROM clips c JOIN topics t ON t.no = c.topic WHERE c.id = ? AND c.open = 1",
    ).bind(id).first();
    if (!c) return fail(404, "not_found", "ไม่พบท่อนนี้");
    if (c.decided) return fail(409, "closed", "ท่อนนี้ตัดสินแล้ว แก้ความเห็นไม่ได้");
    const stages = c.ask === "stages";
    if (stages) b = stageAnswer(b);
    for (const k in CHOICES) if (stages && k === "age" ? !b.age : !CHOICES[k].includes(b[k])) return fail(400, "incomplete", "กรุณาตอบให้ครบทุกข้อ");
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 2000) : "";
    if (b.verdict !== "use" && !note) return fail(400, "need_note", "กรุณาเขียนสั้น ๆ ว่าต้องแก้อะไร หรือไม่ใช้เพราะอะไร");
    await env.DB.prepare(
      `INSERT INTO reviews (clip_id, reviewer_id, text_ok, topic_ok, age, risk, verdict, note) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
       ON CONFLICT(clip_id, reviewer_id) DO UPDATE SET text_ok=?3, topic_ok=?4, age=?5, risk=?6, verdict=?7, note=?8, updated_at=datetime('now')`,
    ).bind(id, me.id, b.text_ok, b.topic_ok, b.age, b.risk, b.verdict, note).run();
    return json({ ok: true });
  }
  return fail(404, "not_found", "ไม่พบ");
}

// ---------------------------------------------------------------- หลังบ้าน

async function adminApi(request, env, url) {
  const path = url.pathname;
  const get = request.method === "GET";
  const post = request.method === "POST";
  let m;

  // ข้อมูลทั้งหมดในครั้งเดียว ใช้ทั้งแสดงหน้าหลังบ้านและส่งออกกลับ repo ส่วนตัว
  if (path === "/api/admin/overview" && get) {
    const q = await env.DB.batch([
      env.DB.prepare("SELECT no, title, ask FROM topics ORDER BY no"),
      env.DB.prepare("SELECT * FROM clips ORDER BY topic, star DESC, id"),
      env.DB.prepare(`SELECT v.clip_id, r.code, v.text_ok, v.topic_ok, v.age, v.risk, v.verdict, v.note, v.updated_at
                      FROM reviews v JOIN reviewers r ON r.id = v.reviewer_id ORDER BY v.updated_at`),
      env.DB.prepare("SELECT clip_id, verdict, note, decided_at FROM decisions"),
      env.DB.prepare("SELECT r.id, r.code, r.active, (SELECT COUNT(*) FROM reviews v WHERE v.reviewer_id = r.id) AS done FROM reviewers r ORDER BY r.id"),
    ]);
    const [topics, clips, reviews, decisions, reviewers] = q.map((x) => x.results);
    return json({ need: NEED, topics, clips, reviews, decisions, reviewers });
  }

  if (path === "/api/admin/import" && post) return importClips(await readJson(request), env);

  if (path === "/api/admin/open" && post) {
    const b = await readJson(request);
    const ids = Array.isArray(b.ids) ? b.ids.filter((n) => Number.isInteger(n) && n > 0).slice(0, 500) : [];
    if (!ids.length) return fail(400, "bad_request", "ไม่ได้เลือกท่อน");
    const st = env.DB.prepare("UPDATE clips SET open = ? WHERE id = ?");
    await env.DB.batch(ids.map((id) => st.bind(b.open === false ? 0 : 1, id)));
    return json({ ok: true });
  }

  if (path === "/api/admin/decide" && post) {
    const b = await readJson(request);
    const id = Number.isInteger(b.clip_id) ? b.clip_id : 0;
    if (!(await env.DB.prepare("SELECT 1 AS x FROM clips WHERE id = ?").bind(id).first())) return fail(404, "not_found", "ไม่พบท่อนนี้");
    if (b.verdict === null) {
      await env.DB.prepare("DELETE FROM decisions WHERE clip_id = ?").bind(id).run();
      return json({ ok: true });
    }
    if (!CHOICES.verdict.includes(b.verdict)) return fail(400, "bad_verdict", "ผลตัดสินไม่ถูกต้อง");
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 2000) : "";
    await env.DB.prepare(
      `INSERT INTO decisions (clip_id, verdict, note) VALUES (?1, ?2, ?3)
       ON CONFLICT(clip_id) DO UPDATE SET verdict = ?2, note = ?3, decided_at = datetime('now')`,
    ).bind(id, b.verdict, note).run();
    return json({ ok: true });
  }

  if ((m = path.match(/^\/api\/admin\/audio\/(\d+)$/)) && isRead(request)) return audio(request, env, +m[1], false);

  if (path === "/api/admin/reviewers" && post) {
    const b = await readJson(request);
    const code = typeof b.code === "string" ? b.code.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(code)) return fail(400, "bad_code", "รหัสผู้ตรวจใช้ได้เฉพาะ A-Z 0-9 _ - (ห้ามใส่ชื่อจริง)");
    const token = randomToken(32);
    try {
      await env.DB.prepare("INSERT INTO reviewers (code, token_hash) VALUES (?, ?)").bind(code, await sha256hex(token)).run();
    } catch {
      return fail(409, "exists", "มีรหัสผู้ตรวจนี้แล้ว");
    }
    return json({ ok: true, code, link: `${url.origin}/r/${token}` }); // แสดงครั้งเดียว เก็บเฉพาะ hash
  }

  if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)\/(revoke|restore|rotate)$/)) && post) {
    const id = +m[1];
    const token = m[2] === "rotate" ? randomToken(32) : "";
    const r = token
      ? await env.DB.prepare("UPDATE reviewers SET token_hash = ? WHERE id = ?").bind(await sha256hex(token), id).run()
      : await env.DB.prepare("UPDATE reviewers SET active = ? WHERE id = ?").bind(m[2] === "restore" ? 1 : 0, id).run();
    if (!r.meta.changes) return fail(404, "not_found", "ไม่พบผู้ตรวจ");
    if (m[2] !== "restore") await env.DB.prepare("DELETE FROM sessions WHERE reviewer_id = ?").bind(id).run();
    return json(token ? { ok: true, link: `${url.origin}/r/${token}` } : { ok: true });
  }
  return fail(404, "not_found", "ไม่พบ");
}

// นำเข้าไฟล์ youth-clips/1 จาก repo ส่วนตัว นำเข้าซ้ำได้: ปรับรายละเอียดตาม key โดยผลตรวจ ผลตัดสิน และการเปิดให้ตรวจคงเดิม
async function importClips(b, env) {
  const topics = Array.isArray(b.topics) ? b.topics : [];
  const clips = Array.isArray(b.clips) ? b.clips : [];
  if (b.format !== "youth-clips/1" || !topics.length || !clips.length || clips.length > 500) return fail(400, "bad_file", "ไฟล์ไม่ใช่รูปแบบ youth-clips/1");
  const nos = new Set(topics.filter((t) => Number.isInteger(t.no) && typeof t.title === "string" && t.title).map((t) => t.no));
  const str = (v, n = 500) => (typeof v === "string" ? v.slice(0, n) : "");
  const rows = [];
  for (const c of clips) {
    const ep = Number.isInteger(c.episode_no) ? c.episode_no : null;
    const yt = typeof c.youtube_id === "string" && /^[A-Za-z0-9_-]{11}$/.test(c.youtube_id) ? c.youtube_id : null;
    if (!str(c.key) || !nos.has(c.topic) || !ep === !yt || !Number.isInteger(c.start_ms) || !Number.isInteger(c.end_ms) || c.start_ms < 0 || c.end_ms <= c.start_ms) {
      return fail(400, "bad_clip", `ข้อมูลท่อนที่ ${rows.length + 1} ไม่ถูกต้อง`);
    }
    rows.push([str(c.key), c.topic, c.star ? 1 : 0, c.open ? 1 : 0, ep, yt, c.start_ms, c.end_ms, str(c.source_title), str(c.form), str(c.age), str(c.gist, 2000), str(c.caution, 2000), str(c.transcript, 8000)]);
  }
  const tq = env.DB.prepare("INSERT INTO topics (no, title, ask) VALUES (?1, ?2, ?3) ON CONFLICT(no) DO UPDATE SET title = ?2, ask = ?3");
  const cq = env.DB.prepare(
    `INSERT INTO clips (key, topic, star, open, episode_no, youtube_id, start_ms, end_ms, source_title, form, age, gist, caution, transcript)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
     ON CONFLICT(key) DO UPDATE SET topic=?2, star=?3, episode_no=?5, youtube_id=?6, start_ms=?7, end_ms=?8, source_title=?9, form=?10, age=?11, gist=?12, caution=?13, transcript=?14`,
  );
  await env.DB.batch([...topics.filter((t) => nos.has(t.no)).map((t) => tq.bind(t.no, t.title.slice(0, 300), t.ask === "stages" ? "stages" : "")), ...rows.map((r) => cq.bind(...r))]);
  return json({ ok: true, clips: rows.length });
}
