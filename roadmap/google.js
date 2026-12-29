/* Roadmap Schedule on Google Drive.

   On Claude, the page reaches its Sheet through Claude's connector bridge (window.claude.use).
   Here this file stands in that bridge's place and gives the page the same helpers, backed by the
   signed-in person's own Google Drive:

     - every roadmap is one file of the app's own kind in their Drive, holding the rows the page reads;
     - people it is shared with (Google's own Share window) open it here, and what they add waits in
       that same file for the owner to keep or delete;
     - the progress report is a Google Doc kept beside it, named after the roadmap.

   It asks Google for two things only: the files this app makes or the person opens with it
   (drive.file), and a place in Drive's own menus (drive.install). */
(function () {
  "use strict";

  var CFG = window.ROADMAP_CONFIG || {};
  var SCOPE_FILE = "https://www.googleapis.com/auth/drive.file";
  var SCOPE_INSTALL = "https://www.googleapis.com/auth/drive.install";
  var DRIVE = "https://www.googleapis.com/drive/v3";
  var UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
  var SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";     // only to bring in a roadmap kept the old way
  var DOCS = "https://docs.googleapis.com/v1/documents";
  var APP = "roadmap-schedule";
  var MIME_APP = "application/vnd.roadmap-schedule+json";
  var MIME_SHEET = "application/vnd.google-apps.spreadsheet";
  var MIME_DOC = "application/vnd.google-apps.document";
  var MIME_FOLDER = "application/vnd.google-apps.folder";
  var TAB = "Schedule";
  var COLS = 13, MAX_ROWS = 20000, MAX_ADDS = 500;
  var FOLDER = "Roadmap Schedule";
  var LS = "roadmap-google.";
  var FILE_FIELDS = "id,name,mimeType,version,createdTime,ownedByMe,shared,trashed,parents,appProperties,properties," +
    "permissions(id,type,role),capabilities(canEdit),owners(displayName,emailAddress)";

  var G = {
    token: "", exp: 0,
    user: { name: "", email: "" },
    mode: "mine",            // "mine": the person's own roadmaps · "shared": ones other people shared with them
    files: {},               // file id -> what is known of it
    order: [],               // the ids of this mode's files, oldest first
    rmFile: {},              // roadmap id -> file id
    read: false,             // the files have been read at least once
    sharedText: {},          // roadmap id -> the copy the page last handed over (owner side)
    wantShare: {},           // file id -> the owner pressed Share here, before anyone was added
    standing: {},            // roadmap id -> where it stands just now, as the page words it
    access: {},              // file id -> when its report was last matched to the people it is shared with
    start: null,             // the page's own start, held until the person is signed in
    started: false,          // the page is running
    newParent: "",           // Drive's New menu was used inside this folder
    openFirst: "",           // the file asked for in the address
    view: ""                 // a view-only link was opened: this file is shown to look at, with nobody signed in
  };
  var listeners = { shared: [], adds: [], docs: {} };
  var reportListeners = [];

  /* ---------- Small helpers ---------- */

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function enc(s) { return encodeURIComponent(s); }
  function cell(v) { return v == null ? "" : String(v).trim(); }
  function keep(key, v) { try { localStorage.setItem(LS + key, JSON.stringify(v)); } catch (e) {} }
  function kept(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(LS + key) || "null"); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function drop(key) { try { localStorage.removeItem(LS + key); } catch (e) {} }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function newId(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function sayNow() {
    var d = new Date();
    try {
      return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + " · " +
        d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    } catch (e) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  }
  var scripts = {};
  function loadScript(src) {
    if (!scripts[src]) {
      scripts[src] = new Promise(function (done, fail) {
        var s = document.createElement("script");
        s.src = src; s.async = true;
        s.onload = function () { done(); };
        s.onerror = function () { delete scripts[src]; fail({ code: "server_unavailable", retryable: true }); };
        document.head.appendChild(s);
      });
    }
    return scripts[src];
  }
  // One thing at a time with the files: a read never crosses a save.
  var chain = Promise.resolve();
  function inTurn(fn) {
    var p = chain.then(fn, fn);
    chain = p.then(function () {}, function () {});
    return p;
  }

  /* ---------- Signing in ---------- */

  function haveToken() { return !!G.token && Date.now() < G.exp; }
  function dropToken() { G.token = ""; G.exp = 0; drop("token"); }
  function takeToken() {
    var t = kept("token", null);
    if (t && t.t && t.exp > Date.now() + 60000) { G.token = t.t; G.exp = t.exp; }
  }
  // Google's sign-in is made ready ahead of time, so its window opens straight from the person's click.
  // Browsers stop a window that opens any later than that.
  var signer = null, signing = null;
  function readySignIn() {
    return loadScript("https://accounts.google.com/gsi/client").then(function () {
      if (signer) return;
      signer = google.accounts.oauth2.initTokenClient({
        client_id: CFG.clientId,
        scope: SCOPE_FILE + " " + SCOPE_INSTALL,
        prompt: "",
        login_hint: kept("email", "") || undefined,
        callback: function (r) {
          var w = signing; signing = null;
          if (!w) return;
          if (!r || r.error || !r.access_token) { w.fail({ code: "sign_in", message: (r && r.error) || "" }); return; }
          var ok = true;
          try { ok = google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE_FILE); } catch (e) { ok = true; }
          if (!ok) { w.fail({ code: "not_allowed" }); return; }
          G.token = r.access_token;
          G.exp = Date.now() + (Math.max(300, +r.expires_in || 3600) - 120) * 1000;
          keep("token", { t: G.token, exp: G.exp });
          w.done();
        },
        error_callback: function (e) {
          var w = signing; signing = null;
          if (w) w.fail({ code: e && e.type === "popup_failed_to_open" ? "popup" : "closed" });
        }
      });
    });
  }
  function signIn() {
    return new Promise(function (done, fail) {
      function ask() {
        signing = { done: done, fail: fail };
        try { signer.requestAccessToken(); } catch (e) { signing = null; fail({ code: "sign_in" }); }
      }
      if (signer) ask();                         // the usual way: no waiting between the click and the window
      else readySignIn().then(ask, fail);
    });
  }
  function signOut() {
    dropToken();
    drop("email");
    location.replace(location.pathname);
  }

  /* ---------- Talking to Google ---------- */

  // body: sent as JSON, or exactly as it is when its kind (type) is given.
  async function call(method, url, body, type) {
    if (!haveToken()) { needSignIn(); throw { code: "needs_reauth" }; }
    var res, headers = { Authorization: "Bearer " + G.token };
    if (body != null) headers["Content-Type"] = type || "application/json";
    try {
      res = await fetch(url, { method: method, headers: headers, body: body == null ? undefined : type ? body : JSON.stringify(body) });
    } catch (e) { throw { code: "server_unavailable", retryable: true }; }
    if (res.status === 401) { dropToken(); needSignIn(); throw { code: "needs_reauth" }; }
    if (res.status === 429 || res.status >= 500) throw { code: "rate_limited", retryable: true, retryAfterMs: 3000, status: res.status };
    if (!res.ok) {
      var j = null;
      try { j = await res.json(); } catch (e) { j = null; }
      var why = j && j.error && j.error.errors && j.error.errors[0] ? String(j.error.errors[0].reason || "") : "";
      if (res.status === 403 && /ratelimit/i.test(why)) throw { code: "rate_limited", retryable: true, retryAfterMs: 3000, status: 403 };   // Drive says "slow down" this way too
      throw { code: "tool_error", status: res.status, message: (j && j.error && j.error.message) || "" };
    }
    if (res.status === 204) return null;
    try { return await res.json(); } catch (e) { return null; }
  }

  /* ---------- The files ---------- */

  function fileOf(meta) {
    var f = G.files[meta.id] || { id: meta.id, rows: [], addRows: [], rms: [], readVersion: null, skip: false };
    f.name = meta.name || "";
    f.mime = meta.mimeType || f.mime || "";
    f.version = String(meta.version || "");
    f.created = meta.createdTime || f.created || "";
    f.owned = meta.ownedByMe !== false;
    f.shared = !!meta.shared;
    f.canEdit = !!(meta.capabilities && meta.capabilities.canEdit);
    f.props = meta.appProperties || {};
    f.open = meta.properties || {};              // what anyone who can read the file may know: where its progress report is
    if (meta.permissions) f.anyone = (meta.permissions.filter(function (p) { return p.type === "anyone"; })[0] || {}).id || "";
    else if (f.anyone == null) f.anyone = "";
    if (meta.permissions) f.people = meta.permissions.filter(function (p) { return p.type !== "anyone" && p.role !== "owner"; }).length;
    f.made = f.props.made === "1";
    f.parents = meta.parents || f.parents || [];
    f.owner = meta.owners && meta.owners[0] ? (meta.owners[0].displayName || meta.owners[0].emailAddress || "") : "";
    G.files[f.id] = f;
    return f;
  }

  // Every roadmap file this app may open: the ones it made, and the ones the person opened with it.
  async function listFiles() {
    var seen = {}, page = "";
    do {
      var res = await call("GET", DRIVE + "/files?pageSize=200&q=" + enc("mimeType='" + MIME_APP + "' and trashed=false") +
        "&fields=" + enc("nextPageToken,files(" + FILE_FIELDS + ")") + (page ? "&pageToken=" + enc(page) : ""));
      ((res && res.files) || []).forEach(function (m) { seen[fileOf(m).id] = true; });
      page = (res && res.nextPageToken) || "";
    } while (page);
    Object.keys(G.files).forEach(function (id) { if (!seen[id]) delete G.files[id]; });
  }

  function blankRow(r) {
    for (var c = 0; c < r.length; c++) {
      var v = cell(r[c]);
      if (v && !(c === 0 && /^false$/i.test(v))) return false;
    }
    return true;
  }
  function trimRows(rows) {
    var n = rows.length;
    while (n > 0 && blankRow(rows[n - 1] || [])) n--;
    return rows.slice(0, n);
  }
  function roadmapIds(rows) {
    var out = [];
    rows.forEach(function (r) {
      if (cell(r[3]).toLowerCase() === "roadmap") { var id = cell(r[4]) || cell(r[5]); if (id && out.indexOf(id) < 0) out.push(id); }
    });
    return out;
  }
  // What people it is shared with have added, waiting for the owner:
  // id · kind · roadmap · the week or line it goes on · words · name · when · email
  function parseAdds(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (a) {
      if (!a || !cell(a.id) || (a.kind !== "item" && a.kind !== "note")) return;
      out.push({ id: cell(a.id), kind: a.kind, rm: cell(a.rm), to: cell(a.to), text: cell(a.text), name: cell(a.name), at: cell(a.at), email: cell(a.email) });
    });
    return out.slice(-MAX_ADDS);
  }
  // A row as the file keeps it: plain words, and TRUE or FALSE for a tick. The page marks every text
  // with a leading apostrophe (a Sheet needs that); as: "page" takes that one mark off again.
  function stored(r, as) {
    var out = [];
    for (var i = 0; i < COLS; i++) {
      var v = r[i];
      if (i === 0) out.push(v === true || /^true$/i.test(cell(v)) ? "TRUE" : v === false || /^false$/i.test(cell(v)) ? "FALSE" : "");
      else if (typeof v === "string") out.push(as === "page" ? v.replace(/^'/, "") : v);
      else out.push(v == null ? "" : String(v));
    }
    return out;
  }
  function pack(c) { return JSON.stringify({ app: APP, v: 1, rows: c.rows, adds: c.adds }); }
  function unpack(j) {
    if (!j || j.app !== APP || !Array.isArray(j.rows)) return null;
    return { rows: j.rows.filter(Array.isArray).map(function (r) { return stored(r, "file"); }), adds: parseAdds(j.adds) };
  }
  // What a file holds now, or what it held at one of its earlier saves. null: not a roadmap of this app.
  async function contentOf(f, rev) {
    var j = await call("GET", DRIVE + "/files/" + f.id + (rev ? "/revisions/" + rev : "") + "?alt=media");
    if (j == null) return f.made ? { rows: [], adds: [] } : null;      // made by the app, and nothing saved in it yet
    return unpack(j);
  }

  async function readFile(f) {
    var c = null, shut = false;
    try { c = await contentOf(f, ""); }
    catch (e) {
      if (!e || (e.status !== 404 && e.status !== 403)) throw e;
      shut = e.status === 403;                   // not allowed just now: worth another try next time
    }
    if (!c) {                                    // not a roadmap, or no longer there
      f.skip = true; f.rows = []; f.addRows = []; f.rms = [];
      f.readVersion = shut ? null : f.version;
      return;
    }
    f.rows = trimRows(c.rows);
    f.addRows = c.adds;
    f.rms = roadmapIds(f.rows);
    f.skip = false;
    f.readVersion = f.version;
  }

  // Brings what is known in step with Drive: one look at the list, then only the files that changed.
  async function refresh() {
    await listFiles();
    var ids = Object.keys(G.files);
    for (var i = 0; i < ids.length; i++) {
      var f = G.files[ids[i]];
      if (f.readVersion !== f.version) await readFile(f);
    }
    var mine = [], rmFile = {};
    ids.map(function (id) { return G.files[id]; })
      .filter(function (f) { return !f.skip && f.rms.length && (G.mode === "mine" ? f.owned : !f.owned); })
      .sort(function (a, b) { return a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : 1; })
      .forEach(function (f) {
        if (f.rms.some(function (rm) { return rmFile[rm]; })) return;      // a second copy of a roadmap already open: left alone
        f.rms.forEach(function (rm) { rmFile[rm] = f.id; });
        mine.push(f.id);
      });
    G.order = mine;
    G.rmFile = rmFile;
    G.read = true;
    if (G.mode === "mine") mine.forEach(function (id) { journal(G.files[id]); followSharing(G.files[id]); });
    emit("shared");
    emit("adds");
    tellReport();
  }

  /* ---------- A view-only link: one roadmap, read with nobody signed in ---------- */

  // Google answers the app's own key for a file that anyone with the link may read, and for nothing else.
  async function openCall(path) {
    var res;
    try { res = await fetch(DRIVE + path + (path.indexOf("?") < 0 ? "?" : "&") + "key=" + enc(CFG.apiKey || ""), { cache: "no-store" }); }
    catch (e) { throw { code: "server_unavailable", retryable: true }; }
    if (res.status === 429 || res.status >= 500) throw { code: "rate_limited", retryable: true, status: res.status };
    if (!res.ok) throw { code: "tool_error", status: res.status };
    try { return await res.json(); } catch (e) { return null; }
  }
  async function viewRefresh() {
    var id = G.view, c = unpack(await openCall("/files/" + id + "?alt=media")), meta = null;
    if (!c) throw { code: "tool_error", status: 404 };
    try { meta = await openCall("/files/" + id + "?fields=" + enc("id,name,version,properties,owners(displayName)")); } catch (e) { meta = null; }
    if (!meta) {                                 // without the owner's name, if Google will not say it to someone not signed in
      try { meta = await openCall("/files/" + id + "?fields=" + enc("id,name,properties")); } catch (e) { meta = null; }
    }
    var f = fileOf({ id: id, name: (meta && meta.name) || "", mimeType: MIME_APP, version: (meta && meta.version) || "", ownedByMe: false, shared: true,
      properties: (meta && meta.properties) || (G.files[id] && G.files[id].open) || {},
      owners: (meta && meta.properties && meta.properties.by) ? [{ displayName: meta.properties.by }] : ((meta && meta.owners) || []) });
    f.rows = trimRows(c.rows);
    f.addRows = [];                              // what other people have added is between them and the owner
    f.rms = roadmapIds(f.rows);
    f.skip = false;
    G.order = f.rms.length ? [id] : [];
    G.rmFile = {};
    f.rms.forEach(function (rm) { G.rmFile[rm] = id; });
    G.read = true;
    emit("shared");
    emit("adds");
    tellReport();
  }

  function combined() {
    var out = [];
    G.order.forEach(function (id) {
      var f = G.files[id];
      if (out.length) { out.push([]); out.push([]); }
      out = out.concat(f.rows);
    });
    return out;
  }

  /* ---------- Saving ---------- */

  // The rows of each roadmap, in the page's order. Empty rows between a roadmap's weeks stay with it.
  function splitRows(values) {
    var by = {}, order = [], cur = null, gap = [];
    values.forEach(function (r) {
      var kind = cell(r[3]).toLowerCase(), rid = cell(r[5]);
      if (!kind) { gap.push(r); return; }
      var rm = kind === "roadmap" ? (cell(r[4]) || rid) : (rid || cur);
      if (!rm) { gap = []; return; }
      if (!by[rm]) { by[rm] = []; order.push(rm); }
      if (rm === cur && kind !== "roadmap") by[rm] = by[rm].concat(gap);
      gap = [];
      by[rm].push(r);
      cur = rm;
    });
    return { by: by, order: order };
  }
  // A row boiled down, so what is about to be saved can be compared with what is there.
  function asRead(r) {
    var out = r.map(function (v, i) {
      if (i === 0) return v === true || /^true$/i.test(cell(v)) ? "TRUE" : "";
      if (typeof v === "string") return v.replace(/^'/, "").trim();
      return v == null ? "" : String(v);
    });
    while (out.length && out[out.length - 1] === "") out.pop();
    return out.join("\u0001");
  }
  function sameRows(a, b) {
    a = trimRows(a); b = trimRows(b);
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (asRead(a[i]) !== asRead(b[i])) return false;
    return true;
  }
  function emptyRow() { var r = []; while (r.length < COLS) r.push(""); return r; }
  function nameIn(rows) {
    for (var i = 0; i < rows.length; i++) {
      if (cell(rows[i][3]).toLowerCase() === "roadmap") return cell(rows[i][1]).replace(/^'/, "").slice(0, 200) || "Untitled roadmap";
    }
    return "Untitled roadmap";
  }

  async function upload(f, c) {
    var m = await call("PATCH", UPLOAD + "/" + f.id + "?uploadType=media&fields=" + enc("version,headRevisionId"), pack(c), MIME_APP);
    return m || {};
  }
  // Drive cannot be told "save only if nobody else has". So a save into a shared file is checked against
  // the file's own history straight afterwards: this answers with the save that slipped in between the
  // read (before) and the write (after), if there was one.
  async function crossedBy(id, before, after) {
    if (!before || !after) return "";
    var res = await call("GET", DRIVE + "/files/" + id + "/revisions?pageSize=1000&fields=" + enc("revisions(id)"));
    var ids = ((res && res.revisions) || []).map(function (r) { return r.id; }), a = ids.indexOf(before), b = ids.indexOf(after);
    if (a < 0 || b < 0 || Math.abs(b - a) <= 1) return "";
    return b > a ? ids[b - 1] : ids[b + 1];
  }
  // change: what the file holds -> what it should hold. Where other people can write the file too, the
  // change is made on what is there this moment, and made again on top of a save that crossed it.
  async function writeFile(f, change) {
    var careful = f.shared || !f.owned, head = "", base = { rows: f.rows, adds: f.addRows };
    if (careful) {
      var m0 = await call("GET", DRIVE + "/files/" + f.id + "?fields=headRevisionId");
      head = (m0 && m0.headRevisionId) || "";
      base = await contentOf(f, "");
      if (!base) throw { code: "tool_error", status: 404, message: "not a roadmap" };
    }
    var next = null, m1 = null;
    for (var tries = 0; tries < 3; tries++) {
      next = change(base);
      m1 = await upload(f, next);
      if (!careful) break;
      var theirs = "", back = null;
      try { theirs = await crossedBy(f.id, head, m1.headRevisionId || ""); } catch (e) { theirs = ""; }
      if (!theirs) break;
      try { back = await contentOf(f, theirs); } catch (e) { back = null; }
      if (!back) break;
      base = back;                              // their save is still in the history: the change goes on top of it
      head = m1.headRevisionId || "";
    }
    f.rows = trimRows(next.rows);
    f.addRows = next.adds;
    f.rms = roadmapIds(f.rows);
    f.skip = false;
    if (m1.version) { f.version = String(m1.version); f.readVersion = f.version; }
    else f.readVersion = null;
  }

  // as: "page" for rows the page hands over, "file" for rows read from a Sheet kept the old way.
  async function putRows(f, rows, as) {
    var mine = rows.map(function (r) { return stored(r, as || "page"); });
    await writeFile(f, function (c) { return { rows: mine, adds: c.adds }; });
  }

  // A progress report carries its roadmap's name, and follows a new name unless the person has
  // given the Doc a name of their own.
  async function renameDoc(id, from, to) {
    try {
      var m = await call("GET", DRIVE + "/files/" + id + "?fields=name");
      if (m && m.name === from) await call("PATCH", DRIVE + "/files/" + id + "?fields=id", { name: to });
    } catch (e) {}
  }

  async function saveAll(values) {
    if (G.mode !== "mine" || !G.read) throw { code: "tool_error", message: "not ready" };
    var parts = splitRows(values), target = {}, fresh = [], waitingFile = kept("pending", {});
    parts.order.forEach(function (rm) {
      var fid = G.rmFile[rm] || waitingFile[rm];
      if (fid && G.files[fid] && G.files[fid].owned) (target[fid] = target[fid] || []).push(rm);
      else fresh.push(rm);
    });
    var binned = kept("binned", {});
    for (var i = 0; i < fresh.length; i++) {
      var made = binned[fresh[i]] ? await unbin(binned[fresh[i]]) : null;      // Undo after a delete: the same file, with its sharing
      if (made) delete binned[fresh[i]];
      else made = await makeFile(nameIn(parts.by[fresh[i]]), fresh[i]);
      target[made.id] = [fresh[i]];
    }
    keep("binned", binned);
    var ids = G.order.slice(), gone = kept("deleted", {});
    Object.keys(target).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    parts.order.forEach(function (rm) { if (gone[rm]) delete gone[rm]; });   // it is back: the delete was undone
    for (var k = 0; k < ids.length; k++) {
      var f = G.files[ids[k]];
      if (!f) continue;
      var rms = target[f.id] || [], rows = [];
      // A roadmap that is missing from what the page hands over is only taken out of its file when the
      // person deleted it themselves. Anything else is left exactly as it is in Drive.
      var lost = f.rms.filter(function (rm) { return rms.indexOf(rm) < 0; });
      if (lost.some(function (rm) { return !gone[rm]; })) continue;
      rms.forEach(function (rm, n) {
        if (n) { rows.push(emptyRow()); rows.push(emptyRow()); }
        rows = rows.concat(parts.by[rm]);
      });
      if (!rms.length) {
        if (!f.rms.length) continue;
        lost.forEach(function (rm) { delete gone[rm]; });
        if (f.made) await trashFile(f);         // a roadmap deleted in the app: its own file goes to Drive's trash
        else await putRows(f, []);              // a file the app did not make itself is only emptied
        continue;
      }
      lost.forEach(function (rm) { delete gone[rm]; });
      var was = splitRows(f.rows), renamed = [];
      rms.forEach(function (rm) {
        var a = was.by[rm] ? nameIn(was.by[rm]) : "", b = nameIn(parts.by[rm]), doc = f.props ? f.props[reportKey(rm)] : "";
        if (doc && a && b && a !== b) renamed.push([doc, a, b]);
      });
      if (!sameRows(rows, f.rows)) await putRows(f, rows);
      for (var q = 0; q < renamed.length; q++) await renameDoc(renamed[q][0], renamed[q][1], renamed[q][2]);
      var title = nameIn(rows);
      if (f.made && rms.length === 1 && title !== f.name) {
        try { await call("PATCH", DRIVE + "/files/" + f.id + "?fields=id,name", { name: title }); f.name = title; } catch (e) {}
      }
      rms.forEach(function (rm) { G.rmFile[rm] = f.id; if (waitingFile[rm]) delete waitingFile[rm]; });
      if (G.order.indexOf(f.id) < 0) G.order.push(f.id);
      journal(f);
    }
    keep("pending", waitingFile);
    keep("deleted", gone);
    emit("shared");
    tellReport();
  }

  async function unbin(id) {
    try {
      var f = fileOf(await call("PATCH", DRIVE + "/files/" + id + "?fields=" + enc(FILE_FIELDS), { trashed: false }));
      f.readVersion = null;
      await readFile(f);
      return f.skip || !f.owned ? null : f;
    } catch (e) { return null; }
  }
  async function trashFile(f) {
    await call("PATCH", DRIVE + "/files/" + f.id + "?fields=id", { trashed: true });
    var binned = kept("binned", {}), names = Object.keys(binned);
    while (names.length > 40) delete binned[names.shift()];
    f.rms.forEach(function (rm) { binned[rm] = f.id; });
    keep("binned", binned);
    f.rms.forEach(function (rm) { if (G.rmFile[rm] === f.id) delete G.rmFile[rm]; });
    G.order = G.order.filter(function (id) { return id !== f.id; });
    delete G.files[f.id];
  }

  // The folder new roadmaps go in. Made once, in the person's own Drive.
  async function appFolder() {
    var id = kept("folder", "");
    if (id) {
      try { var m = await call("GET", DRIVE + "/files/" + id + "?fields=id,trashed"); if (m && !m.trashed) return id; } catch (e) {}
    }
    var res = await call("GET", DRIVE + "/files?q=" + enc("mimeType='" + MIME_FOLDER + "' and name='" + FOLDER + "' and trashed=false") + "&fields=files(id)");
    if (res && res.files && res.files[0]) id = res.files[0].id;
    else id = (await call("POST", DRIVE + "/files?fields=id", { name: FOLDER, mimeType: MIME_FOLDER })).id;
    keep("folder", id);
    return id;
  }

  function driveLink(fileId) { return "https://drive.google.com/file/d/" + fileId + "/view"; }
  function appLink(fileId) { return (CFG.appUrl || (location.origin + location.pathname)) + "?id=" + fileId; }
  // A new roadmap's file. Its rows are saved into it straight after.
  async function makeFile(title, rm) {
    var parent = G.newParent || await appFolder();
    var meta = await call("POST", DRIVE + "/files?fields=" + enc(FILE_FIELDS),
      { name: title, mimeType: MIME_APP, parents: [parent], appProperties: { roadmapSchedule: "1", made: "1" } });
    var waitingFile = kept("pending", {});
    waitingFile[rm] = meta.id;                  // if the next step fails, the same file is used on the next try
    keep("pending", waitingFile);
    G.newParent = "";
    return fileOf(meta);
  }

  /* ---------- Bringing in a roadmap that is already in Drive ---------- */

  // Google's own file picker. Picking a file there is what lets this app open it.
  function pick(fileId) {
    return loadScript("https://apis.google.com/js/api.js").then(function () {
      return new Promise(function (done) { gapi.load("picker", done); });
    }).then(function () {
      return new Promise(function (done) {
        var view = new google.picker.DocsView();
        if (fileId && typeof view.setFileIds === "function") view.setFileIds(fileId);
        else if (typeof view.setMimeTypes === "function") view.setMimeTypes(MIME_APP);   // Sheets are no longer offered: bringing one in was a one-time move for the owner
        var b = new google.picker.PickerBuilder().addView(view).setOAuthToken(G.token)
          .setCallback(function (data) {
            if (data.action === google.picker.Action.PICKED) done(data.docs && data.docs[0] ? data.docs[0].id : "");
            else if (data.action === google.picker.Action.CANCEL) done("");
          });
        if (CFG.apiKey) b.setDeveloperKey(CFG.apiKey);
        if (CFG.appId) b.setAppId(CFG.appId);
        b.setTitle(fileId ? "Pick the roadmap that was shared with you" : "Pick a roadmap");
        b.build().setVisible(true);
      });
    });
  }

  // A copy made in Drive carries the same hidden ids as the roadmap it was copied from. It gets its own.
  function reId(rows) {
    var map = {};
    function fresh(old, prefix) { if (!map[old]) map[old] = newId(prefix); return map[old]; }
    return rows.map(function (r) {
      r = r.slice();
      var kind = cell(r[3]).toLowerCase();
      if (!kind) return r;
      if (cell(r[4])) r[4] = fresh(cell(r[4]), kind === "roadmap" ? "r" : kind === "week" ? "w" : kind === "item" ? "i" : kind === "sub" ? "u" : "n");
      if (cell(r[5])) r[5] = fresh(cell(r[5]), "r");
      if (kind === "roadmap") r[5] = r[4];
      return r;
    });
  }

  async function bringIn(fileId) {
    var id = await pick(fileId || "");
    if (!id) return "";
    return inTurn(function () { return takeIn(id); });
  }
  async function takeIn(id) {
    var meta = await call("GET", DRIVE + "/files/" + id + "?fields=" + enc(FILE_FIELDS));
    if (meta.mimeType === MIME_SHEET) return G.mode === "mine" ? fromSheet(meta) : (say("That is not a roadmap from this app."), "");
    var f = fileOf(meta);
    f.readVersion = null;
    await readFile(f);
    if (f.skip || !f.rms.length) { say("That is not a roadmap from this app."); return ""; }
    if (f.owned && f.canEdit && f.rms.some(function (rm) { return G.rmFile[rm] && G.rmFile[rm] !== f.id; })) await putRows(f, reId(f.rows), "file");
    return id;
  }
  // A roadmap kept the old way, as a Google Sheet: each roadmap in it is copied into a file of its own.
  // The Sheet itself is left exactly as it is.
  async function fromSheet(meta) {
    var res = null;
    try { res = await call("GET", SHEETS + "/" + meta.id + "/values/" + enc(TAB + "!A:M")); } catch (e) { res = null; }
    var parts = splitRows(trimRows((res && res.values) || [])), made = 0, had = 0, first = "";
    for (var i = 0; i < parts.order.length; i++) {
      var rm = parts.order[i];
      if (G.rmFile[rm]) { had++; continue; }    // brought in before
      var f = await makeFile(nameIn(parts.by[rm]), rm);
      await putRows(f, parts.by[rm], "file");
      G.rmFile[rm] = f.id;
      if (G.order.indexOf(f.id) < 0) G.order.push(f.id);
      var waitingFile = kept("pending", {});
      delete waitingFile[rm];
      keep("pending", waitingFile);
      first = first || f.id;
      made++;
    }
    if (made) say("Brought in " + made + (made === 1 ? " roadmap" : " roadmaps") + " from that Sheet. The Sheet itself is left as it was.");
    else say(had ? "The roadmaps in that Sheet are already here." : "That Sheet is not a roadmap from this app.");
    return first;
  }

  /* ---------- The page's helpers, Google's way ---------- */

  function result(values) {
    var body = { range: TAB + "!A1:M" + MAX_ROWS, values: values };
    return { content: [{ type: "text", text: JSON.stringify(body) }], payload: body };
  }
  var watchers = [];
  var mcp = {
    callTool: function (server, tool, input) {
      return inTurn(async function () {
        if (tool === "get_values") { await refresh(); return result(combined()); }
        if (tool === "update_values") { await saveAll(input.values || []); return { payload: { content: { status: "success" } } }; }
        throw { code: "not_in_manifest" };
      });
    },
    watchTool: function (server, tool, input, handler) {
      watchers.push(handler);
      return function () { watchers = watchers.filter(function (h) { return h !== handler; }); };
    },
    invalidate: function () { return Promise.resolve(); }
  };
  // The look the page takes every minute for changes made somewhere else.
  // A roadmap with a view-only link carries its owner's full name, for the people who look without signing in.
  var named = {};
  async function nameLinks() {
    var name = G.user.name ? String(G.user.name).slice(0, 80) : "";
    if (!name) return;
    for (var i = 0; i < G.order.length; i++) {
      var f = G.files[G.order[i]];
      if (!f || !f.owned || !f.anyone || named[f.id] || (f.open && f.open.by === name)) continue;
      named[f.id] = 1;
      try { await call("PATCH", DRIVE + "/files/" + f.id + "?fields=id", { properties: { by: name } }); f.open.by = name; } catch (e) {}
    }
  }

  function look() {
    if (G.view) { if (!document.hidden && G.read) inTurn(function () { return viewRefresh().then(null, function () {}); }); return; }
    if (document.hidden || !haveToken() || !G.read) return;
    inTurn(async function () {
      try {
        await refresh();
        await nameLinks();
        if (G.mode === "mine") watchers.forEach(function (h) { try { h({ type: "data", result: result(combined()) }); } catch (e) {} });
      } catch (e) {}
    });
  }

  function snapDoc(id, v) {
    return { id: id, exists: v != null, data: function () { return v == null ? undefined : clone(v); }, metadata: { fromCache: false } };
  }
  function snapOf(col) {
    var docs = [];
    if (col === "shared") {
      G.order.forEach(function (fid) {
        var f = G.files[fid];
        if (G.mode === "mine") {
          if (!f.shared && !G.wantShare[f.id]) return;
          f.rms.forEach(function (rm) { docs.push(snapDoc(rm, { data: G.sharedText[rm] || "[]", at: "" })); });
        } else {
          var parts = splitRows(f.rows);
          f.rms.forEach(function (rm) {
            var rows = (parts.by[rm] || []).filter(function (r) { return cell(r[3]); }).map(function (r) { return r.slice(0, 12); });
            docs.push(snapDoc(rm, { data: JSON.stringify(rows), at: "", role: f.canEdit ? "add" : "look", owner: f.owner }));
          });
        }
      });
    } else if (col === "adds") {
      G.order.forEach(function (fid) {
        G.files[fid].addRows.forEach(function (a) {
          var v = { kind: a.kind, rm: a.rm, text: a.text, name: a.name, at: a.at };
          v[a.kind === "item" ? "week" : "item"] = a.to;
          docs.push(snapDoc(a.id, v));
        });
      });
    }
    return { docs: docs, size: docs.length, empty: !docs.length, metadata: { fromCache: !G.read } };
  }
  function emit(col) { listeners[col].slice().forEach(function (fn) { try { fn(snapOf(col)); } catch (e) {} }); }

  function findAdd(id) {
    var ids = Object.keys(G.files);
    for (var i = 0; i < ids.length; i++) {
      var f = G.files[ids[i]];
      for (var k = 0; k < f.addRows.length; k++) if (f.addRows[k].id === id) return { f: f, k: k, a: f.addRows[k] };
    }
    return null;
  }
  // Someone the roadmap is shared with adds a line or a note. It waits in the roadmap's file for the owner.
  function withAdd(a) {
    return function (c) {
      return { rows: c.rows, adds: c.adds.filter(function (x) { return x.id !== a.id; }).concat([a]).slice(-MAX_ADDS) };
    };
  }
  function addRow(id, v) {
    return inTurn(async function () {
      var f = G.files[G.rmFile[cell(v.rm)]];
      if (!f) throw { code: "not_found" };
      if (!f.canEdit) throw { code: "invalid_argument" };
      var a = { id: id, kind: v.kind === "note" ? "note" : "item", rm: cell(v.rm), to: cell(v.kind === "note" ? v.item : v.week),
        text: cell(v.text), name: cell(v.name) || G.user.name, at: cell(v.at), email: G.user.email };
      try { await writeFile(f, withAdd(a)); }
      catch (e) {
        if (e && e.status === 403) throw { code: "invalid_argument" };
        throw e;
      }
      emit("shared");
      emit("adds");
      setTimeout(function () { lookAgain(f.id, a); }, 6000);
    });
  }
  // The owner may have saved at the very moment this was added. One more look, and it is put back if it
  // is neither waiting nor kept.
  function lookAgain(fid, a) {
    inTurn(async function () {
      var f = G.files[fid];
      if (!f || !f.canEdit || !haveToken()) return;
      try {
        var c = await contentOf(f, "");
        if (!c || c.adds.some(function (x) { return x.id === a.id; }) || c.rows.some(function (r) { return cell(r[4]) === a.id; })) return;
        await writeFile(f, withAdd(a));
        emit("adds");
      } catch (e) {}
    });
  }
  // The owner kept or deleted it: it is taken off the waiting list.
  function clearAdd(id) {
    return inTurn(async function () {
      var hit = findAdd(id);
      if (!hit) return;
      await writeFile(hit.f, function (c) { return { rows: c.rows, adds: c.adds.filter(function (a) { return a.id !== id; }) }; });
      emit("adds");
    });
  }

  var db = {
    doc: function (path) {
      var col = path.split("/")[0], id = path.split("/").slice(1).join("/");
      return {
        get: function () { return Promise.resolve(snapDoc(id, null)); },
        set: function (v) {
          if (col === "adds") return addRow(id, v || {});
          if (col === "shared" && G.mode === "mine") {
            G.sharedText[id] = v && typeof v.data === "string" ? v.data : "[]";
            if (G.rmFile[id]) G.wantShare[G.rmFile[id]] = true;
            setTimeout(function () { emit("shared"); }, 0);
          }
          return Promise.resolve();
        },
        update: function () { return Promise.resolve(); },
        delete: function () {
          if (col === "adds") return clearAdd(id);
          return Promise.resolve();            // stopping a share is asked for outright, never as a side effect
        },
        onSnapshot: function (next) { setTimeout(function () { try { next(snapDoc(id, null)); } catch (e) {} }, 0); return function () {}; }
      };
    },
    collection: function (col) {
      return {
        get: function () { return Promise.resolve(snapOf(col)); },
        onSnapshot: function (next) {
          if (!listeners[col]) { setTimeout(function () { next({ docs: [], size: 0, empty: true, metadata: { fromCache: false } }); }, 0); return function () {}; }
          listeners[col].push(next);
          setTimeout(function () { try { next(snapOf(col)); } catch (e) {} }, 0);
          return function () { listeners[col] = listeners[col].filter(function (f) { return f !== next; }); };
        }
      };
    }
  };

  var user = {
    isOwner: function () { return Promise.resolve(G.mode === "mine"); },
    canEdit: function () { return Promise.resolve(true); },
    can: function () { return Promise.resolve(G.mode === "mine" ? true : null); }
  };

  /* ---------- Sharing: Google's own window ---------- */

  function openRoadmap() { try { return localStorage.getItem("roadmap-schedule.open") || ""; } catch (e) { return ""; } }
  function shareWindow(fileId) {
    return loadScript("https://apis.google.com/js/api.js").then(function () {
      return new Promise(function (done) { gapi.load("drive-share", done); });
    }).then(function () {
      var s = new gapi.drive.share.ShareClient();
      s.setOAuthToken(G.token);
      s.setItemIds([fileId]);
      s.showSettingsDialog();
    });
  }
  var invited = {};          // file id -> Google's Share window was opened for it here
  var uiNs = {
    share: function (o) {
      setTimeout(function () { try { o.change({ action: "share", label: "Invite people", disabled: false, open: false }); } catch (e) {} }, 0);
      return Promise.resolve({
        set: function (patch) {
          var fid = G.rmFile[openRoadmap()];
          if (patch && patch.open && fid) {
            if (!haveToken()) { needSignIn(); return Promise.resolve(); }
            invited[fid] = true;
            shareWindow(fid).then(null, function () { window.open(driveLink(fid), "_blank", "noopener"); });
            G.access[fid] = { at: 0, shared: null, until: Date.now() + 10 * 60000 };   // people are about to be added: the report follows
            [8000, 20000, 45000, 90000].forEach(function (ms) { setTimeout(look, ms); });
          }
          return Promise.resolve();
        },
        release: function () {}
      });
    }
  };
  // Stop sharing: everyone but the owner is taken off the file.
  function stopSharing(rm) {
    return inTurn(async function () {
      var f = G.files[G.rmFile[rm]];
      if (!f || !f.owned) return;
      var res = await call("GET", DRIVE + "/files/" + f.id + "/permissions?fields=" + enc("permissions(id,role)"));
      var list = ((res && res.permissions) || []).filter(function (p) { return p.role !== "owner"; });
      for (var i = 0; i < list.length; i++) await call("DELETE", DRIVE + "/files/" + f.id + "/permissions/" + list[i].id);
      f.shared = false;
      f.anyone = "";
      f.people = 0;
      invited[f.id] = false;
      G.wantShare[f.id] = false;
      emit("shared");
      for (var k = 0; k < f.rms.length; k++) {     // and off the progress report, for the people the app let in
        var doc = reportDoc(f.rms[k]);
        if (doc) { try { await matchAccess(f, doc); } catch (e) {} }
      }
      G.access[f.id] = { at: Date.now(), shared: false };
    });
  }

  /* ---------- The view-only link: anyone who has it can look, with no sign-in ---------- */

  function viewUrl(fileId) { return (CFG.appUrl || (location.origin + location.pathname)) + "?view=" + fileId; }
  function setViewLink(rm, on) {
    return inTurn(async function () {
      var f = G.files[G.rmFile[rm]];
      if (!f || !f.owned) throw { code: "not_found" };
      if (on) {
        if (!f.anyone) {
          var p = await call("POST", DRIVE + "/files/" + f.id + "/permissions?fields=id", { type: "anyone", role: "reader", allowFileDiscovery: false });
          f.anyone = (p && p.id) || "anyoneWithLink";
          f.shared = true;
        }
        var marks = {};
        for (var i = 0; i < f.rms.length; i++) {     // the people looking open the progress report too
          var doc = reportDoc(f.rms[i]);
          try {
            if (!doc) doc = await makeReport(G.files[f.id] || f, f.rms[i], "");
            marks[reportKey(f.rms[i])] = doc;
            await matchAccess(G.files[f.id] || f, doc);
          } catch (e) {}
        }
        f = G.files[f.id] || f;
        // The owner's own name, as they see it: Google gives people who are not signed in only a short account name.
        if (G.user.name) marks.by = String(G.user.name).slice(0, 80);
        if (Object.keys(marks).length) {
          try { await call("PATCH", DRIVE + "/files/" + f.id + "?fields=id", { properties: marks }); Object.assign(f.open, marks); } catch (e) {}
        }
      } else {
        if (f.anyone) {
          try { await call("DELETE", DRIVE + "/files/" + f.id + "/permissions/" + f.anyone); }
          catch (e) { if (!e || e.status !== 404) throw e; }
        }
        f.anyone = "";
        try { fileOf(await call("GET", DRIVE + "/files/" + f.id + "?fields=" + enc(FILE_FIELDS))); } catch (e) {}
        f = G.files[f.id] || f;
        for (var k = 0; k < f.rms.length; k++) {
          var d = reportDoc(f.rms[k]);
          if (d) { try { await matchAccess(f, d); } catch (e) {} }
        }
      }
      G.access[f.id] = { at: Date.now(), shared: f.shared };
      emit("shared");
      return { on: !!f.anyone, url: viewUrl(f.id) };
    });
  }

  /* ---------- The progress report: a Google Doc beside the roadmap ---------- */

  function reportKey(rm) { return ("rep_" + rm).slice(0, 60); }
  function reportDoc(rm) {
    var f = G.files[G.rmFile[rm]];
    return f ? (f.props && f.props[reportKey(rm)]) || (f.open && f.open[reportKey(rm)]) || "" : "";
  }
  function docUrl(id) { return "https://docs.google.com/document/d/" + id + "/edit"; }
  function tellReport() { reportListeners.slice().forEach(function (fn) { try { fn(); } catch (e) {} }); }

  // A time the page wrote down ("2026-12-28" or "2026-12-28T23:15"), said the way the report says times.
  function sayAt(at) {
    var m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(at || "");
    if (!m) return "";
    var d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    try {
      return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" }) +
        (m[4] ? " \u00b7 " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
    } catch (e) { return m[0]; }
  }
  // What the report holds for a roadmap, week by week in the roadmap's own order. Under each week, the
  // lines that have something to say: a line's words (with the day it was completed underneath, the only
  // date the report writes), then its notes and what happened on the way (a circle ticked, a
  // sub-objective completed, a week missed). A note every week of a repeat shows is written once.
  function entriesOf(f, rm) {
    var weeks = [], wk = null, task = null, tasks = {}, by = {}, order = [], parts = splitRows(f.rows);
    function put(id, text) {
      if (!task || by[id]) return;
      by[id] = { text: text || " ", tid: task.id };
      order.push(id);
      task.n++;
    }
    (parts.by[rm] || []).forEach(function (r, i) {
      var kind = cell(r[3]).toLowerCase(), words = cell(r[1]), id = cell(r[4]), done = /^true$/i.test(cell(r[0]));
      if (kind === "week") {
        wk = { key: "w" + (cell(r[2]) || i), title: words || "Week", tasks: [] };
        weeks.push(wk);
        task = null;
      } else if (kind === "item") {
        task = null;
        if (!id || !wk) return;
        var at = cell(r[9]), circles = /^(\d+)\/(\d+)$/.exec(cell(r[11])), goal = cell(r[8]).toLowerCase() === "objective";
        task = { id: id, week: wk.key, title: words || " ", n: 0, done: done,
          text: (words || " ") + (done ? "\n" + (goal ? "Objective completed" : "Completed") + (sayAt(at) ? " " + sayAt(at) : "") : "") };
        tasks[id] = task;
        wk.tasks.push(task);
        if (circles) {                           // circles ticked on the way to the whole line
          var got = Math.min(+circles[1], +circles[2] - 1);
          for (var n = 1; n <= got; n++) put("c." + id + "." + n, n + " of " + circles[2]);
        }
        if (!done && cell(r[10]).toLowerCase() === "missed") put("m." + id, "Missed");
      } else if (kind === "sub") {
        if (id && done) put("s." + id, "Sub-objective completed: " + words);
      } else if (kind === "note" && id) {
        put(cell(r[8]) || id, words);
      }
    });
    weeks.forEach(function (w) { w.tasks = w.tasks.filter(function (t) { return t.n || t.done; }); });
    Object.keys(tasks).forEach(function (id) { if (!tasks[id].n && !tasks[id].done) delete tasks[id]; });
    return { weeks: weeks.filter(function (w) { return w.tasks.length; }), tasks: tasks, by: by, order: order };
  }
  // Where the Doc ends, the marked places in it and, when asked, the words now at each of them.
  async function docRead(id, words) {
    var d = await call("GET", DOCS + "/" + id + "?fields=" + enc("revisionId,namedRanges,body(content(endIndex" +
      (words ? ",paragraph(elements(startIndex,endIndex,textRun(content)))" : "") + "))"));
    var content = (d && d.body && d.body.content) || [], end = content.length ? content[content.length - 1].endIndex : 2;
    var ranges = {}, runs = [];
    Object.keys((d && d.namedRanges) || {}).forEach(function (name) {
      ranges[name] = [];
      (d.namedRanges[name].namedRanges || []).forEach(function (nr) {
        (nr.ranges || []).forEach(function (r) {
          if (r.endIndex > (r.startIndex || 0)) ranges[name].push({ startIndex: r.startIndex || 0, endIndex: r.endIndex });
        });
      });
    });
    content.forEach(function (c) {
      ((c.paragraph && c.paragraph.elements) || []).forEach(function (e) {
        if (e.textRun && typeof e.textRun.content === "string") runs.push({ at: e.startIndex || 0, text: e.textRun.content });
      });
    });
    function textAt(r) {
      var out = "";
      runs.forEach(function (x) {
        var a = Math.max(r.startIndex, x.at), b = Math.min(r.endIndex, x.at + x.text.length);
        if (b > a) out += x.text.slice(a - x.at, b - x.at);
      });
      return out;
    }
    return { at: Math.max(1, end - 1), ranges: ranges, rev: (d && d.revisionId) || "", textAt: textAt };
  }
  // The Doc is only written to as it was read: if someone typed in it meanwhile, Google turns the write
  // down and it is worked out again from the Doc as it is now.
  function docWrite(id, d, reqs) {
    if (!reqs.length) return Promise.resolve();
    return call("POST", DOCS + "/" + id + ":batchUpdate",
      d.rev ? { requests: reqs, writeControl: { requiredRevisionId: d.rev } } : { requests: reqs });
  }
  // A report written the earlier way (one dated entry after another) has those entries taken out, so it
  // can be written again week by week. Anything the owner typed in the Doc stays.
  function oldJournal(d) {
    var names = Object.keys(d.ranges), spans = [], reqs = [];
    if (!names.some(function (n) { return n.indexOf("h.") === 0 && d.ranges[n].length; })) return null;
    names.forEach(function (name) {
      if (name.indexOf("h.") !== 0 || !d.ranges[name].length) return;
      var h = d.ranges[name][0], n = (d.ranges["n." + name.slice(2)] || [])[0], end = n && n.endIndex > h.endIndex ? n.endIndex : h.endIndex;
      var tail = d.textAt({ startIndex: end, endIndex: end + 2 }), k = 0;
      while (k < 2 && tail.charAt(k) === "\n") k++;
      end = Math.min(end + k, d.at);
      if (end > h.startIndex) spans.push({ startIndex: h.startIndex, endIndex: end });
    });
    names.forEach(function (name) { if (/^[hnx]\./.test(name) && d.ranges[name].length) reqs.push({ deleteNamedRange: { name: name } }); });
    spans.sort(function (a, b) { return b.startIndex - a.startIndex; });
    var last = Infinity;
    spans.forEach(function (s) {
      if (s.endIndex > last) s.endIndex = last;
      if (s.endIndex > s.startIndex) reqs.push({ deleteContentRange: { range: s } });
      last = s.startIndex;
    });
    return reqs;
  }
  function firstOf(d, name) { return (d.ranges[name] || [])[0] || null; }
  // What has to be done to the Doc so it holds the roadmap as it is now.
  function journalWork(d, known, now, standing) {
    var reqs = [], next = { v: 2, n: {}, t: {} }, edits = [], adds = {};
    function strike(id, on) {
      (d.ranges["n." + id] || []).forEach(function (r) {
        reqs.push({ updateTextStyle: { range: r, textStyle: { strikethrough: on }, fields: "strikethrough" } });
      });
    }
    // Where things stand in the Doc: the weeks by their headings, and what lies under each.
    var marks = [];
    Object.keys(d.ranges).forEach(function (name) {
      var r = d.ranges[name][0], k = name.charAt(0);
      if (r && name.charAt(1) === "." && (k === "w" || k === "t" || k === "n")) marks.push({ k: k, id: name.slice(2), s: r.startIndex, e: r.endIndex });
    });
    marks.sort(function (a, b) { return a.s - b.s; });
    var weekEnd = {}, taskEnd = {}, weekAt = {}, cw = "", ct = "";
    marks.forEach(function (m) {
      if (m.k === "w") { cw = m.id; ct = ""; weekAt[cw] = m.s; }
      else if (m.k === "t") ct = m.id;
      if (cw) weekEnd[cw] = Math.max(weekEnd[cw] || 0, m.e);
      if (ct && m.k !== "w") taskEnd[ct] = Math.max(taskEnd[ct] || 0, m.e);
    });
    function add(at, rank, piece) { (adds[at] = adds[at] || []).push({ rank: rank, piece: piece }); }
    var fresh = {};
    now.order.forEach(function (id) {             // what is not in the Doc yet
      next.n[id] = { t: now.by[id].text, x: false };
      if (!known.n[id]) (fresh[now.by[id].tid] = fresh[now.by[id].tid] || []).push(id);
    });
    now.weeks.forEach(function (w, wi) {
      var inDoc = weekAt[w.key] != null, heading = false, at = 0;
      if (inDoc) at = weekEnd[w.key] + 1;
      else {                                      // a week new to the Doc: before the first later week already there
        at = d.at;
        for (var j = wi + 1; j < now.weeks.length; j++) {
          if (weekAt[now.weeks[j].key] != null) { at = Math.max(1, weekAt[now.weeks[j].key] - 1); break; }
        }
      }
      w.tasks.forEach(function (t, ti) {
        var has = taskEnd[t.id] != null, list = fresh[t.id] || [];
        if (has) {                                // its new notes go at the end of what it already has
          next.t[t.id] = t.text;
          if (list.length) add(taskEnd[t.id] + 1, [wi, ti, 0], { lines: list.map(function (id) { return { id: id, text: now.by[id].text }; }) });
          return;
        }
        if (known.t[t.id] != null && !list.length) { next.t[t.id] = known.t[t.id]; return; }   // taken out of the Doc by hand: left out
        next.t[t.id] = t.text;
        add(at, [wi, ti, 1], { week: !inDoc && !heading ? w : null, task: t, lines: list.map(function (id) { return { id: id, text: now.by[id].text }; }) });
        heading = true;
      });
    });
    Object.keys(known.t).forEach(function (id) { if (next.t[id] == null) next.t[id] = known.t[id]; });
    Object.keys(known.n).forEach(function (id) {  // deleted notes: crossed out, and kept
      if (now.by[id]) return;
      next.n[id] = { t: known.n[id].t, x: true };
      if (known.n[id].x) return;
      strike(id, true);
      var mark = firstOf(d, "n." + id);
      if (mark) reqs.push({ createNamedRange: { name: "x." + id, range: mark } });
    });
    now.order.forEach(function (id) {             // a note that came back (Undo): no longer crossed out
      if (!known.n[id] || !known.n[id].x) return;
      strike(id, false);
      if ((d.ranges["x." + id] || []).length) reqs.push({ deleteNamedRange: { name: "x." + id } });
    });
    now.order.forEach(function (id) {             // reworded notes: corrected where they stand
      var r = firstOf(d, "n." + id);
      if (known.n[id] && r && known.n[id].t !== now.by[id].text) edits.push({ name: "n." + id, r: r, text: now.by[id].text || " " });
    });
    Object.keys(now.tasks).forEach(function (id) { // a line reworded, completed or un-ticked: its heading says so
      var r = firstOf(d, "t." + id), t = now.tasks[id];
      if (r && known.t[id] != null && known.t[id] !== t.text) edits.push({ name: "t." + id, r: r, text: t.text, bold: t.title.length });
    });
    var top = firstOf(d, "standing");            // where it stands just now: the one line that is written over
    if (standing && top) edits.push({ name: "standing", r: top, text: "Where it stands: " + standing });

    // Everything that moves words, from the end of the Doc back, so no place moves before its turn.
    var moves = edits.map(function (e) { return { at: e.r.startIndex, edit: e }; });
    Object.keys(adds).forEach(function (at) { moves.push({ at: +at, add: adds[at] }); });
    moves.sort(function (a, b) { return b.at - a.at || (a.edit ? -1 : 1); });
    moves.forEach(function (m) {
      if (m.edit) {
        var e = m.edit, to = e.r.startIndex + e.text.length;
        reqs.push({ deleteNamedRange: { name: e.name } });       // one mark for each place, however often it is written over
        reqs.push({ deleteContentRange: { range: e.r } });
        reqs.push({ insertText: { location: { index: e.r.startIndex }, text: e.text } });
        reqs.push({ updateTextStyle: { range: { startIndex: e.r.startIndex, endIndex: to }, textStyle: { bold: false, strikethrough: false }, fields: "bold,strikethrough" } });
        if (e.bold) reqs.push({ updateTextStyle: { range: { startIndex: e.r.startIndex, endIndex: e.r.startIndex + e.bold }, textStyle: { bold: true }, fields: "bold" } });
        reqs.push({ createNamedRange: { name: e.name, range: { startIndex: e.r.startIndex, endIndex: to } } });
        return;
      }
      m.add.sort(function (a, b) { return a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2]; });
      var text = "", after = [];
      function line(words, name, how) {
        var a = text.length;
        text += words + "\n";
        after.push({ a: a, b: a + words.length, name: name, how: how });
      }
      m.add.forEach(function (x) {
        var p = x.piece;
        if (p.task) text += "\n";                 // an empty line before a line's block
        if (p.week) line(p.week.title, "w." + p.week.key, "week");
        if (p.task) line(p.task.text, "t." + p.task.id, p.task.title.length);
        p.lines.forEach(function (l) { line(l.text, "n." + l.id, ""); });
      });
      var base = m.at;
      reqs.push({ insertText: { location: { index: base }, text: text } });
      reqs.push({ updateParagraphStyle: { range: { startIndex: base, endIndex: base + text.length }, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: "namedStyleType" } });
      reqs.push({ updateTextStyle: { range: { startIndex: base, endIndex: base + text.length }, textStyle: { bold: false, strikethrough: false }, fields: "bold,strikethrough" } });
      after.forEach(function (l) {
        var r = { startIndex: base + l.a, endIndex: base + l.b };
        if (l.how === "week") reqs.push({ updateParagraphStyle: { range: r, paragraphStyle: { namedStyleType: "HEADING_2" }, fields: "namedStyleType" } });
        else if (l.how) reqs.push({ updateTextStyle: { range: { startIndex: r.startIndex, endIndex: r.startIndex + l.how }, textStyle: { bold: true }, fields: "bold" } });
        if (r.endIndex > r.startIndex) reqs.push({ createNamedRange: { name: l.name, range: r } });
      });
    });
    return { reqs: reqs, next: next };
  }
  // When the report cannot be written, the roadmap's file says so (and stops saying so once it can).
  function noteTrouble(f, words) {
    if (!f || !f.owned || ((f.open.reportTrouble || "") === words && (words || f.open.reportLayout === "2"))) return;
    f.open.reportTrouble = words;
    if (!words) f.open.reportLayout = "2";
    call("PATCH", DRIVE + "/files/" + f.id + "?fields=id", { properties: words ? { reportTrouble: words } : { reportTrouble: null, reportLayout: "2" } }).then(null, function () {});
  }
  var journaling = {};
  // Keeps the Doc in step with the roadmap: what is new is written under its week and its line, what was
  // reworded is corrected in place, and a note that was deleted is crossed out and stays in the record.
  function journal(f) {
    if (!f || !f.owned) return;
    f.rms.forEach(function (rm) {
      var doc = reportDoc(rm);
      if (!doc) return;
      if (journaling[doc]) { journaling[doc] = 2; return; }      // one at a time: it runs again when this one is done
      var now = entriesOf(f, rm), key = "journal2." + doc, known = kept(key, null);
      if (known && known.v !== 2) known = null;
      var standing = G.standing[rm] || "", newStanding = !!standing && standing !== kept("standing2." + doc, "");
      var settled = known && !Object.keys(now.by).some(function (id) { return !known.n[id] || known.n[id].x || known.n[id].t !== now.by[id].text; }) &&
        !Object.keys(known.n).some(function (id) { return !known.n[id].x && !now.by[id]; }) &&
        !Object.keys(now.tasks).some(function (id) { return known.t[id] !== now.tasks[id].text; });
      if (settled && !newStanding) return;        // nothing new, reworded or deleted
      journaling[doc] = 1;
      (async function () {
        try {
          var d = await docRead(doc, true), old = oldJournal(d);
          if (old) {                              // written the earlier way: cleared once, then written by week
            await docWrite(doc, d, old);
            d = await docRead(doc, true);
            known = { v: 2, n: {}, t: {} };
            newStanding = !!standing;
          }
          if (!known) {                           // another device: the Doc itself says what it holds
            known = { v: 2, n: {}, t: {} };
            Object.keys(d.ranges).forEach(function (name) {
              if (!d.ranges[name].length) return;
              if (name.indexOf("n.") === 0) known.n[name.slice(2)] = { t: d.textAt(d.ranges[name][0]), x: !!(d.ranges["x." + name.slice(2)] || []).length };
              if (name.indexOf("t.") === 0) known.t[name.slice(2)] = d.textAt(d.ranges[name][0]);
            });
          }
          var work = journalWork(d, known, now, newStanding ? standing : "");
          await docWrite(doc, d, work.reqs);
          keep(key, work.next);
          if (newStanding) keep("standing2." + doc, standing);
          noteTrouble(f, "");
        } catch (e) {
          if (e && e.status === 400) drop(key);   // the Doc changed under it: read afresh next time
          noteTrouble(f, String((e && (e.status || e.code)) || "error") + " " + String((e && e.message) || "").slice(0, 80));
        }
        var again = journaling[doc] === 2;
        delete journaling[doc];
        if (again && G.files[f.id]) journal(G.files[f.id]);
      })();
    });
  }

  // Makes the Google Doc for a roadmap, once, and writes what is already there into it. Inside a turn.
  async function makeReport(f, rm, title) {
    var have = reportDoc(rm);
    if (have) return have;
    var name = title || f.name || "Roadmap", meta = null;        // the Doc carries the roadmap's own name
    var body = { name: name, mimeType: MIME_DOC, appProperties: { roadmapReport: f.id } };
    if (f.parents && f.parents.length) {        // beside the roadmap, where the app may put a file there
      try { meta = await call("POST", DRIVE + "/files?fields=id", Object.assign({ parents: [f.parents[0]] }, body)); } catch (e) { meta = null; }
    }
    if (!meta) meta = await call("POST", DRIVE + "/files?fields=id", Object.assign({ parents: [await appFolder()] }, body));
    var top = "Progress report\n" + name + "\n", now = G.standing[rm] ? "Where it stands: " + G.standing[rm] : "Your progress is written here as you go.";
    await call("POST", DOCS + "/" + meta.id + ":batchUpdate", { requests: [
      { insertText: { location: { index: 1 }, text: top + now + "\n\n" } },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 2 }, paragraphStyle: { namedStyleType: "TITLE" }, fields: "namedStyleType" } },
      { createNamedRange: { name: "standing", range: { startIndex: 1 + top.length, endIndex: 1 + top.length + now.length } } }] });
    if (G.standing[rm]) keep("standing2." + meta.id, G.standing[rm]);
    var props = {};
    props[reportKey(rm)] = meta.id;
    fileOf(await call("PATCH", DRIVE + "/files/" + f.id + "?fields=" + enc(FILE_FIELDS),
      f.anyone ? { appProperties: props, properties: props } : { appProperties: props }));
    journal(G.files[f.id]);
    tellReport();
    return meta.id;
  }

  /* ---------- The people a roadmap is shared with can open its progress report ---------- */

  var PEOPLE_FIELDS = "permissions(id,type,role,emailAddress,domain,allowFileDiscovery)";
  async function peopleOn(id) {
    var res = await call("GET", DRIVE + "/files/" + id + "/permissions?pageSize=100&fields=" + enc(PEOPLE_FIELDS));
    return (res && res.permissions) || [];
  }
  // Everyone the roadmap is shared with may look at its report. Someone taken off the roadmap is taken
  // off the report too, but only if it was the app that let them in: a person the owner added to the
  // Doc by hand is never touched.
  async function matchAccess(f, doc) {
    var want = (await peopleOn(f.id)).filter(function (p) { return p.role !== "owner"; });
    var have = {}, wanted = {}, change = {}, changed = false;
    (await peopleOn(doc)).forEach(function (p) { have[p.id] = p; });
    var meta = await call("GET", DRIVE + "/files/" + doc + "?fields=appProperties"), marks = (meta && meta.appProperties) || {};
    var room = 24 - Object.keys(marks).length;   // Drive keeps only so many marks on a file
    for (var i = 0; i < want.length; i++) {
      var p = want[i], body = null;
      wanted[p.id] = true;
      if (have[p.id]) continue;
      if ((p.type === "user" || p.type === "group") && p.emailAddress) body = { type: p.type, role: "reader", emailAddress: p.emailAddress };
      else if (p.type === "domain" && p.domain) body = { type: "domain", role: "reader", domain: p.domain, allowFileDiscovery: false };
      else if (p.type === "anyone") body = { type: "anyone", role: "reader", allowFileDiscovery: false };
      if (!body) continue;
      try {
        // Google's email is only for people added by name; it has no meaning (and no place) on a link.
        await call("POST", DRIVE + "/files/" + doc + "/permissions?" + (body.emailAddress ? "sendNotificationEmail=false&" : "") + "fields=id", body);
        if (room-- > 0) { change["p_" + p.id] = "1"; changed = true; }
      } catch (e) { if (e && e.code !== "tool_error") throw e; }       // one person Google will not add: the rest still are
    }
    var names = Object.keys(marks);
    for (var k = 0; k < names.length; k++) {
      var id = names[k].indexOf("p_") === 0 ? names[k].slice(2) : "";
      if (!id || wanted[id]) continue;
      if (have[id] && have[id].role !== "owner") {
        try { await call("DELETE", DRIVE + "/files/" + doc + "/permissions/" + id); } catch (e) { if (!e || e.status !== 404) continue; }
      }
      change[names[k]] = null;
      changed = true;
    }
    if (changed) await call("PATCH", DRIVE + "/files/" + doc + "?fields=id", { appProperties: change });
  }
  // Looked at when the roadmaps are read: only when sharing was just changed, and now and then while a
  // roadmap is shared, in case someone was added or taken off in Drive itself.
  var matching = {};
  function followSharing(f) {
    if (!f || !f.owned || matching[f.id]) return;
    var a = G.access[f.id] || { at: 0, shared: null }, now = Date.now();
    var due = (a.until && now < a.until && now - a.at > 5000) || (a.shared !== f.shared && (f.shared || a.shared != null)) ||
      (f.shared && now - a.at > 5 * 60000);
    if (!due) { if (a.shared == null && !f.shared) G.access[f.id] = { at: now, shared: false, until: a.until }; return; }
    matching[f.id] = true;
    inTurn(async function () {
      try {
        var live = G.files[f.id];
        if (!live || !live.owned) return;
        for (var i = 0; i < live.rms.length; i++) {
          var rm = live.rms[i], doc = reportDoc(rm);
          if (!doc && live.shared) doc = await makeReport(live, rm, "");   // so the people it is shared with have one to open
          if (doc) await matchAccess(G.files[f.id] || live, doc);
        }
        G.access[f.id] = { at: Date.now(), shared: live.shared, until: a.until };
      } catch (e) {}
      delete matching[f.id];
    });
  }

  var report = {
    // { ready, url, mine } for a roadmap that is open here, or null
    state: function (rm) {
      var f = G.files[G.rmFile[rm]];
      if (!f) return null;
      var doc = reportDoc(rm);
      return { ready: !!doc, url: doc ? docUrl(doc) : "", mine: !!f.owned };
    },
    // Makes the Google Doc, once, and writes what is already there into it.
    setUp: function (rm, title) {
      return inTurn(async function () {
        var f = G.files[G.rmFile[rm]];
        if (!f || !f.owned) throw { code: "not_found" };
        return docUrl(await makeReport(f, rm, title));
      });
    },
    // Where the roadmap stands just now, in the page's words. It is written over the one line at the top of the Doc.
    progress: function (rm, text) {
      text = cell(text).slice(0, 300);
      if (!text || G.standing[rm] === text) return;
      G.standing[rm] = text;
      clearTimeout(standingTimers[rm]);
      standingTimers[rm] = setTimeout(function () {
        var f = G.files[G.rmFile[rm]];
        if (f && haveToken()) journal(f);
      }, 1500);
    },
    onChange: function (fn) { reportListeners.push(fn); }
  };
  var standingTimers = {};

  /* ---------- What this file draws itself: the way in, and its row in the settings bar ---------- */

  var CSS =
    "#gGate{position:fixed;inset:0;z-index:900;display:grid;place-items:center;padding:20px;background:#17121C;font:15px/1.45 Arial,Helvetica,sans-serif}" +
    "#gGate[hidden]{display:none}" +
    "#gGate .card{width:min(420px,100%);padding:28px 26px;border-radius:18px;background:#2A1838;color:#fff;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.45)}" +
    "#gGate h1{margin:0 0 10px;font-size:24px}" +
    "#gGate p{margin:0 0 14px;color:#D9C7E8}" +
    "#gGate .small{margin:14px 0 0;font-size:12.5px;opacity:.85}" +
    "#gGate .small a{color:inherit;cursor:default}" +
    "#gGate .err{margin:14px 0 0;color:#F0B49A;font-weight:700}" +
    "#gGate button,#gAgain button{padding:11px 20px;border:0;border-radius:999px;background:#fff;color:#2A1838;font:inherit;font-weight:700;cursor:default}" +
    "#gGate button:disabled{opacity:.6;cursor:default}" +
    "#gAgain{position:fixed;left:50%;bottom:18px;z-index:850;transform:translateX(-50%);display:flex;align-items:center;gap:12px;max-width:calc(100% - 24px);" +
    "padding:10px 12px 10px 18px;border-radius:999px;background:#2A1838;color:#fff;font:14px/1.3 Arial,Helvetica,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)}" +
    "#gAgain[hidden]{display:none}" +
    "#gBar{display:grid;gap:8px;margin:0 0 12px;font-size:13px}" +
    "#gBar .who{display:flex;align-items:center;justify-content:space-between;gap:8px;opacity:.9}" +
    "#gBar .who span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    "#gBar .link{padding:0;border:0;background:transparent;color:inherit;font:inherit;text-decoration:underline;cursor:default;opacity:.85}" +
    "#gBar .pair{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:12px;background:rgba(255,255,255,.1)}" +
    "#gBar .pair button{padding:7px 4px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;font-size:12.5px;white-space:nowrap;cursor:default}" +
    "#gBar .pair button[aria-pressed=true]{background:#fff;color:#56356B;font-weight:700}" +
    "#gBar .wide{padding:9px 10px;border:1px solid rgba(255,255,255,.35);border-radius:12px;background:transparent;color:inherit;font:inherit;cursor:default}";

  var gate = null, gateErr = null, gateBtn = null, gateWords = null, gateSmall = null, again = null, bar = null;
  function build() {
    var st = el("style"); st.textContent = CSS; document.head.appendChild(st);
    gate = el("div"); gate.id = "gGate";
    var card = el("div", "card");
    card.appendChild(el("h1", "", "Roadmap Schedule"));
    gateWords = el("p", "", "Your roadmaps are saved in your own Google Drive.");
    card.appendChild(gateWords);
    gateBtn = el("button", "", "Continue with Google");
    gateBtn.type = "button";
    card.appendChild(gateBtn);
    gateSmall = el("p", "small", "This app can open only the files it makes, and the ones you pick for it. It cannot see anything else in your Drive.");
    card.appendChild(gateSmall);
    gateErr = el("p", "err", "");
    gateErr.hidden = true;
    card.appendChild(gateErr);
    if (CFG.privacyUrl) {
      var pr = el("p", "small"), pa = el("a", "", "Privacy");
      pa.href = CFG.privacyUrl;
      pa.target = "_blank";
      pa.rel = "noopener";
      pr.appendChild(pa);
      card.appendChild(pr);
    }
    gate.appendChild(card);
    gate.hidden = true;
    document.body.appendChild(gate);

    again = el("div"); again.id = "gAgain";
    again.appendChild(el("span", "", "Google needs you to continue."));
    var b = el("button", "", "Continue with Google");
    b.type = "button";
    b.addEventListener("click", function () {
      signIn().then(function () {
        again.hidden = true;
        var retry = $("problemBtn"), fresh = $("refreshBtn");
        if (retry && !retry.hidden && $("problem") && !$("problem").hidden) retry.click();
        else if (fresh) fresh.click();
        look();
      }, function () {});
    });
    again.appendChild(b);
    again.hidden = true;
    document.body.appendChild(again);
  }
  // The hour Google gives has run out: a small bar asks for one click.
  function needSignIn() { if (again && G.started) again.hidden = false; }
  function say(text) {
    var t = $("toast"), tx = $("toastText"), tb = $("toastBtn");
    if (!t || !tx) return;
    tx.textContent = text;
    if (tb) tb.hidden = true;
    t.hidden = false;
    setTimeout(function () { t.hidden = true; }, 6000);
  }
  function gateSay(text) { gateErr.textContent = text; gateErr.hidden = !text; }
  function whySignIn(e) {
    var c = e && e.code;
    if (c === "popup") return "Your browser stopped Google's window from opening. Allow pop-ups for this page, then press the button again.";
    if (c === "not_allowed") return "The app needs the box for its own files ticked on Google's page. Press the button and tick it.";
    if (c === "closed") return "";
    return "Google did not finish signing you in. Press the button to try again.";
  }

  function setMode(mode) {
    keep("mode", mode);
    location.replace(location.pathname);
  }
  function drawBar() {
    var side = $("side"), anchor = $("newBtn");
    if (!side || !anchor) return;
    if (!bar) { bar = el("div"); bar.id = "gBar"; side.insertBefore(bar, anchor); }
    bar.textContent = "";
    var who = el("div", "who");
    who.appendChild(el("span", "", G.user.name || G.user.email || "Signed in with Google"));
    var out = el("button", "link", "Sign out");
    out.type = "button";
    out.addEventListener("click", signOut);
    who.appendChild(out);
    bar.appendChild(who);
    var pair = el("div", "pair");
    [["mine", "My roadmaps"], ["shared", "Following"]].forEach(function (x) {
      var b = el("button", "", x[1]);
      b.type = "button";
      b.setAttribute("aria-pressed", G.mode === x[0] ? "true" : "false");
      b.addEventListener("click", function () { if (G.mode !== x[0]) setMode(x[0]); });
      pair.appendChild(b);
    });
    bar.appendChild(pair);
    var open = el("button", "wide", G.mode === "mine" ? "Open a roadmap from Drive" : "Open one shared with you");
    open.type = "button";
    open.addEventListener("click", function () {
      if (!haveToken()) { needSignIn(); return; }
      bringIn("").then(function (id) {
        if (!id) return;
        var f = G.files[id], mode = f && !f.owned ? "shared" : "mine";
        if (f && f.rms[0]) { try { localStorage.setItem("roadmap-schedule.open", f.rms[0]); } catch (e) {} }
        if (mode !== G.mode) { setMode(mode); return; }
        var fresh = $("refreshBtn"), host = window.__roadmapHost, tries = 0;
        if (G.mode !== "mine" || !fresh) { look(); return; }
        fresh.click();
        var wait = setInterval(function () {         // opened as soon as the page has read it
          tries++;
          if ((f && f.rms[0] && host.show && host.show(f.rms[0])) || tries > 30) clearInterval(wait);
        }, 300);
      }, function () { say("That could not be opened just now."); });
    });
    bar.appendChild(open);
  }

  /* ---------- Starting ---------- */

  function fromAddress() {
    var q = new URLSearchParams(location.search), id = q.get("id") || "", st = null;
    try { st = JSON.parse(q.get("state") || "null"); } catch (e) { st = null; }
    if (st && st.action === "create") G.newParent = cell(st.folderId);
    if (st && st.action === "open") id = (st.ids && st.ids[0]) || (st.exportIds && st.exportIds[0]) || id;
    G.openFirst = /^[A-Za-z0-9_-]{10,}$/.test(id) ? id : "";
    var view = q.get("view") || "";
    if (/^[A-Za-z0-9_-]{10,}$/.test(view)) { G.view = view; return st; }      // the address stays: a reload opens the same roadmap
    if (location.search) { try { history.replaceState(null, "", location.pathname); } catch (e) {} }
    return st;
  }

  async function begin(state) {
    try {
      var me = await call("GET", DRIVE + "/about?fields=" + enc("user(displayName,emailAddress)"));
      G.user.name = (me && me.user && me.user.displayName) || "";
      G.user.email = (me && me.user && me.user.emailAddress) || "";
      if (G.user.email) keep("email", G.user.email);
    } catch (e) { if (e && e.code === "needs_reauth") throw e; }
    G.mode = kept("mode", "mine") === "shared" ? "shared" : "mine";
    if (state && state.action === "create") G.mode = "mine";
    if (G.openFirst) {
      var meta = null;
      try { meta = await call("GET", DRIVE + "/files/" + G.openFirst + "?fields=" + enc(FILE_FIELDS)); } catch (e) { meta = null; }
      if (!meta) {                              // shared with them, but never yet opened with this app: Google's picker does that
        gate.hidden = true;
        var got = await bringIn(G.openFirst).then(null, function () { return ""; });
        if (got) { try { meta = await call("GET", DRIVE + "/files/" + got + "?fields=" + enc(FILE_FIELDS)); } catch (e) { meta = null; } }
      }
      if (meta) {
        var f = fileOf(meta);
        G.mode = f.owned ? "mine" : "shared";
        if (f.readVersion !== f.version) { try { await readFile(f); } catch (e) {} }
        if (f.rms[0]) { try { localStorage.setItem("roadmap-schedule.open", f.rms[0]); } catch (e) {} }
      }
    }
    keep("mode", G.mode);
    if (G.mode === "shared") await inTurn(refresh);          // nothing else reads the files for someone who only looks
    gate.hidden = true;
    var start = G.start;
    G.start = null;
    G.started = true;
    if (start) start({});
    drawBar();
    if (state && state.action === "create") setTimeout(function () { var b = $("newBtn"); if (b && !b.hidden) b.click(); }, 600);
    setInterval(look, G.mode === "mine" ? 60000 : 30000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) look(); });
  }

  // A view-only link: the roadmap is read with the app's key and shown to look at. Nobody is signed in.
  function drawViewBar() {
    var side = $("side"), anchor = $("newBtn");
    if (!side || !anchor || bar) return;
    bar = el("div"); bar.id = "gBar";
    var who = el("div", "who");
    who.appendChild(el("span", "", "View only"));
    bar.appendChild(who);
    var inn = el("button", "wide", "Sign in with Google to add to it");
    inn.type = "button";
    inn.addEventListener("click", function () { location.href = location.pathname + "?id=" + G.view; });
    bar.appendChild(inn);
    var own = el("button", "wide", "Make my own roadmaps");
    own.type = "button";
    own.addEventListener("click", function () { location.href = location.pathname; });
    bar.appendChild(own);
    side.insertBefore(bar, anchor);
  }
  function beginView() {
    G.mode = "shared";
    gateBtn.hidden = true;
    return inTurn(viewRefresh).then(function () {
      gate.hidden = true;
      var start = G.start;
      G.start = null;
      G.started = true;
      if (start) start({});
      drawViewBar();
      setInterval(look, 30000);
      document.addEventListener("visibilitychange", function () { if (!document.hidden) look(); });
    }, function (e) {
      var gone = e && e.code === "tool_error";
      gateWords.textContent = gone ? "This link is not open any more. Ask the person who sent it for a new one."
        : "The roadmap could not be opened just now.";
      gateSmall.hidden = true;
      gateBtn.textContent = gone ? "Open the app" : "Try again";
      gateBtn.hidden = false;
      gateBtn.disabled = false;
      gateBtn.onclick = function () { if (gone) location.href = location.pathname; else location.reload(); };
      gate.hidden = false;
    });
  }

  function enter() {
    var state = fromAddress();
    build();
    if (G.view) { beginView(); return; }
    takeToken();
    function go() {
      gateBtn.disabled = true;
      gateSay("");
      begin(state).then(null, function () {
        gate.hidden = false;
        gateBtn.disabled = false;
        gateSay(haveToken() ? "Google Drive did not answer. Press the button to try again." : "");
      });
    }
    gateBtn.addEventListener("click", function () {
      gateBtn.disabled = true;
      gateSay("");
      (haveToken() ? Promise.resolve() : signIn()).then(go, function (e) { gateBtn.disabled = false; gateSay(whySignIn(e)); });
    });
    if (!CFG.clientId) { gate.hidden = false; gateBtn.disabled = true; gateSay("This copy of the app has not been connected to Google yet."); return; }
    readySignIn().then(null, function () {});
    if (haveToken()) go(); else gate.hidden = false;
    // Installed like an app: the browser offers it, and the button in the settings bar takes the offer up.
    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();
      var b = $("installBtn");
      if (!b) return;
      b.hidden = false;
      b.onclick = function () { try { e.prompt(); } catch (x) {} b.hidden = true; };
    });
    if ("serviceWorker" in navigator && /^https:/.test(location.protocol)) {
      navigator.serviceWorker.register("sw.js").then(null, function () {});
    }
  }

  /* ---------- What the page sees ---------- */

  window.__roadmapHost = {
    name: "google",
    viewOnly: false,         // set when a view-only link is what was opened
    stopSharing: stopSharing,
    // The view-only link of a roadmap: { on, url }, and switching it on or off.
    viewLink: function (rm) { var f = G.files[G.rmFile[rm]]; return f && f.owned ? { on: !!f.anyone, url: viewUrl(f.id) } : null; },
    setViewLink: setViewLink,
    // Whether people were added by name (Google's Share window), apart from the view-only link.
    people: function (rm) { var f = G.files[G.rmFile[rm]]; return !!f && (f.people == null ? !!f.shared && !f.anyone : f.people > 0 || !!invited[f.id]); },
    // The person deleted this roadmap themselves: only then may its file go to Drive's trash.
    deleted: function (rm) { var gone = kept("deleted", {}); gone[rm] = true; keep("deleted", gone); },
    appLink: function (rm) { var fid = G.rmFile[rm]; return fid ? appLink(fid) : ""; },
    driveLink: function (rm) { var fid = G.rmFile[rm]; return fid ? driveLink(fid) : ""; },
    person: function () { return G.user.name || G.user.email || ""; }
  };
  window.claude = {
    use: function (name) {
      var got = null;
      if (name === "mcp") got = G.mode === "mine" && !G.view ? mcp : null;
      else if (name === "user") got = user;
      else if (name === "db") got = db;
      else if (name === "ui") got = G.mode === "mine" ? uiNs : null;
      else if (name === "report") got = report;          // the people a roadmap is shared with open its report too
      return Promise.resolve(got);
    },
    hot: {
      ready: function (start) { G.start = start; },
      snapshot: function () {}
    }
  };
  window.__roadmapHost.viewOnly = /[?&]view=[A-Za-z0-9_-]{10,}/.test(location.search);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", enter); else enter();
})();
