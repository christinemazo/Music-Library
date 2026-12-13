// app.js - what the page does in the browser. It asks server.js for data and draws it.

// Shortcut: $("name") finds the element with that id.
const $ = (id) => document.getElementById(id);
let tab = "library";  // "library", "playlists" (the list) or "playlist" (one of them)
let playlists = [];   // [{ id, name, song_ids }]
let playlistId = null; // the playlist being viewed
let shown = [];       // songs in the table right now
let queue = [];       // songs the player goes through
let userName = "";      // the logged-in user, for the page title
let editingId = null; // id of the song being edited (null = adding a new one)
let playingId = null; // id of the song in the player

// Sends a request to the server. Throws the server's error message if it fails.
async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong."), { status: res.status });
  return data;
}
// Builds the request options for sending JSON data.
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/* ---------- Login ---------- */

// Shows the login screen and hides the app.
function showAuth() { $("authView").hidden = false; $("appView").hidden = true; }

// Shows the app after login and opens the Library.
function showApp(username) {
  userName = username;
  $("authView").hidden = true;
  $("appView").hidden = false;
  showTab("library");
}

// The checkbox switches the password between hidden and visible.
$("showPass").onchange = () =>
  ($("password").type = $("confirm").type = $("showPass").checked ? "text" : "password");

// One form, two views: Log in or Sign up.
let signingUp = false;
function setAuthMode(signUp) {
  signingUp = signUp;
  $("authForm").reset();
  $("password").type = $("confirm").type = "password";
  $("authMsg").textContent = "";
  $("confirmLabel").hidden = !signUp;
  $("authTitle").textContent = $("authBtn").textContent = signUp ? "Sign up" : "Log in";
  $("authHint").textContent = signUp ? "Already have an account?" : "New here?";
  $("switchBtn").textContent = signUp ? "Log in" : "Sign up";
}
$("switchBtn").onclick = () => setAuthMode(!signingUp);

$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  if (signingUp && $("password").value !== $("confirm").value) {
    $("authMsg").textContent = "Passwords do not match.";
    return;
  }
  try {
    const user = await api(`/api/${signingUp ? "register" : "login"}`, json("POST", { username: $("username").value, password: $("password").value }));
    setAuthMode(false); // clear the form for next time
    showApp(user.username);
  } catch (err) { $("authMsg").textContent = err.message; }
};

$("logoutBtn").onclick = async () => {
  await api("/api/logout", { method: "POST" });
  closePlayer(); closeForm(); playlists = []; showAuth();
};

/* ---------- Pages and song list ---------- */

// Switches pages: highlights the sidebar button and shows the right parts.
function showTab(name) {
  tab = name;
  document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === (name === "playlist" ? "playlists" : name)));
  $("search").value = $("genreFilter").value = ""; // each page starts unfiltered
  $("addBtn").hidden = name !== "library"; // songs can only be added in the Library
  $("playlistPage").hidden = name !== "playlists";
  $("songPage").hidden = name === "playlists";
  closeForm();
  refresh();
}
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));

// How to order the songs for each choice in the "Sort" dropdown.
const SORTS = {
  name: (a, b) => a.title.localeCompare(b.title),
  date: (a, b) => new Date(b.created_at) - new Date(a.created_at),
  plays: (a, b) => b.play_count - a.play_count || a.title.localeCompare(b.title),
};
// Redraw when the sort choice changes.
$("sortBy").onchange = () => refresh();

// Gets the songs, sorts them and draws the table.
async function refresh() {
  const q = $("search").value;
  const genre = $("genreFilter").value;
  try {
    const data = await api(`/api/songs?q=${encodeURIComponent(q)}&genre=${encodeURIComponent(genre)}`);

    // Fill the genre dropdown and keep the current choice.
    const selected = $("genreFilter").value;
    $("genreFilter").replaceChildren(new Option("All genres", ""), ...data.genres.map((g) => new Option(g, g)));
    $("genreFilter").value = data.genres.includes(selected) ? selected : "";

    data.songs.sort(SORTS[$("sortBy").value]);

    playlists = await api("/api/playlists");
    // "Recently Added" is automatic: songs added in the last 7 days.
    const week = 7 * 24 * 60 * 60 * 1000;
    const recent = { id: "recent", name: "Recently Added",
      song_ids: data.songs.filter((s) => Date.now() - new Date(s.created_at) < week).map((s) => s.id) };
    const all = [recent, ...playlists];

    const current = tab === "playlist" ? all.find((p) => p.id === playlistId) : null;
    shown = current ? data.songs.filter((s) => current.song_ids.includes(s.id)) : data.songs;

    $("playlists").replaceChildren(...all.map(makePlaylist));
    $("pageTitle").textContent = current ? current.name
      : tab === "playlists" ? "Playlists" : `${userName}’s Library`;
    $("deletePlaylist").hidden = !current || current === recent || current.name === "Favorites";
    $("songRows").replaceChildren(...shown.map(makeRow));
    $("empty").hidden = shown.length > 0;
    $("empty").textContent = q || genre ? "No songs match your search."
      : current ? "No songs here yet. In Library, use “Add to playlist” on a song." : "No songs yet. Click “+ Add song”.";
  } catch (err) {
    if (err.status === 401) return showAuth();
    $("empty").hidden = false; // show the problem instead of failing silently
    $("empty").textContent = `Could not load: ${err.message}`;
  }
}

// Small helper that creates a button with a click action.
function makeButton(text, onClick) {
  return Object.assign(document.createElement("button"), { textContent: text, onclick: onClick });
}

// Builds one row of the Playlists page: picture, name, number of songs.
function makePlaylist(p) {
  const row = makeButton("", () => { playlistId = p.id; showTab("playlist"); });
  row.className = "playlist";
  const tile = document.createElement("span");
  tile.className = "tile";
  tile.textContent = p.id === "recent" ? "◷" : p.name === "Favorites" ? "♥" : "♪";
  const name = document.createElement("span");
  const count = document.createElement("small");
  count.textContent = `${p.song_ids.length} ${p.song_ids.length === 1 ? "song" : "songs"}`;
  name.append(p.name, count);
  row.append(tile, name, "›");
  return row;
}

// Builds one table row. textContent keeps song names safe from HTML injection.
function makeRow(s) {
  const tr = document.createElement("tr");
  // Play button (starts a new queue), or "No audio" if nothing was uploaded.
  const play = s.has_audio ? makeButton("▶", () => { queue = shown; played.clear(); playSong(s); }) : "No audio";
  if (s.has_audio) play.ariaLabel = `Play ${s.title}`;
  // Inside your own playlist show "Remove", otherwise Edit, Delete and Add to playlist.
  const actions = document.createElement("span");
  if (tab === "playlist" && playlistId !== "recent") {
    actions.append(makeButton("Remove", () => changePlaylist(`/api/playlists/${playlistId}/songs/${s.id}`, "DELETE")));
  } else {
    const add = document.createElement("select");
    add.ariaLabel = "Add to playlist";
    add.add(new Option("Add to playlist…", ""));
    playlists.forEach((p) => add.add(new Option(p.name, p.id)));
    add.onchange = () => changePlaylist(`/api/playlists/${add.value}/songs/${s.id}`, "PUT");
    actions.append(makeButton("Edit", () => openForm(s)), " ", makeButton("Delete", () => removeSong(s)), " ", add);
  }
  // Put each value into its own table cell.
  const added = new Date(s.created_at).toLocaleDateString();
  [play, s.title, s.artist, s.album, s.genre, added, actions].forEach((value) => tr.insertCell().append(value));
  return tr;
}

/* ---------- Playlists ---------- */

// Sends one playlist change to the server, then redraws the page.
async function changePlaylist(url, method, body) {
  try {
    await api(url, body ? json(method, body) : { method });
  } catch (err) { alert(err.message); }
  refresh();
}

// Ask for a name, then create the playlist.
$("newPlaylist").onclick = () => {
  const name = prompt("Playlist name:");
  if (name && name.trim()) changePlaylist("/api/playlists", "POST", { name });
};

// Confirm first, then delete the playlist being viewed.
$("deletePlaylist").onclick = () => {
  if (!confirm("Delete this playlist? The songs stay in your library.")) return;
  const id = playlistId;
  showTab("playlists");
  changePlaylist(`/api/playlists/${id}`, "DELETE");
};

/* ---------- Add, edit, delete ---------- */

// Opens the form. With a song it edits that song, without one it adds a new song.
function openForm(song) {
  $("songForm").reset();
  $("songForm").dataset.fileName = song ? song.file_name : "";
  editingId = song ? song.id : null;
  $("formTitle").textContent = song ? "Edit song" : "Add a song";
  $("songMsg").textContent = "";
  // The heading and text fields are for editing only; adding just needs the audio file.
  $("formTitle").hidden = !song;
  ["Title", "Artist", "Album", "Genre"].forEach((name) => {
    const input = $(`f${name}`);
    input.value = song ? song[name.toLowerCase()] : "";
    input.parentElement.hidden = !song;
  });
  $("songForm").hidden = false;
  $(song ? "fTitle" : "fAudio").focus();
}

// Hides the form and forgets which song was being edited.
function closeForm() { editingId = null; $("songForm").hidden = true; }

// "+ Add song" opens an empty form, "Cancel" closes it.
$("addBtn").onclick = () => openForm();
$("cancelBtn").onclick = closeForm;

// Choosing an audio file copies its name into Title (never over a title you typed).
let autoTitle = "";
$("fAudio").onchange = () => {
  const file = $("fAudio").files[0];
  if (!file || ($("fTitle").value && $("fTitle").value !== autoTitle)) return;
  autoTitle = file.name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
  $("fTitle").value = autoTitle;
};

// Saves the song, then uploads the audio file if one was chosen.
$("songForm").onsubmit = async (e) => {
  e.preventDefault();
  const file = $("fAudio").files[0];
  const old = editingId;
  if (!old && !file) { $("songMsg").textContent = "Choose an audio file first."; return; }
  $("saveBtn").disabled = true; // prevents saving twice
  $("songMsg").textContent = "";
  try {
    const body = {
      title: $("fTitle").value, artist: $("fArtist").value,
      album: $("fAlbum").value, genre: $("fGenre").value,
      file_name: file ? file.name : $("songForm").dataset.fileName || "",
    };
    const saved = await api(old ? `/api/songs/${old}` : "/api/songs", json(old ? "PUT" : "POST", body));
    editingId = saved.id; // if the upload fails, saving again will not add a duplicate
    if (file) {
      await api(`/api/songs/${saved.id}/audio`, {
        method: "PUT", headers: { "X-File-Name": encodeURIComponent(file.name) }, body: file,
      });
    }
    closeForm();
  } catch (err) { $("songMsg").textContent = err.message; }
  $("saveBtn").disabled = false;
  refresh();
};

// Deletes a song after the user confirms.
async function removeSong(s) {
  if (!confirm(`Delete "${s.title}" by ${s.artist}?`)) return;
  try {
    await api(`/api/songs/${s.id}`, { method: "DELETE" });
    if (editingId === s.id) closeForm();
    if (playingId === s.id) closePlayer();
    refresh();
  } catch (err) { alert(err.message); }
}

/* ---------- Search and player ---------- */

let timer; // wait 200 ms after typing before searching
$("search").oninput = () => { clearTimeout(timer); timer = setTimeout(refresh, 200); };
$("genreFilter").onchange = refresh;

// Loads a song into the player and starts it.
function playSong(s) {
  playingId = s.id;
  played.add(s.id);
  $("nowTitle").textContent = s.artist === "Unknown Artist" ? s.title : `${s.title} – ${s.artist}`;
  $("player").hidden = false;
  $("audio").src = `/api/songs/${s.id}/audio?t=${Date.now()}`;
  // Count the play only if the song really starts.
  $("audio").play()
    .then(() => api(`/api/songs/${s.id}/play`, { method: "POST" }))
    .then(refresh)
    .catch(() => {});
}

// When a song will not play, ask the server why and say so on screen.
$("audio").onerror = async () => {
  const res = await fetch($("audio").src, { headers: { Range: "bytes=0-0" } });
  if (res.status === 401) { closePlayer(); return showAuth(); } // server restarted: log in again
  $("nowTitle").textContent = res.ok
    ? "This browser cannot play this file format. Upload an MP3."
    : "Audio file not found in the uploads folder. Click Edit and upload it again.";
};

// ---------- Play mode: one button, like a phone music player ----------
// Each click switches: repeat all -> shuffle -> repeat one.
// Draws the icons used by the play mode button.
const svg = (paths) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const REPEAT = '<path d="M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3"/>';
const MODES = {
  all: { label: "Repeat all", icon: svg(REPEAT), next: "shuffle" },
  shuffle: { label: "Shuffle", icon: svg('<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>'), next: "one" },
  one: { label: "Repeat one", icon: svg(REPEAT + '<path d="M11 10h1.5v5"/>'), next: "all" },
};
let mode = "all";
const played = new Set(); // ids already played, so shuffle does not repeat them

// Applies the chosen play mode and updates the button.
function setMode(name) {
  mode = name;
  played.clear();
  played.add(playingId);
  $("audio").loop = mode === "one"; // the browser repeats the song by itself
  $("modeBtn").innerHTML = MODES[mode].icon;
  $("modeBtn").title = $("modeBtn").ariaLabel = MODES[mode].label;
}
$("modeBtn").onclick = () => setMode(MODES[mode].next);
setMode(mode);

// ---------- Previous and next ----------
// Songs that have audio, from the list being played.
const playable = () => queue.filter((s) => s.has_audio);

function playNext() {
  const songs = playable();
  let next;
  if (mode === "shuffle") {
    let left = songs.filter((s) => !played.has(s.id));
    if (!left.length) { // every song has played: start a new round
      played.clear();
      left = songs.length > 1 ? songs.filter((s) => s.id !== playingId) : songs;
    }
    next = left[Math.floor(Math.random() * left.length)];
  } else { // in order; after the last song, go back to the first
    next = songs[(songs.findIndex((s) => s.id === playingId) + 1) % songs.length];
  }
  if (next) playSong(next);
}

function playPrevious() {
  const songs = playable();
  const i = songs.findIndex((s) => s.id === playingId);
  let previous = songs.at(i > 0 ? i - 1 : -1); // before the first song comes the last
  if (mode === "shuffle") { // go back through the songs already played
    const ids = [...played];
    const id = ids[ids.indexOf(playingId) - 1];
    previous = songs.find((s) => s.id === id) || songs[i]; // nothing earlier: restart this song
  }
  if (previous) playSong(previous);
}

$("prevBtn").innerHTML = svg('<path d="M19 4L8 12l11 8zM5 4v16"/>');
$("nextBtn").innerHTML = svg('<path d="M5 4l11 8-11 8zM19 4v16"/>');
$("prevBtn").onclick = playPrevious;

// Our own play/pause button, placed between Previous and Next.
function showPlayState() {
  const paused = $("audio").paused;
  $("playBtn").innerHTML = svg(paused ? '<path d="M7 4l13 8-13 8z"/>' : '<path d="M8 5v14M16 5v14"/>');
  $("playBtn").title = $("playBtn").ariaLabel = paused ? "Play" : "Pause";
}
$("playBtn").onclick = () => ($("audio").paused ? $("audio").play() : $("audio").pause());
$("audio").onplay = $("audio").onpause = showPlayState;
showPlayState();
$("nextBtn").onclick = playNext;
// When a song ends, play the next one. ("Repeat one" never gets here.)
$("audio").onended = playNext;

// Stops the music and hides the player.
function closePlayer() {
  $("audio").pause();
  $("audio").removeAttribute("src");
  $("player").hidden = true;
  playingId = null;
}
$("closePlayer").onclick = closePlayer;

// ---------- Light / dark mode ----------
// The choice is saved in the browser, so it stays after a refresh.
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("theme", theme);
  $("themeBtn").textContent = theme === "light" ? "☾ Dark mode" : "☀ Light mode";
}
$("themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
setTheme(localStorage.getItem("theme") || "dark");

// On page load: stay logged in if the session is still valid.
api("/api/me").then((u) => showApp(u.username)).catch(showAuth);