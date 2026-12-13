# Personal Music Library (Web System) - Supabase version

A record system with a graphical interface that runs in your browser. Users sign up, log in, and manage their own songs (title, artist, album, genre, audio file) and playlists. Built with **Node.js + Supabase (PostgreSQL)**.

## Requirements

1. **Node.js 18 or newer** (check with `node --version`)
2. A free **Supabase project** (https://supabase.com)

## Set up Supabase

1. In Supabase, create a new project and remember the **database password** you choose.
2. Open the project and click **Connect** at the top. Copy the **Session pooler** connection string. It looks like:
   `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-xx.pooler.supabase.com:5432/postgres`
3. Replace `[YOUR-PASSWORD]` with your database password. (If the password has special characters like `@` or `#`, URL-encode them, e.g. `@` becomes `%40`.)

## Run it

1. Set the connection string. In PowerShell:
   ```powershell
   $env:DATABASE_URL="postgresql://postgres.abcdefgh:your-password@aws-0-xx.pooler.supabase.com:5432/postgres"
   ```
   On Mac/Linux: `export DATABASE_URL="..."`
2. In the project folder, install the package (only needed once):
   ```bash
   npm install
   ```
3. Start the server:
   ```bash
   node server.js
   ```
4. Open **http://localhost:3000**.

The tables are created automatically from `schema.sql` the first time you run it. You can also paste `schema.sql` into the Supabase **SQL Editor** and click Run. Your data appears under **Table Editor** in the dashboard.

## What you can do

- **Sign up**, log in, log out (passwords are stored as salted hashes)
- **Library tab:** add, edit and delete songs, upload audio, play songs in the player bar
- **Search and filter:** search by title, artist or album, and filter by genre
- **Sort:** by name, date added (newest first) or most played
- **Play counts:** each time a song starts playing, its count goes up (used by "Most played")
- **Playlists:** create and delete playlists, and add or remove songs. Every new account gets "Favorites", and "Recently Added" automatically shows songs from the last 7 days
- **No duplicates:** the same title by the same artist cannot be saved twice
- Each user only sees their own songs and playlists

## Database design

| Table | Purpose |
|---|---|
| `users` | One row per account (unique username, password hash) |
| `artists` | Each artist name stored once |
| `genres` | Each genre name stored once (the category of a song) |
| `songs` | One row per song, with `user_id`, `artist_id`, `genre_id` foreign keys and a `play_count`. `UNIQUE (user_id, title, artist_id)` blocks duplicates |
| `playlists` | One row per playlist, with a `user_id` foreign key. Names are unique for each user |
| `playlist_songs` | Links songs to playlists (`playlist_id`, `song_id`) |

## Files

| File | Job |
|---|---|
| `public/index.html` | The page structure (HTML only) |
| `public/style.css` | The design |
| `public/app.js` | What the page does in the browser |
| `server.js` | The web server: routes, logins, audio upload and streaming |
| `db.js` | The database: every SQL statement lives here, plus the Supabase connection |
| `schema.sql` | The database and table definitions |
| `package.json` | Lists the one package needed (`pg`) |
| `uploads/` | Uploaded audio files (created on first run) |

## Troubleshooting

- **"DATABASE_URL is not set"**: set the environment variable in the same terminal where you run `node server.js`.
- **"password authentication failed"**: the password in the connection string is wrong. You can reset it in Supabase under Project Settings > Database.
- **"getaddrinfo ENOTFOUND" or timeouts**: use the **Session pooler** string (not "Direct connection"), which works on every network.
- **Blank page**: `index.html`, `app.js` and `style.css` must be inside the `public` folder.

## Note

Login sessions are kept in memory, so everyone is logged out when the server restarts.

Uploaded audio files are still saved in the local `uploads/` folder, not in Supabase. Row Level Security is turned on for all tables so Supabase's public API cannot read them; only this server (which connects directly) can.