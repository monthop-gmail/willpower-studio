-- ผู้ตรวจ: เก็บเฉพาะรหัสอ้างอิง (เช่น Y1) ไม่เก็บชื่อจริง เบอร์ หรือ LINE
CREATE TABLE reviewers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
  expires_at TEXT NOT NULL
);
CREATE TABLE login_fails (
  token_hash TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX login_fails_token ON login_fails(token_hash, at);

CREATE TABLE topics (no INTEGER PRIMARY KEY, title TEXT NOT NULL);

-- ท่อนที่ให้ตรวจ: เสียงจากไฟล์ของเรา (episode_no) หรือจาก YouTube (youtube_id) อย่างใดอย่างหนึ่ง
CREATE TABLE clips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  topic INTEGER NOT NULL REFERENCES topics(no),
  star INTEGER NOT NULL DEFAULT 0,
  open INTEGER NOT NULL DEFAULT 0,          -- 1 = ผู้ตรวจเห็นแล้ว
  episode_no INTEGER,
  youtube_id TEXT,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  source_title TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '',
  age TEXT NOT NULL DEFAULT '',
  gist TEXT NOT NULL DEFAULT '',            -- คำสรุปของผู้คัด ไม่ใช่คำของหลวงพ่อ
  caution TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT ''       -- บทถอดจากเครื่อง ยังไม่ตรวจ
);

-- ความเห็นของผู้ตรวจแต่ละคน (แก้ของตัวเองได้จนกว่าจะมีผลตัดสิน)
CREATE TABLE reviews (
  clip_id INTEGER NOT NULL REFERENCES clips(id),
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
  text_ok TEXT NOT NULL,
  topic_ok TEXT NOT NULL,
  age TEXT NOT NULL,
  risk TEXT NOT NULL,
  verdict TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (clip_id, reviewer_id)
);

-- ผลตัดสินของผู้ประสานงาน
CREATE TABLE decisions (
  clip_id INTEGER PRIMARY KEY REFERENCES clips(id),
  verdict TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  decided_at TEXT NOT NULL DEFAULT (datetime('now'))
);
