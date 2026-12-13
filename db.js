// db.js - the database layer (Supabase = PostgreSQL).
// Every SQL statement of the music library lives in this file. server.js calls
// these functions and never writes SQL itself.
// It uses the "pg" package to talk to the Postgres database that Supabase gives you.
// Every function is async: it waits for the database to answer.

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

// ---------- Settings ----------
// Put your Supabase connection string in the DATABASE_URL environment variable.
// Get it in the Supabase dashboard: click "Connect" > "Connection string" > "Session pooler".
// It looks like: postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-0-xx.pooler.supabase.com:5432/postgres
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set. Copy your Supabase connection string into it (see README.md).");
  process.exit(1);
}

// A pool keeps a few connections open and reuses them, which is faster than reconnecting for every query.
// Supabase requires an encrypted (SSL) connection.
const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  max: 10,
});
// An idle connection can be dropped by the server; log it instead of crashing.
pool.on("error", (err) => console.error("Database connection error:", err.message));

// ---------- Set up tables ----------

// Creates the tables by running schema.sql. server.js calls this once before starting.
// (schema.sql only uses "IF NOT EXISTS", so existing data is never erased.)
async function init() {
  await pool.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
}

// ---------- Helper ----------

// Finds a row in a lookup table ("artists" or "genres") by name and returns its id.
// If the name is not there yet, it is added first. An empty name returns null.
// Names are compared ignoring upper/lower case ("Queen" = "queen").
// ("table" only ever comes from our own code below, never from the user.)
async function getOrCreateId(table, name) {
  if (!name) return null;
  const find = () => pool.query(`SELECT id FROM ${table} WHERE lower(name) = lower($1)`, [name]);

  let { rows } = await find();
  if (rows.length > 0) return rows[0].id;

  // ON CONFLICT DO NOTHING: if someone added the same name a moment ago, we do not fail.
  ({ rows } = await pool.query(
    `INSERT INTO ${table} (name) VALUES ($1) ON CONFLICT (lower(name)) DO NOTHING RETURNING id`,
    [name]
  ));
  if (rows.length > 0) return rows[0].id;

  ({ rows } = await find()); // we lost the race, so read the row the other request created
  return rows[0].id;
}

// The SELECT used whenever songs are shown. It joins the songs table with
// artists and genres so the screen receives readable names instead of id numbers.
const SONG_SELECT = `
  SELECT s.id, s.title, a.name AS artist, s.album,
         COALESCE(g.name, '') AS genre,
         s.file_name, s.created_at, s.play_count,
         s.audio_file <> '' AS has_audio
    FROM songs s
    JOIN artists a      ON a.id = s.artist_id
    LEFT JOIN genres g  ON g.id = s.genre_id`;
// (COALESCE: a song without a genre shows ''.  has_audio: true if an audio file was uploaded, otherwise false.)

// ---------- Users ----------

// Looks up a user by username (used by login and sign up). Returns the whole row, or undefined.
// Case-insensitive, like before: "Ana" and "ana" are the same account.
async function findUserByName(username) {
  const { rows } = await pool.query("SELECT * FROM users WHERE lower(username) = lower($1)", [username]);
  return rows[0];
}

// Looks up a user by id. Only returns safe fields, never the password hash.
async function findUserById(id) {
  const { rows } = await pool.query("SELECT id, username FROM users WHERE id = $1", [id]);
  return rows[0];
}

// Adds a new account and returns its new id.
async function createUser(username, passwordHash) {
  const { rows } = await pool.query(
    "INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id",
    [username, passwordHash]
  );
  return rows[0].id;
}

// All accounts with how many songs each has. Never returns passwords.
async function listUsers() {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.created_at, COUNT(s.id)::int AS songs
       FROM users u LEFT JOIN songs s ON s.user_id = u.id
      GROUP BY u.id, u.username, u.created_at
      ORDER BY u.id`
  );
  return rows;
}

// ---------- Songs (every function only touches ONE user's songs) ----------

// Returns this user's songs, A-Z by title, plus the list of genres they use.
// "search" matches title, artist or album. "genre" ('' = all) filters by category.
async function listSongs(userId, search, genre) {
  const q = `%${search}%`; // the % signs mean "contains" in a LIKE search
  const { rows: songs } = await pool.query(
    `${SONG_SELECT}
      WHERE s.user_id = $1
        AND (s.title ILIKE $2 OR a.name ILIKE $2 OR s.album ILIKE $2)
        AND ($3::text = '' OR g.name = $3::text)
      ORDER BY s.title, a.name`,
    [userId, q, genre]
  );
  // (ILIKE = LIKE that ignores upper/lower case.)

  // The genres this user actually has, for the filter dropdown.
  const { rows: genreRows } = await pool.query(
    `SELECT DISTINCT g.name
       FROM songs s JOIN genres g ON g.id = s.genre_id
      WHERE s.user_id = $1
      ORDER BY g.name`,
    [userId]
  );

  return { songs, genres: genreRows.map((row) => row.name) };
}

// Adds a song and returns its new id.
// Throws an error with code "23505" if this user already has the same title + artist.
async function addSong(userId, s) {
  const artistId = await getOrCreateId("artists", s.artist);
  const genreId = await getOrCreateId("genres", s.genre);
  const { rows } = await pool.query(
    `INSERT INTO songs (user_id, artist_id, genre_id, title, album, file_name)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, artistId, genreId, s.title, s.album, s.file_name]
  );
  return rows[0].id;
}

// Changes a song's details. Returns true if the song was found.
// Also throws "23505" if the new title + artist would duplicate another song.
async function updateSong(userId, songId, s) {
  const artistId = await getOrCreateId("artists", s.artist);
  const genreId = await getOrCreateId("genres", s.genre);
  const result = await pool.query(
    `UPDATE songs
        SET artist_id = $1, genre_id = $2, title = $3, album = $4, file_name = $5
      WHERE id = $6 AND user_id = $7`,
    [artistId, genreId, s.title, s.album, s.file_name, songId, userId]
  );
  return result.rowCount > 0;
}

// Returns the stored audio file name ("" if none), or undefined if the song is not found.
async function getAudioFile(userId, songId) {
  const { rows } = await pool.query("SELECT audio_file FROM songs WHERE id = $1 AND user_id = $2", [songId, userId]);
  return rows.length ? rows[0].audio_file : undefined;
}

// Remembers which uploaded file belongs to a song.
async function setAudioFile(userId, songId, storedName) {
  await pool.query("UPDATE songs SET audio_file = $1 WHERE id = $2 AND user_id = $3", [storedName, songId, userId]);
}

// Adds 1 to a song's play count.
async function countPlay(userId, songId) {
  await pool.query("UPDATE songs SET play_count = play_count + 1 WHERE id = $1 AND user_id = $2", [songId, userId]);
}

// Deletes a song. Returns { deleted, audioFile } so server.js can also remove the audio file from disk.
async function deleteSong(userId, songId) {
  const audioFile = await getAudioFile(userId, songId);
  const result = await pool.query("DELETE FROM songs WHERE id = $1 AND user_id = $2", [songId, userId]);
  return { deleted: result.rowCount > 0, audioFile: audioFile || "" };
}

// ---------- Playlists ----------

// This user's playlists, each with the ids of its songs.
async function listPlaylists(userId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.name,
            COALESCE(array_agg(ps.song_id) FILTER (WHERE ps.song_id IS NOT NULL), '{}') AS song_ids
       FROM playlists p LEFT JOIN playlist_songs ps ON ps.playlist_id = p.id
      WHERE p.user_id = $1
      GROUP BY p.id, p.name
      ORDER BY p.id`,
    [userId]
  );
  return rows;
}

// Throws "23505" if this user already has a playlist with that name.
async function createPlaylist(userId, name) {
  const { rows } = await pool.query("INSERT INTO playlists (user_id, name) VALUES ($1, $2) RETURNING id", [userId, name]);
  return rows[0].id;
}

async function deletePlaylist(userId, playlistId) {
  await pool.query("DELETE FROM playlists WHERE id = $1 AND user_id = $2", [playlistId, userId]);
}

// Only works if both the playlist and the song belong to this user.
async function addToPlaylist(userId, playlistId, songId) {
  await pool.query(
    `INSERT INTO playlist_songs (playlist_id, song_id)
     SELECT p.id, s.id FROM playlists p JOIN songs s ON s.user_id = p.user_id
      WHERE p.id = $1 AND s.id = $2 AND p.user_id = $3
     ON CONFLICT DO NOTHING`,
    [playlistId, songId, userId]
  );
}

async function removeFromPlaylist(userId, playlistId, songId) {
  await pool.query(
    `DELETE FROM playlist_songs
      WHERE playlist_id = $1 AND song_id = $2
        AND playlist_id IN (SELECT id FROM playlists WHERE user_id = $3)`,
    [playlistId, songId, userId]
  );
}

module.exports = {
  listPlaylists,
  createPlaylist,
  deletePlaylist,
  addToPlaylist,
  removeFromPlaylist,
  init,
  findUserByName,
  findUserById,
  createUser,
  listUsers,
  listSongs,
  addSong,
  updateSong,
  getAudioFile,
  setAudioFile,
  deleteSong,
  countPlay,
};