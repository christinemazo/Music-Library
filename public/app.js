// app.js - what the page does in the browser.
// It talks to server.js through fetch() calls to /api/..., and draws the
// results on the page: sign up / login, the Library, Search and Report tabs,
// song add / edit / delete, audio upload, and the music player.

const $ = (id) => document.getElementById(id); // short helper: $("saveBtn") finds the element with that id

// ---------- State (values the page remembers while it is open) ----------
let authMode = "login";   // which form is showing: "login" or "register"
let tab = "library";      // which main tab is open: "library", "search" or "report"
let editingId = null;     // id of the song being edited, or null when adding a new song
let playingId = null;     // id of the song loaded in the player bar
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const DEFAULT_HINT = "MP3, WAV, OGG, M4A, AAC or FLAC, up to 100 MB";

// Sends a request to the server and returns the JSON answer.
// If the server answers with an error, it throws an Error holding the server's message.
async function api(url, method = "GET", body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong."), { status: res.status });
  return data;
}

/* ---------- Screens ---------- */

// Shows the login / sign up screen.
function showAuth() { $("authView").hidden = false; $("appView").hidden = true; }

// Shows the library screen for the logged-in user.
function showApp(username) {
  $("who").textContent = username;
  $("authView").hidden = true; $("appView").hidden = false;
  showTab("library");
}

/* ---------- Login and sign up ---------- */

// Switches the form between "login" and "register".
function setAuthMode(m) {
  authMode = m;
  $("tabLogin").setAttribute("aria-selected", m === "login");
  $("tabRegister").setAttribute("aria-selected", m === "register");
  $("authSubmit").textContent = m === "login" ? "Log in" : "Sign up";
  $("password").autocomplete = m === "login" ? "current-password" : "new-password";
  $("authMsg").textContent = "";
}
$("tabLogin").onclick = () => setAuthMode("login");
$("tabRegister").onclick = () => setAuthMode("register");

// Sends the username and password to the server (login or sign up depending on the mode).
async function submitAuth() {
  try {
    const user = await api(authMode === "login" ? "/api/login" : "/api/register", "POST", {
      username: $("username").value, password: $("password").value,
    });
    $("password").value = "";
    showApp(user.username);
  } catch (e) { $("authMsg").textContent = e.message; } // show "Wrong password", "Username is taken", ...
}
$("authSubmit").onclick = submitAuth;
$("authForm").addEventListener("keydown", (e) => { if (e.key === "Enter") submitAuth(); });

// Logs out and clears everything on screen.
$("logoutBtn").onclick = async () => {
  await api("/api/logout", "POST");
  closePlayer(); resetForm(); showAuth();
};

/* ---------- Tabs ---------- */

// Opens one of the main tabs (library, search or report) and loads its data.
function showTab(name) {
  tab = name;
  document.querySelectorAll("#nav button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
  ["library", "search", "report"].forEach((t) => ($("view-" + t).hidden = t !== name));
  refresh();
}
document.querySelectorAll("#nav button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));

// Loads fresh data from the server for the tab that is open, then draws it.
async function refresh() {
  try {
    if (tab === "library") {
      const data = await api("/api/songs");
      renderTable($("songRows"), data.songs, $("libEmpty"), "Your library is empty. Add your first song above.");
    } else if (tab === "search") {
      const q = encodeURIComponent($("search").value);
      const g = encodeURIComponent($("genreFilter").value);
      const data = await api(`/api/songs?q=${q}&genre=${g}`);
      renderGenres(data.genres);
      const filtering = $("search").value || $("genreFilter").value;
      renderTable($("searchRows"), data.songs, $("searchEmpty"),
        filtering ? "No songs match your search." : "Your library is empty. Add songs in the Library tab.");
    } else {
      const data = await api("/api/report");
      renderReport(data.songs);
    }
  } catch (e) { if (e.status === 401) showAuth(); } // session expired: go back to the login screen
}

/* ---------- Drawing the song lists ---------- */

// Fills the genre dropdown of the Search tab and keeps the current choice selected.
function renderGenres(genres) {
  const sel = $("genreFilter"), current = sel.value;
  sel.replaceChildren(new Option("All genres", ""));
  genres.forEach((g) => sel.add(new Option(g, g)));
  sel.value = genres.includes(current) ? current : "";
}

// Makes a table cell holding plain text (textContent keeps it safe from HTML injection).
function cell(text, cls) {
  const td = document.createElement("td");
  if (cls) td.className = cls;
  td.textContent = text;
  return td;
}

// Draws a list of songs as table rows (used by both the Library and Search tabs).
function renderTable(tbody, list, emptyEl, emptyText) {
  tbody.replaceChildren();
  list.forEach((s) => {
    const tr = document.createElement("tr");

    // Title cell, with the file name in small text underneath
    const t = cell(s.title, "title");
    if (s.file_name) { const f = document.createElement("small"); f.textContent = s.file_name; t.append(f); }

    // Play cell: a Play button if the song has audio, otherwise "No audio"
    const playTd = document.createElement("td");
    if (s.has_audio) {
      const playBtn = Object.assign(document.createElement("button"), {
        className: "play",
        textContent: playingId === s.id ? "Playing" : "Play",
      });
      playBtn.onclick = () => play(s);
      playTd.append(playBtn);
    } else {
      playTd.className = "muted";
      playTd.textContent = "No audio";
    }
    tr.append(playTd, t, cell(s.artist), cell(s.album), cell(s.genre));

    // Edit and Delete buttons
    const act = document.createElement("td");
    act.className = "actions";
    const edit = Object.assign(document.createElement("button"), { className: "link", textContent: "Edit" });
    edit.onclick = () => startEdit(s);
    const del = Object.assign(document.createElement("button"), { className: "link danger", textContent: "Delete" });
    del.onclick = () => removeSong(s);
    act.append(edit, del);
    tr.append(act);
    tbody.append(tr);
  });

  emptyEl.hidden = list.length > 0;
  emptyEl.textContent = emptyText;
}

// Draws the Report tab: songs are already sorted by the server, so we only group them by genre.
function renderReport(list) {
  const box = $("reportBody");
  box.replaceChildren();
  $("reportEmpty").hidden = list.length > 0;
  $("reportTotal").textContent = list.length ? `Total songs: ${list.length}` : "";

  // A Map remembers the order we add to it, so the genres stay in the server's A-Z order.
  const groups = new Map();
  list.forEach((s) => {
    const g = s.genre || "No genre";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(s);
  });

  // One heading and one small table per genre
  groups.forEach((items, genre) => {
    const h = document.createElement("h3");
    h.textContent = `${genre} (${items.length})`;

    const table = document.createElement("table");
    table.className = "report-table";
    table.innerHTML = "<thead><tr><th>Title</th><th>Artist</th><th>Album</th></tr></thead>";
    const body = document.createElement("tbody");
    items.forEach((s) => {
      const tr = document.createElement("tr");
      tr.append(cell(s.title, "title"), cell(s.artist), cell(s.album));
      body.append(tr);
    });
    table.append(body);

    const wrap = document.createElement("div");
    wrap.className = "table-scroll";
    wrap.append(table);
    box.append(h, wrap);
  });
}
$("printBtn").onclick = () => window.print();

/* ---------- Add / edit / delete songs ---------- */

// Clears the form and puts it back into "Add a song" mode.
function resetForm() {
  editingId = null;
  ["fTitle", "fArtist", "fAlbum", "fGenre", "fFile", "fAudio"].forEach((id) => ($(id).value = ""));
  $("audioHint").textContent = DEFAULT_HINT;
  $("formTitle").textContent = "Add a song";
  $("saveBtn").textContent = "Add song";
  $("cancelBtn").hidden = true;
  $("songMsg").textContent = "";
}

// Changes the form's labels to "Edit song" mode.
function enterEditMode() {
  $("formTitle").textContent = "Edit song";
  $("saveBtn").textContent = "Save changes";
  $("cancelBtn").hidden = false;
}

// Fills the form with a song's details so the user can change them.
function startEdit(s) {
  showTab("library"); // the form lives in the Library tab (works when editing from the Search tab too)
  editingId = s.id;
  $("fTitle").value = s.title; $("fArtist").value = s.artist; $("fAlbum").value = s.album;
  $("fGenre").value = s.genre; $("fFile").value = s.file_name;
  $("fAudio").value = "";
  $("audioHint").textContent = s.has_audio
    ? "This song has audio. Choose a new file to replace it."
    : DEFAULT_HINT;
  enterEditMode();
  $("fTitle").focus();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Uploads an audio file for a song. The raw file is sent as the request body.
async function uploadAudio(id, file) {
  const res = await fetch(`/api/songs/${id}/audio`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Audio upload failed.");
}

// Saves the form: adds a new song or updates the one being edited, then uploads the audio if one was chosen.
async function saveSong() {
  const body = {
    title: $("fTitle").value, artist: $("fArtist").value, album: $("fAlbum").value,
    genre: $("fGenre").value, file_name: $("fFile").value,
  };
  const file = $("fAudio").files[0];
  if (file && file.size > MAX_AUDIO_BYTES) {
    $("songMsg").textContent = "That file is larger than 100 MB.";
    return;
  }

  let songSaved = false;
  $("saveBtn").disabled = true; // prevents double clicks
  $("songMsg").textContent = file ? "Uploading audio…" : "";
  try {
    if (editingId) {
      await api(`/api/songs/${editingId}`, "PUT", body);
      songSaved = true;
    } else {
      const created = await api("/api/songs", "POST", body);
      songSaved = true;
      editingId = created.id; // so a failed upload can be retried without adding a duplicate
      enterEditMode();
    }
    if (file) {
      await uploadAudio(editingId, file);
      if (playingId === editingId) loadIntoPlayer(editingId, false); // pick up the replaced audio
    }
    resetForm();
  } catch (e) {
    // e.message can be "That song ... is already in your library." (the no-duplicates rule)
    $("songMsg").textContent = songSaved ? `Song saved, but ${e.message}` : e.message;
  } finally {
    $("saveBtn").disabled = false;
    refresh();
  }
}

// Asks for confirmation, then deletes a song.
async function removeSong(s) {
  if (!confirm(`Delete "${s.title}" by ${s.artist}?`)) return;
  try {
    await api(`/api/songs/${s.id}`, "DELETE");
    if (editingId === s.id) resetForm();
    if (playingId === s.id) closePlayer();
    refresh();
  }
  catch (e) { $("songMsg").textContent = e.message; }
}

// Choosing an audio file fills in the "File name" box automatically.
$("fAudio").onchange = () => {
  const f = $("fAudio").files[0];
  if (f) $("fFile").value = f.name;
};

$("saveBtn").onclick = saveSong;
$("cancelBtn").onclick = resetForm;
$("songForm").addEventListener("keydown", (e) => { if (e.key === "Enter") saveSong(); });

/* ---------- Search ---------- */

// Searches while typing, but waits 200 ms after the last key so the server is not flooded.
let timer;
$("search").oninput = () => { clearTimeout(timer); timer = setTimeout(refresh, 200); };
$("genreFilter").onchange = refresh;

/* ---------- Music player ---------- */

// Loads a song's audio into the player. "t=" makes the browser fetch it fresh after a replacement.
function loadIntoPlayer(id, autoplay) {
  const audio = $("audio");
  audio.src = `/api/songs/${id}/audio?t=${Date.now()}`;
  if (autoplay) audio.play().catch(() => {});
}

// Opens the player bar and starts playing a song.
function play(s) {
  playingId = s.id;
  $("nowTitle").textContent = s.title;
  $("nowArtist").textContent = s.artist;
  $("player").hidden = false;
  loadIntoPlayer(s.id, true);
  refresh(); // updates the button to say "Playing"
}

// Stops the music and hides the player bar.
function closePlayer() {
  const audio = $("audio");
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  $("player").hidden = true;
  playingId = null;
  if (!$("appView").hidden) refresh();
}
$("closePlayer").onclick = closePlayer;

/* ---------- Start ---------- */
// On page load, ask the server if the user is still logged in. If yes show the library, otherwise the login screen.
api("/api/me").then((u) => showApp(u.username)).catch(showAuth);
