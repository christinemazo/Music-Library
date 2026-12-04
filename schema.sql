-- schema.sql (MySQL / MariaDB)
-- The table definitions for the Personal Music Library.
-- db.js runs this file every time the server starts. "IF NOT EXISTS" means the
-- database and tables are only created once and existing data is never erased.
-- You can also run this file yourself in MySQL Workbench or phpMyAdmin.
--
-- Layout (4 tables):
--   users   : one row per account
--   artists : each artist name is stored ONCE
--   genres  : each genre name is stored ONCE (this is the "category" of a song)
--   songs   : one row per song, pointing to its user, artist and genre by id

-- Create the database and switch to it.
-- (The name must match "database" in the settings at the top of db.js.)
CREATE DATABASE IF NOT EXISTS music_library
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE music_library;

-- USERS: the people who can log in.
-- The "_ci" collation means case-insensitive: "Ana" and "ana" count as the same name.
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,               -- unique number for each user
  username      VARCHAR(40)  NOT NULL UNIQUE,                 -- no two users can share a name
  password_hash VARCHAR(255) NOT NULL,                        -- the password is never stored, only its hash
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP  -- when the account was made
) ENGINE=InnoDB;

-- ARTISTS: a lookup table so the same artist name is not repeated on every song.
CREATE TABLE IF NOT EXISTS artists (
  id   INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(200) NOT NULL UNIQUE                           -- "Queen" and "queen" are the same artist
) ENGINE=InnoDB;

-- GENRES: a lookup table used to categorize songs (Pop, Rock, OPM, ...).
CREATE TABLE IF NOT EXISTS genres (
  id   INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE
) ENGINE=InnoDB;

-- SONGS: the main records of the system.
CREATE TABLE IF NOT EXISTS songs (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT NOT NULL,                                    -- the owner of the song
  artist_id  INT NOT NULL,                                    -- links to the artists table
  genre_id   INT NULL,                                        -- links to the genres table (NULL = no genre)
  title      VARCHAR(200) NOT NULL,
  album      VARCHAR(200) NOT NULL DEFAULT '',
  file_name  VARCHAR(255) NOT NULL DEFAULT '',                -- the original file name, for display
  audio_file VARCHAR(255) NOT NULL DEFAULT '',                -- the name the audio is saved under in the uploads folder
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- NO DUPLICATES: one user cannot save the same title by the same artist twice.
  UNIQUE KEY uq_song (user_id, title, artist_id),

  -- FOREIGN KEYS: every song must point to a real user, artist and genre.
  FOREIGN KEY (user_id)   REFERENCES users(id) ON DELETE CASCADE, -- deleting a user deletes their songs
  FOREIGN KEY (artist_id) REFERENCES artists(id),
  FOREIGN KEY (genre_id)  REFERENCES genres(id)
) ENGINE=InnoDB;
