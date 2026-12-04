# Personal Music Library (Web System) - MySQL version

A record system with a graphical interface that runs in your browser. Users sign up, log in, and manage their own songs (title, artist, album, genre, audio file). Built with **Node.js + MySQL**.

## Requirements

1. **Node.js 18 or newer** (check with `node --version`)
2. **MySQL or MariaDB running** (for example XAMPP's MySQL, or MySQL Server from MySQL Installer)

You do **not** need Apache or phpMyAdmin to run the project. Only MySQL must be running.

## Run it

1. Start MySQL (in XAMPP: click **Start** next to MySQL until it turns green).
2. Open `db.js` and check the settings at the top. The defaults are user `root` with an empty password (XAMPP). If your MySQL has a password, put it in `db.js`, or set it in PowerShell first:
   ```powershell
   $env:DB_PASSWORD="your-password"
   ```
3. In the project folder, install the one package (only needed once):
   ```bash
   npm install
   ```
4. Start the server:
   ```bash
   node server.js
   ```
5. Open **http://localhost:3000**.

The database `music_library` and its tables are created automatically from `schema.sql` the first time you run it. You can also run `schema.sql` yourself in MySQL Workbench or phpMyAdmin.

## What you can do

- **Sign up**, log in, log out (passwords are stored as salted hashes)
- **Library tab:** add, edit and delete songs, upload audio, play songs in the player bar
- **Search tab:** search by title, artist or album, and filter by genre
- **Report tab:** all songs sorted A-Z by title and grouped by genre, with a Print button
- **No duplicates:** the same title by the same artist cannot be saved twice
- Each user only sees their own songs

## Database design

| Table | Purpose |
|---|---|
| `users` | One row per account (unique username, password hash) |
| `artists` | Each artist name stored once |
| `genres` | Each genre name stored once (the category of a song) |
| `songs` | One row per song, with `user_id`, `artist_id`, `genre_id` foreign keys. `UNIQUE (user_id, title, artist_id)` blocks duplicates |

## Files

| File | Job |
|---|---|
| `public/index.html` | The page structure (HTML only) |
| `public/style.css` | The design |
| `public/app.js` | What the page does in the browser |
| `server.js` | The web server: routes, logins, audio upload and streaming |
| `db.js` | The database: every SQL statement lives here, plus the MySQL settings |
| `schema.sql` | The database and table definitions |
| `package.json` | Lists the one package needed (`mysql2`) |
| `uploads/` | Uploaded audio files (created on first run) |

## Troubleshooting

- **"Could not connect to MySQL: connect ECONNREFUSED"**: MySQL is not running. Start it in XAMPP.
- **"Access denied for user 'root'"**: the password in `db.js` is wrong.
- **Two MySQLs installed (XAMPP and MySQL Server)**: both want port 3306. Stop one of them.
- **Blank page**: `index.html`, `app.js` and `style.css` must be inside the `public` folder.

## Note

Login sessions are kept in memory, so everyone is logged out when the server restarts.
