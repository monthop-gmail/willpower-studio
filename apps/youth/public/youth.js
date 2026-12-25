"use strict";
// หน้าของผู้ตรวจ: ฟังทีละท่อน แล้วตอบ 5 ข้อ
(function () {
  var app = document.getElementById("app");
  var token = (location.pathname.match(/^\/r\/([A-Za-z0-9_-]+)$/) || [])[1] || "";
  var cleanup = null, group = "";
  var Q = [
    ["text_ok", "1. ตัวหนังสือตรงกับเสียงไหม", [["yes", "ตรง"], ["minor", "ผิดเล็กน้อย"], ["no", "ผิดมาก"]]],
    ["topic_ok", "2. ตรงกับหัวข้อนี้ไหม", [["yes", "ตรง"], ["unsure", "ไม่แน่ใจ"], ["no", "ไม่ตรง"]]],
    ["age", "3. เหมาะกับวัยไหน", [["0-17", "0–17 ปี"], ["18-30", "18–30 ปี"], ["both", "ได้ทั้งสองวัย"], ["none", "ไม่เหมาะทั้งสองวัย"]]],
    ["risk", "4. มีจุดที่เด็กหรือคนรุ่นใหม่อาจเข้าใจผิด หรือฟังแล้วรู้สึกแย่ลงไหม", [["no", "ไม่มี"], ["yes", "มี"]]],
    ["verdict", "5. โดยรวมแล้ว", [["use", "ใช้ได้"], ["fix", "ต้องแก้ก่อน"], ["drop", "ไม่ควรใช้"]]],
  ];
  // ชุดช่วงวัย: ไม่บอกวัยที่ผู้คัดเสนอ ให้ผู้ฟังเลือกเอง
  var QS = [
    Q[0],
    ["age", "2. เหมาะกับช่วงวัยไหน (เลือกได้หลายข้อ)", [["child", "เด็ก"], ["student", "วัยเรียน"], ["work", "เริ่มทำงาน"], ["family", "สร้างครอบครัว"], ["mid", "กลางคน"], ["old", "ชรา"], ["none", "ไม่เหมาะกับวัยใดเลย"]], true],
    ["risk", "3. มีจุดที่ผู้ฟังอาจเข้าใจผิด หรือฟังแล้วรู้สึกแย่ลงไหม", Q[3][2]],
    ["verdict", "4. โดยรวมแล้ว", Q[4][2]],
  ];
  var VERDICT = { use: "ใช้ได้", fix: "ต้องแก้ก่อน", drop: "ไม่ควรใช้" };

  function h(tag, attrs) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "class") el.className = attrs[k];
      else if (k === "text") el.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c != null) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }
  function show(nodes) {
    if (cleanup) { cleanup(); cleanup = null; }
    app.textContent = "";
    nodes.forEach(function (n) { if (n) app.appendChild(n); });
    window.scrollTo(0, 0);
  }
  function api(path, body) {
    var opt = { credentials: "same-origin", headers: {} };
    if (body) { opt.method = "POST"; opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    return fetch(path, opt).catch(function () { throw new Error("ต่ออินเทอร์เน็ตไม่ได้ กรุณาลองใหม่"); }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (res.status === 401 && path !== "/api/login") { loginView(); var x = new Error(""); x.login = true; throw x; }
        if (!res.ok) throw new Error(d.message || "ระบบขัดข้อง ลองใหม่อีกครั้ง");
        return d;
      });
    });
  }
  function clock(ms) { var s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60); return m + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }
  function problem(e) {
    if (!e.login) show([h("p", { class: "err", text: e.message }), h("button", { class: "wide", text: "ลองใหม่", onclick: listView })]);
  }

  function loginView() {
    var err = h("p", { class: "err", role: "alert" });
    var pw = h("input", { type: "password", autocomplete: "current-password", "aria-label": "รหัสผ่าน" });
    var btn = h("button", { class: "primary wide", type: "submit", text: "เข้าใช้งาน" });
    show([h("h1", { text: "ฟังคัดธรรมะเพื่อเยาวชน" }), h("form", { onsubmit: function (ev) {
      ev.preventDefault();
      if (!pw.value) { err.textContent = "กรุณาพิมพ์รหัสผ่านก่อน"; return; }
      btn.disabled = true; err.textContent = "";
      api("/api/login", { token: token, password: pw.value }).then(listView, function (e) { err.textContent = e.message; btn.disabled = false; });
    } }, h("p", { text: "พิมพ์รหัสผ่านที่ได้รับจากผู้ประสานงาน" }), pw,
      h("label", { class: "check" }, h("input", { type: "checkbox", onchange: function (ev) { pw.type = ev.target.checked ? "text" : "password"; } }), "แสดงรหัสที่พิมพ์"),
      err, btn)]);
  }

  function listView(saved) {
    return api("/api/me").then(function (me) {
      // มีท่อนสองชุด: แยกให้เลือก ชุดใหม่จะได้ไม่ไปต่อท้ายรายการยาว
      var has = function (g) { return me.clips.filter(function (c) { return c.ask === g; }); };
      var both = has("").length && has("stages").length, tabs = null;
      if (both) {
        me.clips = has(group);
        tabs = h("div", { class: "opts" });
        [["", "เพื่อเยาวชน"], ["stages", "ตามช่วงวัย"]].forEach(function (g) {
          tabs.appendChild(h("button", { class: group === g[0] ? "primary" : null, "aria-pressed": String(group === g[0]), text: g[1], onclick: function () { group = g[0]; listView(); } }));
        });
      }
      var done = me.clips.filter(function (c) { return c.mine; }).length;
      var nodes = [
        h("div", { class: "topbar" }, h("span", { class: "who", text: "เข้าใช้ในชื่อ " + me.code }),
          h("a", { class: "tb", href: "/", text: "วิธีใช้" }),
          h("button", { class: "tb", text: "ออกจากระบบ", onclick: function () {
            if (window.confirm("ออกจากระบบใช่ไหม? ครั้งหน้าต้องเปิดลิงก์เดิมแล้วพิมพ์รหัสผ่านอีกครั้ง")) api("/api/logout", {}).then(loginView, loginView);
          } })),
        saved === true ? h("p", { class: "hint", role: "status", text: "✓ บันทึกความเห็นแล้ว ขอบพระคุณ" }) : null,
        h("h1", { text: "ท่อนที่ให้ช่วยฟัง" }), tabs,
        me.clips.length ? h("p", { text: "ท่านตรวจแล้ว " + done + " จาก " + me.clips.length + " ท่อน" }) : h("p", { class: "hint", text: "ยังไม่มีท่อนที่เปิดให้ตรวจ กรุณารอผู้ประสานงานแจ้งอีกครั้ง" }),
      ];
      me.clips.forEach(function (c) {
        var st = c.mine ? "✓ ท่านตอบแล้ว: " + VERDICT[c.mine] : c.decided ? "ตัดสินแล้ว ไม่ต้องตรวจ" : c.enough ? "มีผู้ตรวจครบแล้ว ฟังเพิ่มได้" : "ยังไม่ได้ตรวจ";
        nodes.push(h("button", { class: "card" + (c.mine ? " done" : ""), onclick: function () { clipView(c.id); } },
          h("span", { class: "no", text: "หัวข้อ " + c.topic + " " + c.topic_title }),
          h("span", { class: "st", text: c.source_title }),
          h("span", { class: "st lines", text: (c.form ? c.form + " · " : "") + "ยาว " + clock(c.end_ms - c.start_ms) + " นาที" }),
          h("span", { class: "st" + (c.mine ? " ok" : ""), text: st })));
      });
      show(nodes);
    }).catch(problem);
  }

  // เสียงจากไฟล์ของเรา: เล่นเฉพาะช่วงของท่อน หยุดเองเมื่อจบ กดเล่นต่อได้ถ้าอยากฟังบริบท
  function audioBox(c) {
    var a = new Audio(), start = c.start_ms / 1000, end = c.end_ms / 1000, ready = false, passed = false;
    a.preload = "metadata"; a.src = "/api/audio/" + c.id;
    var msg = h("p", { class: "err", role: "alert" });
    var time = h("div", { class: "center small", text: "0:00 / " + clock(c.end_ms - c.start_ms) });
    function seek(t) { a.currentTime = Math.max(0, t); passed = a.currentTime >= end; }
    var play = h("button", { class: "primary", text: "▶ เล่น", onclick: function () {
      if (!a.paused) { a.pause(); return; }
      if (!ready && a.readyState >= 1) { ready = true; seek(start); }
      a.play().catch(function () { msg.textContent = "เล่นเสียงไม่ได้ กรุณาลองกดอีกครั้ง หรือแจ้งผู้ประสานงาน"; });
    } });
    a.addEventListener("loadedmetadata", function () { if (!ready) { ready = true; seek(start); } });
    a.addEventListener("play", function () { play.textContent = "⏸ หยุด"; msg.textContent = ""; });
    a.addEventListener("pause", function () { play.textContent = "▶ เล่น"; });
    a.addEventListener("error", function () { msg.textContent = "เปิดเสียงไม่ได้ในขณะนี้ กรุณาลองใหม่ หรือแจ้งผู้ประสานงาน"; });
    a.addEventListener("timeupdate", function () {
      if (!ready) return;
      var t = a.currentTime - start;
      time.textContent = (t < 0 ? "ก่อนเริ่มท่อน " + clock(-t * 1000) : clock(t * 1000)) + " / " + clock(c.end_ms - c.start_ms);
      if (!passed && a.currentTime >= end) { passed = true; a.pause(); time.textContent = "จบท่อนแล้ว กดเล่นต่อเพื่อฟังช่วงถัดไปได้"; }
    });
    cleanup = function () { a.pause(); a.removeAttribute("src"); a.load(); };
    return h("div", { class: "player" }, time, h("div", { class: "btns" }, play,
      h("button", { text: "⏪ 10 วินาที", onclick: function () { seek(a.currentTime - 10); } }),
      h("button", { text: "เริ่มใหม่", onclick: function () { seek(start); } })), msg);
  }
  function youtubeBox(c) {
    var s = Math.floor(c.start_ms / 1000), e = Math.ceil(c.end_ms / 1000);
    // YouTube ต้องรู้ว่าฝังจากเว็บใด ส่งเฉพาะชื่อเว็บ ไม่ส่งลิงก์ส่วนตัว
    return h("div", null, h("div", { class: "yt" }, h("iframe", {
      src: "https://www.youtube-nocookie.com/embed/" + c.youtube_id + "?rel=0&playsinline=1&start=" + s + "&end=" + e,
      title: c.source_title, allow: "encrypted-media; fullscreen; picture-in-picture", allowfullscreen: "", referrerpolicy: "strict-origin-when-cross-origin",
    })), h("p", { class: "small", text: "ท่อนนี้คือช่วง " + clock(c.start_ms) + "–" + clock(c.end_ms) + " ของคลิป" }));
  }

  // ข้อที่เลือกได้หลายคำตอบ: "none" เลือกพร้อมข้ออื่นไม่ได้
  function many(q, opts, old, set) {
    var had = old ? old.split(",") : [], boxes = q[2].map(function (o) {
      var b = h("input", { type: "checkbox", value: o[0], onchange: function () {
        if (b.checked) boxes.forEach(function (x) { if (x !== b && (b.value === "none" || x.value === "none")) x.checked = false; });
        read();
      } });
      b.checked = had.indexOf(o[0]) >= 0;
      opts.appendChild(h("label", null, b, o[1]));
      return b;
    });
    function read() {
      var v = boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
      set(v[0] === "none" ? "none" : v.length ? v : null);
    }
    read();
  }

  function clipView(id) {
    api("/api/clip/" + id).then(function (c) {
      var ans = {}, mine = c.mine || {}, sets = {}, qs = c.ask === "stages" ? QS : Q;
      show([]);
      var player = c.youtube_id ? youtubeBox(c) : audioBox(c);
      var note = h("textarea", { rows: "3", "aria-label": "หมายเหตุ" }); note.value = mine.note || "";
      var err = h("p", { class: "err", role: "alert" });
      var save = h("button", { class: "primary wide", type: "submit", text: mine.verdict ? "บันทึกความเห็นที่แก้" : "บันทึกความเห็น" });
      var form = h("form", { onsubmit: function (ev) {
        ev.preventDefault();
        var miss = qs.filter(function (q) { sets[q[0]].classList.toggle("missing", !ans[q[0]]); return !ans[q[0]]; });
        if (miss.length) { err.textContent = "กรุณาตอบให้ครบทุกข้อ"; sets[miss[0][0]].scrollIntoView({ block: "center" }); return; }
        save.disabled = true; err.textContent = "";
        var body = { clip_id: c.id, note: note.value };
        qs.forEach(function (q) { body[q[0]] = ans[q[0]]; });
        api("/api/review", body).then(function () { listView(true); }, function (e) { err.textContent = e.message; save.disabled = false; });
      } });
      qs.forEach(function (q) {
        var opts = h("div", { class: "opts" });
        if (q[3]) many(q, opts, mine[q[0]], function (v) { ans[q[0]] = v; if (v && sets[q[0]]) sets[q[0]].classList.remove("missing"); });
        else q[2].forEach(function (o) {
          var r = h("input", { type: "radio", name: q[0], value: o[0], onchange: function () { ans[q[0]] = o[0]; sets[q[0]].classList.remove("missing"); } });
          if (mine[q[0]] === o[0]) { r.checked = true; ans[q[0]] = o[0]; }
          opts.appendChild(h("label", null, r, o[1]));
        });
        form.appendChild(sets[q[0]] = h("fieldset", null, h("legend", { text: q[1] }), opts));
      });
      form.appendChild(h("fieldset", null, h("legend", { text: "หมายเหตุ" }), h("p", { class: "small", text: "ถ้าเลือก “ต้องแก้ก่อน” หรือ “ไม่ควรใช้” ช่วยเขียนสั้น ๆ ว่าเพราะอะไร" }), note));
      form.appendChild(err); form.appendChild(save);
      [
        h("button", { class: "plain", text: "← กลับไปรายการ", onclick: listView }),
        h("p", { class: "topic", text: "หัวข้อ " + c.topic + ": " + c.topic_title }),
        h("h2", { text: c.source_title }),
        c.ask === "stages" && c.form ? h("p", { class: "small", text: c.form }) : null,
        player,
        h("h2", { text: "ตัวหนังสือที่ถอดไว้" }),
        h("p", { class: "small", text: "ถอดด้วยเครื่อง ยังมีคำผิด ให้ยึดเสียงเป็นหลัก" }),
        h("p", { class: "say", text: c.transcript }),
        c.gist ? h("p", { class: "small", text: "เรื่องย่อ (คำสรุปโดย AI ยังไม่มีคนตรวจ ไม่ใช่คำของหลวงพ่อ): " + c.gist }) : null,
        c.decided ? h("p", { class: "hint", text: "ท่อนนี้ตัดสินแล้ว ฟังได้แต่แก้ความเห็นไม่ได้" }) : form,
      ].forEach(function (n) { if (n) app.appendChild(n); });
    }).catch(problem);
  }

  listView();
})();
