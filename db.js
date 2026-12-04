// db.js - the database layer (MySQL).
// Every SQL statement of the music library lives in this file. server.js calls
// these functions and never writes SQL itself.
// It uses the "mysql2" package to talk to a MySQL (or MariaDB) server.
// Every function is async: it waits for the database to answer.

const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

// ---------- Settings: change these to match YOUR MySQL ----------
const settings = {
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",   // XAMPP has no password by default; MySQL Installer asks you to set one
  database: "music_library",                 // must match the name in schema.sql
};

// A pool keeps a few connections open and reuses them, which is faster than reconnecting for every query.
const pool = mysql.createPool({ ...settings, waitForConnections: true, connectionLimit: 10 });

// ---------- Set up tables ----------

// Creates the database and tables by running schema.sql. server.js calls this once before starting.
async function init() {
  // multipleStatements lets one call run the whole schema.sql file.
  // No "database" here because the database may not exist yet.
  const { database, ...serverSettings } = settings;
  const conn = await mysql.createConnection({ ...serverSettings, multipleStatements: true });
  try {
    await conn.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
  } finally {
    await conn.end();
  }
}

// ---------- Helper ----------

// Finds a row in a lookup table ("artists" or "genres") by name and returns its id.
// If the name is not there yet, it is added first. An empty name returns null.
// ("table" only ever comes from our own code below, never from the user.)
async function getOrCreateId(table, name) {
  if (!name) return null;
  const [rows] = await pool.execute(`SELECT id FROM ${table} WHERE name = ?`, [name]);
  if (rows.length > 0) return rows[0].id;
  const [result] = await pool.execute(`INSERT INTO ${table} (name) VALUES (?)`, [name]);
  return result.insertId;
}

// The SELECT used whenever songs are shown. It joins the songs table with
// artists and genres so the screen receives readable names instead of id numbers.
const SONG_SELECT = `
  SELECT s.id, s.title, a.name AS artist, s.album,
         COALESCE(g.name, '') AS genre,
         s.file_name,
         s.audio_file <> '' AS has_audio
    FROM songs s
    JOIN artists a      ON a.id = s.artist_id
    LEFT JOIN genres g  ON g.id = s.genre_id`;
// (COALESCE: a song without a genre shows ''.  has_audio: 1 if an audio file was uploaded, otherwise 0.)

// ---------- Users ----------

// Looks up a user by username (used by login and sign up). Returns the whole row, or undefined.
async function findUserByName(username) {
  const [rows] = await pool.execute("SELECT * FROM users WHERE username = ?", [username]);
  return rows[0];
}

// Looks up a user by id. Only returns safe fields, never the password hash.
async function findUserById(id) {
  const [rows] = await pool.execute("SELECT id, username FROM users WHERE id = ?", [id]);
  return rows[0];
}

// Adds a new account and returns its new id.
async function createUser(username, passwordHash) {
  const [result] = await pool.execute(
    "INSERT INTO users (username, password_hash) VALUES (?, ?)",
    [username, passwordHash]
  );
  return result.insertId;
}

// All accounts with how many songs each has. Never returns passwords.
async function listUsers() {
  const [rows] = await pool.execute(
    `SELECT u.id, u.username, u.created_at, COUNT(s.id) AS songs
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
  const [songs] = await pool.execute(
    `${SONG_SELECT}
      WHERE s.user_id = ?
        AND (s.title LIKE ? OR a.name LIKE ? OR s.album LIKE ?)
        AND (? = '' OR g.name = ?)
      ORDER BY s.title, a.name`,
    [userId, q, q, q, genre, genre]
  );

  // The genres this user actually has, for the filter dropdown.
  const [genreRows] = await pool.execute(
    `SELECT DISTINCT g.name
       FROM songs s JOIN genres g ON g.id = s.genre_id
      WHERE s.user_id = ?
      ORDER BY g.name`,
    [userId]
  );

  return { songs, genres: genreRows.map((row) => row.name) };
}

// Report: every song A-Z by title, grouped by genre (songs with no genre go last).
async function listReport(userId) {
  const [rows] = await pool.execute(
    `${SONG_SELECT}
      WHERE s.user_id = ?
      ORDER BY g.name IS NULL, g.name, s.title`,
    [userId]
  );
  return rows;
}

// Adds a song and returns its new id.
// Throws an error with code "ER_DUP_ENTRY" if this user already has the same title + artist.
async function addSong(userId, s) {
  const artistId = await getOrCreateId("artists", s.artist);
  const genreId = await getOrCreateId("genres", s.genre);
  const [result] = await pool.execute(
    "INSERT INTO songs (user_id, artist_id, genre_id, title, album, file_name) VALUES (?, ?, ?, ?, ?, ?)",
    [userId, artistId, genreId, s.title, s.album, s.file_name]
  );
  return result.insertId;
}

// Changes a song's details. Returns true if the song was found.
// Also throws "ER_DUP_ENTRY" if the new title + artist would duplicate another song.
async function updateSong(userId, songId, s) {
  const artistId = await getOrCreateId("artists", s.artist);
  const genreId = await getOrCreateId("genres", s.genre);
  const [result] = await pool.execute(
    `UPDATE songs
        SET artist_id = ?, genre_id = ?, title = ?, album = ?, file_name = ?
      WHERE id = ? AND user_id = ?`,
    [artistId, genreId, s.title, s.album, s.file_name, songId, userId]
  );
  return result.affectedRows > 0;
}

// Returns the stored audio file name ("" if none), or undefined if the song is not found.
async function getAudioFile(userId, songId) {
  const [rows] = await pool.execute("SELECT audio_file FROM songs WHERE id = ? AND user_id = ?", [songId, userId]);
  return rows.length ? rows[0].audio_file : undefined;
}

// Remembers which uploaded file belongs to a song.
async function setAudioFile(userId, songId, storedName) {
  await pool.execute("UPDATE songs SET audio_file = ? WHERE id = ? AND user_id = ?", [storedName, songId, userId]);
}

// Deletes a song. Returns { deleted, audioFile } so server.js can also remove the audio file from disk.
async function deleteSong(userId, songId) {
  const audioFile = await getAudioFile(userId, songId);
  const [result] = await pool.execute("DELETE FROM songs WHERE id = ? AND user_id = ?", [songId, userId]);
  return { deleted: result.affectedRows > 0, audioFile: audioFile || "" };
}

module.exports = {
  init,
  findUserByName,
  findUserById,
  createUser,
  listUsers,
  listSongs,
  listReport,
  addSong,
  updateSong,
  getAudioFile,
  setAudioFile,
  deleteSong,
};
