// server.js - the web server of the Personal Music Library.
// It answers requests from the browser: serves the web page files, handles
// sign up / login, song records, and audio upload / streaming.
// All database work is done by db.js (Supabase / PostgreSQL).
// Needs one npm package, pg: run "npm install" once (see README.md).

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const store = require("./db"); // all SQL functions (they are async, so we "await" them)

// ---------- Passwords ----------

// Turns a password into "salt:hash". The random salt makes two users with the
// same password get different hashes. The real password is never saved.
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}

// Checks a typed password against the saved "salt:hash" from the database.
function checkPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  return crypto.timingSafeEqual(crypto.scryptSync(password, salt, 64), Buffer.from(hash, "hex"));
}

// ---------- Sessions (kept in memory; cleared when the server restarts) ----------
// A session remembers who is logged in. The browser keeps a random token in a
// cookie, and this Map connects that token to a user id.
// Map = a list of key and value pairs.
const sessions = new Map(); // token -> userId

// Reads the session token from the cookie, and the user id that belongs to it.
// "?.[1]" gives undefined instead of an error when there is no cookie.
const getToken = (req) => /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || "")?.[1];
const getUserId = (req) => sessions.get(getToken(req));

// Logs a user in: creates a random token, remembers it, and sends it to the browser as a cookie.
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, userId);
  res.setHeader("Set-Cookie", `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
}

// ---------- Helpers ----------

// Cleans a text value: turns it into a string, trims spaces, and limits the length.
// (Repeated spaces become one, so "My  Song" cannot slip past the no-duplicates rule.)
const clean = (v, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// True if a database error came from the "no duplicates" rule (UNIQUE) in schema.sql.
// Postgres reports it with the error code 23505 (unique_violation).
const isDuplicate = (err) => Boolean(err) && err.code === "23505";
const DUPLICATE_MESSAGE = "That song (same title and artist) is already in your library.";

// Sends a JSON answer back to the browser with a status code (200 = ok, 400 = bad input, ...).
function send(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

// Runs a database change; a "no duplicates" error becomes a 409 answer with this message.
async function orConflict(res, message, action) {
  try {
    return await action();
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    send(res, 409, { error: message });
  }
}

// Reads the JSON body of a request (used by sign up, login, add song, edit song).
function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) req.destroy(); // refuse huge bodies
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

// Picks and cleans the song fields from a request body.
// Title and artist are optional: blanks get a placeholder that can be changed later with Edit.
function songFields(body) {
  const file_name = clean(body.file_name, 255);
  return {
    title: clean(body.title) || clean(file_name.replace(/\.[^.]+$/, "")) || "Untitled",
    artist: clean(body.artist) || "Unknown Artist",
    album: clean(body.album),
    genre: clean(body.genre, 50),
    file_name,
  };
}

// ---------- Web page files (the public folder) ----------
const PUBLIC_DIR = path.join(__dirname, "public");
const MIME = { // tells the browser what kind of file it is receiving
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

// Sends index.html, style.css or app.js from the public folder.
function serveStatic(req, res, pathname) {
  const file = pathname === "/" ? "/index.html" : pathname;
  const full = path.join(PUBLIC_DIR, path.normalize(file));
  if (!full.startsWith(PUBLIC_DIR)) return send(res, 403, { error: "Forbidden" }); // blocks "../" tricks
  fs.readFile(full, (err, content) => {
    if (err) return send(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
    res.end(content);
  });
}

// ---------- Audio files ----------
const UPLOAD_DIR = path.join(__dirname, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true }); // create the uploads folder if missing
const MAX_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB limit
const AUDIO_TYPES = { // allowed audio file types
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".webm": "audio/webm",
};

// Full path of a stored audio file. path.basename removes any folder parts for safety.
const audioPath = (stored) => path.join(UPLOAD_DIR, path.basename(stored));
// Deletes an audio file from disk (does nothing if the name is empty).
const removeAudio = (stored) => stored && fs.unlink(audioPath(stored), () => {});

// Saves an uploaded audio file (sent as the raw request body) for one of the user's songs.
async function saveUpload(req, res, userId, songId) {
  const oldAudio = await store.getAudioFile(userId, songId);
  if (oldAudio === undefined) { // the song does not exist or belongs to someone else
    req.resume();
    return send(res, 404, { error: "Song not found." });
  }

  // The browser sends the original file name in a header; only allowed types are accepted.
  let original = "";
  try { original = decodeURIComponent(req.headers["x-file-name"] || ""); } catch {}
  const ext = path.extname(original).toLowerCase();
  if (!AUDIO_TYPES[ext]) {
    req.resume();
    return send(res, 400, { error: "Unsupported file type. Use MP3, WAV, OGG, M4A, AAC, FLAC or WEBM." });
  }

  // The file is saved under a random name so two uploads can never overwrite each other.
  const stored = crypto.randomBytes(16).toString("hex") + ext;
  const dest = audioPath(stored);
  const out = fs.createWriteStream(dest);
  let size = 0;
  let failed = false;

  // Stops the upload, deletes the half-saved file, and tells the browser what went wrong.
  const fail = (status, message) => {
    if (failed) return;
    failed = true;
    req.unpipe(out);
    out.destroy();
    fs.unlink(dest, () => {});
    send(res, status, { error: message });
    req.resume();
  };

  req.on("data", (chunk) => { // count the bytes to enforce the size limit
    size += chunk.length;
    if (size > MAX_AUDIO_BYTES) fail(413, "File is too large (limit 100 MB).");
  });
  req.on("error", () => fail(400, "Upload was interrupted."));
  out.on("error", () => fail(500, "Could not save the file."));
  out.on("finish", async () => { // the whole file was written
    if (failed) return;
    if (size === 0) {
      fs.unlink(dest, () => {});
      return send(res, 400, { error: "The file is empty." });
    }
    try {
      await store.setAudioFile(userId, songId, stored); // remember the new file in the database
    } catch {
      fs.unlink(dest, () => {});
      return send(res, 500, { error: "Could not save the file." });
    }
    removeAudio(oldAudio);                               // remove the replaced file, if there was one
    send(res, 200, { ok: true });
  });
  req.pipe(out);
}

// Sends an audio file to the player. It understands "Range" requests, which is
// how the browser's player jumps to a different part of the song (seeking).
function streamAudio(req, res, stored) {
  const full = audioPath(stored);
  fs.stat(full, (err, stat) => {
    if (err || stat.size === 0) return send(res, 404, { error: "Audio file is missing." });
    const headers = {
      "Content-Type": AUDIO_TYPES[path.extname(full).toLowerCase()] || "application/octet-stream",
      "Accept-Ranges": "bytes",
    };
    let start = 0;
    let end = stat.size - 1;
    let status = 200;

    // Example header: "bytes=1000-" means "start from byte 1000".
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (range && (range[1] || range[2])) {
      if (range[1] === "") start = Math.max(0, stat.size - Number(range[2])); // last N bytes
      else {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), end);
      }
      if (start > end || start >= stat.size) { // asked for a part that does not exist
        res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
        return res.end();
      }
      status = 206; // 206 = "partial content"
      headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    }

    headers["Content-Length"] = end - start + 1;
    res.writeHead(status, headers);
    fs.createReadStream(full, { start, end }).pipe(res);
  });
}

// ---------- API ----------
// Handles every request whose address starts with /api/.
async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`; // e.g. "POST /api/login"
  const audioMatch = url.pathname.match(/^\/api\/songs\/(\d+)\/audio$/);
  const isUpload = audioMatch && req.method === "PUT"; // raw file body, handled separately
  const body = req.method === "GET" || req.method === "DELETE" || isUpload ? {} : await readBody(req);

  // --- Accounts (sign up, login, logout) ---

  // SIGN UP: create an account and log the user in.
  if (route === "POST /api/register") {
    const username = clean(body.username, 40);
    const password = String(body.password ?? "");
    if (username.length < 3) return send(res, 400, { error: "Username must be at least 3 characters." });
    if (password.length < 6) return send(res, 400, { error: "Password must be at least 6 characters." });
    if (await store.findUserByName(username)) return send(res, 409, { error: "That username is taken." });
    const newId = await store.createUser(username, hashPassword(password));
    await store.createPlaylist(newId, "Favorites"); // everyone gets one
    startSession(res, newId);
    return send(res, 201, { username });
  }

  // LOG IN: check the username and password.
  if (route === "POST /api/login") {
    const user = await store.findUserByName(clean(body.username, 40));
    if (!user || !checkPassword(String(body.password ?? ""), user.password_hash))
      return send(res, 401, { error: "Wrong username or password." });
    startSession(res, user.id);
    return send(res, 200, { username: user.username });
  }

  // LOG OUT: forget the session and clear the cookie.
  if (route === "POST /api/logout") {
    sessions.delete(getToken(req));
    res.setHeader("Set-Cookie", "sid=; HttpOnly; Path=/; Max-Age=0");
    return send(res, 200, { ok: true });
  }

  // --- Everything below needs a logged-in user ---
  const userId = getUserId(req);
  if (!userId) return send(res, 401, { error: "Please log in." });

  // Who am I? The page uses this on load to check if the user is still logged in.
  if (route === "GET /api/me") {
    const user = await store.findUserById(userId);
    return user ? send(res, 200, { username: user.username }) : send(res, 401, { error: "Not logged in." });
  }

  // --- Playlists ---
  if (route === "GET /api/playlists") return send(res, 200, await store.listPlaylists(userId));

  if (route === "POST /api/playlists") {
    const name = clean(body.name, 100);
    if (!name) return send(res, 400, { error: "Playlist name is required." });
    return orConflict(res, "You already have a playlist with that name.", async () =>
      send(res, 201, { id: await store.createPlaylist(userId, name), name }));
  }

  // Matches /api/playlists/ID and /api/playlists/ID/songs/ID.
  const listMatch = url.pathname.match(/^\/api\/playlists\/(\d+)(?:\/songs\/(\d+))?$/);
  if (listMatch) {
    const [, playlistId, songId] = listMatch;
    if (songId && req.method === "PUT") await store.addToPlaylist(userId, playlistId, songId);
    else if (songId && req.method === "DELETE") await store.removeFromPlaylist(userId, playlistId, songId);
    else if (!songId && req.method === "DELETE") await store.deletePlaylist(userId, playlistId);
    else return send(res, 404, { error: "Not found." });
    return send(res, 200, { ok: true });
  }

  // --- Songs ---

  // READ + SEARCH: list songs, optionally filtered by ?q=text and ?genre=name.
  if (route === "GET /api/songs") {
    const search = clean(url.searchParams.get("q"), 100);
    const genre = clean(url.searchParams.get("genre"), 50);
    return send(res, 200, await store.listSongs(userId, search, genre));
  }

  // CREATE: add a new song (title and artist are optional, duplicates are refused).
  if (route === "POST /api/songs") {
    const s = songFields(body);
    // "Untitled" songs are numbered so they are not refused as duplicates of each other.
    for (let n = 2; ; n++) {
      try {
        return send(res, 201, { id: await store.addSong(userId, s), ...s });
      } catch (err) {
        if (!isDuplicate(err)) throw err; // any other error becomes a 500 below
        if (!/^Untitled( \(\d+\))?$/.test(s.title) || n > 100) return send(res, 409, { error: DUPLICATE_MESSAGE });
        s.title = `Untitled (${n})`;
      }
    }
  }

  // Count one play of a song (for "Most played").
  const playMatch = url.pathname.match(/^\/api\/songs\/(\d+)\/play$/);
  if (playMatch && req.method === "POST") {
    await store.countPlay(userId, Number(playMatch[1]));
    return send(res, 200, { ok: true });
  }

  // Upload or replace the audio file of a song.
  if (isUpload) return saveUpload(req, res, userId, Number(audioMatch[1]));

  // Play: stream the audio file of a song.
  if (audioMatch && req.method === "GET") {
    const stored = await store.getAudioFile(userId, Number(audioMatch[1]));
    if (!stored) return send(res, 404, { error: "No audio for this song." });
    return streamAudio(req, res, stored);
  }

  // Matches /api/songs/ID (used by edit and delete).
  const songMatch = url.pathname.match(/^\/api\/songs\/(\d+)$/);

  // UPDATE: edit a song's details.
  if (songMatch && req.method === "PUT") {
    const s = songFields(body);
    const id = Number(songMatch[1]);
    return orConflict(res, DUPLICATE_MESSAGE, async () =>
      (await store.updateSong(userId, id, s))
        ? send(res, 200, { id, ...s })
        : send(res, 404, { error: "Song not found." }));
  }

  // DELETE: remove a song and its audio file.
  if (songMatch && req.method === "DELETE") {
    const { deleted, audioFile } = await store.deleteSong(userId, Number(songMatch[1]));
    if (!deleted) return send(res, 404, { error: "Song not found." });
    removeAudio(audioFile);
    return send(res, 200, { ok: true });
  }

  send(res, 404, { error: "Not found." });
}

// ---------- Server ----------
// Requests starting with /api/ go to handleApi; everything else is a page file.
// Creates the web server.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url).catch((err) => {
      console.error(err); // shows the real cause in the terminal
      send(res, 500, { error: "Server error." });
    });
  } else {
    serveStatic(req, res, url.pathname);
  }
});

// Set up the database first (creates the tables if needed), then start listening.
// Use the PORT setting if there is one, otherwise 3000.
const PORT = process.env.PORT || 3000;
store
  .init()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Music library is running. Open http://localhost:${PORT} in your browser.`);
    });
  })
  .catch((err) => {
    console.error("Could not connect to Supabase: " + err.message);
    console.error("Check that DATABASE_URL holds your Supabase connection string and the password in it is correct.");
    process.exit(1);
  });