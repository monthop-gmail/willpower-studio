-- ผู้ตรวจ: เก็บเฉพาะรหัสอ้างอิง (เช่น R1) ไม่เก็บชื่อจริง เบอร์ หรือ LINE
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

CREATE TABLE episodes (
  no INTEGER PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  drive_file_id TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0
);

-- บทถอดที่ใช้ตรวจ ทีละช่วงตาม SRT ข้อความเดิมจากเครื่องไม่ถูกแก้ทับ
CREATE TABLE segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  episode_no INTEGER NOT NULL REFERENCES episodes(no),
  idx INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  UNIQUE (episode_no, idx)
);

-- สถานะ: assigned → listening → listened → fixed → verified
CREATE TABLE assignments (
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
  episode_no INTEGER NOT NULL REFERENCES episodes(no),
  status TEXT NOT NULL DEFAULT 'assigned',
  position_ms INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (reviewer_id, episode_no)
);

-- บรรทัดที่ผู้ตรวจกดว่าไม่ตรงกับเสียง
CREATE TABLE marks (
  segment_id INTEGER NOT NULL REFERENCES segments(id),
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (segment_id, reviewer_id)
);

-- ประวัติการแก้ข้อความโดยทีม แถวล่าสุดของแต่ละช่วงคือข้อความที่ใช้
CREATE TABLE edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  segment_id INTEGER NOT NULL REFERENCES segments(id),
  new_text TEXT NOT NULL,
  editor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX edits_segment ON edits(segment_id, id);
