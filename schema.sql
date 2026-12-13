-- schema.sql (Supabase / PostgreSQL)
-- The table definitions for the Personal Music Library.
-- db.js runs this file every time the server starts. "IF NOT EXISTS" means the
-- tables are only created once and existing data is never erased.
--
-- Layout (6 tables):
--   users   : one row per account
--   artists : each artist name is stored ONCE
--   genres  : each genre name is stored ONCE (this is the "category" of a song)
--   songs   : one row per song, pointing to its user, artist and genre by id
--   playlists      : one row per playlist, owned by a user
--   playlist_songs : one row per song inside a playlist
--

-- USERS: the people who can log in.
CREATE TABLE IF NOT EXISTS users (
  id            INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,   -- unique number for each user
  username      VARCHAR(40)  NOT NULL,
  password_hash VARCHAR(255) NOT NULL,                          -- the password is never stored, only its hash
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()             -- when the account was made
);
-- no two users can share a name, ignoring upper/lower case
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username ON users (lower(username));

-- ARTISTS: a lookup table so the same artist name is not repeated on every song.
CREATE TABLE IF NOT EXISTS artists (
  id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name VARCHAR(200) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_artists_name ON artists (lower(name));  -- "Queen" and "queen" are the same artist

-- GENRES: a lookup table used to categorize songs (Pop, Rock, OPM, ...).
CREATE TABLE IF NOT EXISTS genres (
  id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name VARCHAR(50) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_genres_name ON genres (lower(name));

-- SONGS: the main records of the system.
CREATE TABLE IF NOT EXISTS songs (
  id         INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- the owner; deleting a user deletes their songs
  artist_id  INT NOT NULL REFERENCES artists(id),                  -- links to the artists table
  genre_id   INT NULL     REFERENCES genres(id),                   -- links to the genres table (NULL = no genre)
  title      VARCHAR(200) NOT NULL,
  album      VARCHAR(200) NOT NULL DEFAULT '',
  file_name  VARCHAR(255) NOT NULL DEFAULT '',                     -- the original file name, for display
  audio_file VARCHAR(255) NOT NULL DEFAULT '',                     -- the name the audio is saved under in the uploads folder
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
-- How many times each song was played (also adds the column to an existing table).
ALTER TABLE songs ADD COLUMN IF NOT EXISTS play_count INT NOT NULL DEFAULT 0;

-- NO DUPLICATES: one user cannot save the same title by the same artist twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_song ON songs (user_id, lower(title), artist_id);
-- Indexes make searching by artist or genre faster.
CREATE INDEX IF NOT EXISTS idx_songs_artist ON songs (artist_id);
CREATE INDEX IF NOT EXISTS idx_songs_genre  ON songs (genre_id);

-- PLAYLISTS: each belongs to one user. playlist_songs says which songs are in it.
CREATE TABLE IF NOT EXISTS playlists (
  id      INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name    VARCHAR(100) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_playlists ON playlists (user_id, lower(name));
-- One row for each song inside a playlist.
CREATE TABLE IF NOT EXISTS playlist_songs (
  playlist_id INT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  song_id     INT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  PRIMARY KEY (playlist_id, song_id)
);
ALTER TABLE playlists      ENABLE ROW LEVEL SECURITY;
ALTER TABLE playlist_songs ENABLE ROW LEVEL SECURITY;

-- SECURITY (Supabase): every table in the "public" schema is reachable through
-- Supabase's public web API. Turning on Row Level Security with NO policies blocks
-- that API completely. Our server.js connects directly as the database owner,
-- which is not affected, so the app keeps working and your data stays private.
ALTER TABLE users   ENABLE ROW LEVEL SECURITY;
ALTER TABLE artists ENABLE ROW LEVEL SECURITY;
ALTER TABLE genres  ENABLE ROW LEVEL SECURITY;
ALTER TABLE songs   ENABLE ROW LEVEL SECURITY;