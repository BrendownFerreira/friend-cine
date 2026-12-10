<div align="center">

# 🎬 Friend Cine

**Self-hosted watch party for your own movies, series and anime.**
Everyone watches on their own screen, with play, pause and seek kept in sync, and a chat in every room.

[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/node-%3E%3D24-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![SvelteKit](https://img.shields.io/badge/SvelteKit-FF3E00?logo=svelte&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-000000?logo=fastify&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?logo=prisma&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-007808?logo=ffmpeg&logoColor=white)

[Features](#features) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Configuration](#configuration) · [Development](#development)

<img src="docs/screenshots/home.webp" alt="Friend Cine home screen: featured title, open rooms and title rails" width="900">

</div>

---

Friend Cine turns the videos on your computer into a private streaming service for you and your friends. Install it, drop your files in, share the address, and start a room: everybody's player stays on the same frame, whoever falls behind is gently caught up, and the room waits when someone is buffering.

No accounts, no cloud, no subscription. Your files never leave your machine. The interface is in Brazilian Portuguese.

## Features

- **A real streaming-style catalog.** Movies, series, anime and other videos, with posters, synopsis and a hover preview. Series have seasons and episodes. Metadata comes from [TMDB](https://www.themoviedb.org/) when you add an API key; without one, the poster is taken from a frame of the video.
- **Play right away, no long transcoding.** When the format allows it, the original file is only remuxed to HLS for the browser, so a two-hour movie is ready in seconds. Audio tracks, subtitles, seek-bar thumbnails and the preview are prepared right after.
- **Extra qualities on demand.** 2160p, 1080p, 720p and 360p are generated only when you turn them on, or you can upload your own file for a quality slot.
- **Personal choices.** Each viewer picks their own audio track, subtitle and quality. "Auto" always prefers the highest quality the connection can handle (adaptive bitrate with hls.js).
- **Synchronized rooms.** Play, pause and seek are shared. Drift is corrected smoothly by nudging the playback speed, and the whole room waits when someone stalls. The room owner can lock the controls so only they can pause or seek.
- **GPU transcoding when available.** NVIDIA NVENC, Intel Quick Sync (QSV), AMD AMF, Apple VideoToolbox and Linux VAAPI, with the CPU as a fallback.
- **Resumable uploads.** Drag many files at once (tus protocol), or just copy them into a watched folder.
- **Torrent into the inbox.** Drop a `.torrent` file or paste a magnet link: the server shows what the torrent holds, you pick the files (video and subtitles only), and Transmission downloads them straight into the inbox, with matching subtitles attached when you classify. Optional: it needs Transmission (`scripts/friend-cine.sh torrent` sets it up on Alpine). The server also keeps a free-space reserve (`DISK_RESERVE_GB`) that uploads, torrents and conversions respect.
- **Video behind the login.** A small Go media server (`apps/media`) delivers the video only with a signed link: the API signs one per person and per video (valid for 6 to 7 hours) and relays `/s/*` to it, and losing the session (signing out, ending a device, disabling the account, resetting the password) cuts the video off. Chromecast keeps working, with the token in the address.
- **Activity log.** Every catalog change is recorded with the account that made it.
- **Every screen.** PC, Android, iPhone and iPad, Smart TVs through the browser (a TV layout driven by the remote's arrow keys) and Chromecast.
- **Your choice of database.** SQLite by default (a single file, nothing to install) or MariaDB/MySQL for a dedicated server, with versioned migrations.

Only invited people get in: every person has an account (email and password), and the whole site (catalog, rooms and chat) sits behind the login. The owner signs in with the `admin` account, creates an invite in `/admin/convites`, copies the link and sends it; the link is single-use and tied to one email. There is no email sending (the port exists, switched off). Lost access: `npm run admin:repor`.

## Screenshots

| Title page                                                                                                       | Synchronized room                                                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| <img src="docs/screenshots/title.webp" alt="Title page with synopsis and the Watch together button" width="440"> | <img src="docs/screenshots/room.webp" alt="Watch party room with player, members and chat" width="440"> |
| **Catalog with filters**                                                                                         | **Series with seasons and episodes**                                                                    |
| <img src="docs/screenshots/catalog.webp" alt="Catalog grid with filters" width="440">                            | <img src="docs/screenshots/series.webp" alt="Series page with seasons and episodes" width="440">        |

<p align="center"><img src="docs/screenshots/room-mobile.webp" alt="Room on a phone" width="220"></p>

## Quick start

You need **Node.js 24+** and **FFmpeg**. The installer asks before installing anything that is missing.

**Windows:** double-click `scripts\windows\instalar.bat`, then `scripts\windows\iniciar.bat`. (Running it as a Windows service is on the backlog. The Windows scripts do not start the media server yet, so a Windows install has no video for now; for development, `npm run dev:media`.)

**Linux and macOS:** one entry point, `scripts/friend-cine.sh`, plain POSIX `sh` (no bash needed):

```sh
scripts/friend-cine.sh instalar --servico   # Node, FFmpeg, dependencies, build, and a background service
scripts/friend-cine.sh executar             # or run in the terminal instead (Ctrl+C stops)
```

Once installed as a service: `scripts/friend-cine.sh start | stop | restart | status`, and `scripts/friend-cine.sh update` pulls the new version from GitHub, rebuilds and restarts it. Every command accepts `--dry-run`. `scripts/friend-cine.sh torrent` (Alpine only) installs and configures Transmission for the torrent feature and writes the `TRANSMISSION_*` keys to `.env`.

Video needs a second piece, the media server, installed as its own service: from the repository root, `apps/media/scripts/configurar.sh` (once), `apps/media/scripts/implantar.sh`, and then `scripts/implantar.sh tudo` for the API. The two `.env` files share the `MEDIA_*` names; see [docs/instalacao.md](docs/instalacao.md#servidor-de-mídia-a-segunda-peça). Without it the site opens but no video plays.

Before reinstalling, `update` backs up the database to `DATA_DIR/backups/fcine-YYYYMMDD-HHMMSS.sql` (MariaDB/MySQL, with `mariadb-dump --single-transaction`, or `mysqldump` when `mariadb-dump` is missing; the password goes through the `MYSQL_PWD` environment variable, never on the command line or in the log) or `.db` (SQLite, a consistent copy of the open file). If the backup fails, the update stops before `npm ci`, the build and the restart; fix the cause and run `update` again. With MariaDB the machine needs the client tools (Alpine: `apk add mariadb-client`). Old backups are not deleted.

The service type follows what the machine uses (systemd on Debian, Ubuntu, Fedora, Rocky and Arch; OpenRC on Alpine; launchd on macOS), and distros, package managers and Alpine specifics are in [docs/instalacao.md](docs/instalacao.md).

The terminal prints the addresses, for example `http://localhost:4000` and `http://192.168.0.10:4000`. People on the same network open the second one. For friends outside your network, expose the port the way you prefer (reverse proxy, VPN or tunnel); Friend Cine only listens on one port and never touches your firewall or router. Rooms can have a numeric password. Wrong-password attempts are counted per address. Behind a Cloudflare tunnel, set `TRUST_CF_CONNECTING_IP=true` so each visitor counts separately (the `CF-Connecting-IP` header is then trusted from loopback or private addresses only); leave it off behind any other proxy, or visitors could forge the header.

Uploads through a proxy or tunnel go in 50 MB pieces, so they fit under request body limits such as Cloudflare's (100 MB per request on the free plan). If your proxy caps the body lower than that, raise its limit (in nginx, `client_max_body_size`) or upload from the local network.

### Adding videos

- **From the Entrada (Inbox) screen:** drag your files in (many at once; uploads resume if interrupted).
- **From a folder:** copy them into `data/importar/` (the `importar` folder inside `DATA_DIR`). The server checks it every 10 seconds.

Files show up in the inbox with the name, year, season and episode guessed from the file name. Confirm or fix them and the title joins the catalog.

## Configuration

The installer creates `.env` from `.env.example`:

| Variable         | Default             | Purpose                                                                        |
| ---------------- | ------------------- | ------------------------------------------------------------------------------ |
| `PORT`           | `4000`              | HTTP port for the app                                                          |
| `DATA_DIR`       | `./data`            | Videos, generated media and the SQLite database                                |
| `DISK_RESERVE_GB`| `10`                | Free space (GB) the server keeps: uploads that do not fit are refused (507) and conversion only probes below it |
| `DB_DRIVER`      | `sqlite`            | `sqlite` (a single file) or `mysql` (MariaDB/MySQL)                            |
| `DB_FILE`        | `DATA_DIR/fcine.db` | SQLite file                                                                    |
| `DB_HOST`        | empty               | MariaDB/MySQL host (required with `DB_DRIVER=mysql`)                           |
| `DB_PORT`        | `3306`              | Database port                                                                  |
| `DB_USER`        | empty               | Database user (required with `mysql`)                                          |
| `DB_PASSWORD`    | empty               | Database password; never printed in logs or errors                             |
| `DB_NAME`        | empty               | Database name (required with `mysql`)                                          |
| `DB_TEST_SHADOW_NAME` | empty               | Development only: scratch database for `npm run db:migracao`, on the test server |
| `DB_TEST_NAME`   | empty               | Development only: database used by `npm run test:mysql` (emptied by the tests) |
| `DB_TEST_HOST`   | empty               | Development only: the local MariaDB of the tests; required by `test:mysql`, `db:ensaio`, `db:trazer` and `db:migracao`, which refuse the production server |
| `DB_TEST_PORT`   | `3306`              | Development only: port of the test server (never taken from `DB_PORT`)         |
| `DB_TEST_USER`   | empty               | Development only: user of the test server; required with `DB_TEST_HOST` (never taken from `DB_USER`) |
| `DB_TEST_PASSWORD` | empty             | Development only: password of the test server (may be empty; never taken from `DB_PASSWORD`; never printed) |
| `DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO` | `false` | Dangerous, development only: `1` lets the test server be the production host and port (the tests empty the test database) |
| `TMDB_API_TOKEN` | empty               | TMDB read access token (v4) for posters and synopses; preferred over the key   |
| `TMDB_API_KEY`   | empty               | TMDB API key (v3), alternative to the token                                    |
| `TRANSMISSION_URL` | empty             | RPC address of Transmission (e.g. `http://127.0.0.1:9091/transmission/rpc`); without it, torrent is unavailable and the rest of the site works |
| `TRANSMISSION_USER` | empty            | Transmission RPC user, if it asks for a login (never logged, never in a response) |
| `TRANSMISSION_PASSWORD` | empty        | Transmission RPC password, if it asks for a login (never logged, never in a response) |
| `HW_ENCODER`     | `auto`              | `auto`, `nvenc`, `qsv`, `amf`, `videotoolbox`, `vaapi` or `cpu`                |
| `LOG_LEVEL`      | `info`              | Log verbosity                                                                  |
| `TRUST_CF_CONNECTING_IP` | `false`     | `true` only behind a Cloudflare tunnel: count wrong room passwords and login attempts per visitor |
| `PUBLIC_URL`     | empty               | Address people outside your network use to open the site (`https://cine.example.com`); invite, password-reset and room-share links use it instead of the address of the tab |
| `MEDIA_URL`      | empty               | Internal address of the media server's data port (e.g. `http://127.0.0.1:4100`); with the next three, required for video |
| `MEDIA_CONTROL_URL` | empty            | Address of the media server's control port (e.g. `http://127.0.0.1:4101`) |
| `MEDIA_CONTROL_TOKEN` | empty          | Secret for the control port, 32 bytes or more; the same value as in the media server's `.env` (never logged) |
| `MEDIA_SIGNING_KEY` | empty            | Secret that signs the video links, 32 bytes or more; the same value as in the media server's `.env` (never logged) |
| `MEDIA_SIGNING_KEY_ID` | `1`           | Id of that key; the same as in the media server's `.env` |
| `MEDIA_LINK_TTL_S` | `21600`           | Minimum life of a video link, in seconds (the expiry is rounded up to the hour) |
| `MEDIA_PUBLIC_URL` | empty             | With a value, video links are absolute at that address instead of going through the API |
| `ADMIN_USERNAME` | `admin`             | User of the administrator account created on the first start (lowercase letters, digits, `.`, `-`, `_`) |
| `ADMIN_PASSWORD` | `admin`             | Its first password; it must be changed on the first login (never logged, never in a response) |
| `MAIL_DRIVER`    | empty               | Email sending for invites and password resets. Empty: no email is sent; no driver exists yet, so any other value refuses to start |

### Using MariaDB or MySQL

SQLite needs no setup. For MariaDB, create the database and user, then set `DB_DRIVER=mysql` and the `DB_*` keys in `.env`:

```sql
CREATE DATABASE IF NOT EXISTS fcine CHARACTER SET utf8mb4;
CREATE USER 'fcine'@'%' IDENTIFIED BY 'change-this-password';
GRANT ALL ON fcine.* TO 'fcine'@'%';
```

Development only: run the next block on the separate **test** MariaDB (a local one, never the production server) and put its host and user in `DB_TEST_*`:

```sql
CREATE USER 'fcine_test'@'%' IDENTIFIED BY 'change-this-password';
CREATE DATABASE IF NOT EXISTS fcine_shadow CHARACTER SET utf8mb4; -- scratch database for "npm run db:migracao"
CREATE DATABASE IF NOT EXISTS fcine_test CHARACTER SET utf8mb4;   -- test database for "npm run test:mysql"
GRANT ALL ON fcine_shadow.* TO 'fcine_test'@'%';
GRANT ALL ON fcine_test.* TO 'fcine_test'@'%';
```

- **Migrations run automatically** on startup (it takes a few seconds; the app prints "Preparando o banco de dados"). If they fail with error 1419 (`CREATE TRIGGER` with binary logging on and no SUPER privilege), set `log_bin_trust_function_creators=1` on the server.
- **Tested on MariaDB 11.4 and 12.2.** The migrations use the `utf8mb4_nopad_bin` collation, which exists only in MariaDB; on MySQL 8 it would have to become `utf8mb4_0900_bin`.
- **One app per database.** Two Friend Cine instances pointing at the same database are not supported.
- **Moving data from the old SQLite file** (`friend-cine.db`): with the default SQLite setup this happens by itself on the first start, once. To move it into MariaDB, stop Friend Cine, configure `.env` and run `npm run db:copiar` (optionally with the path of another file). The copy refuses a destination that already has data, writes nothing if anything fails, and never modifies the old file.

## How it works

```
apps/web     SvelteKit SPA, hls.js player, room sync client
apps/api     Fastify 5 + Prisma (SQLite or MariaDB/MySQL), FFmpeg job queue, Socket.io, tus uploads
apps/media   Go media server: serves the HLS files only with a signed link, controlled by the API
packages/shared   Zod contracts for routes and events, shared rules (file names, quality slots, sync)
scripts      Installers and launchers for Windows, Linux and macOS
```

In production people reach a single port: the API serves the web app and the real-time events and relays the video (`/s/*`) to the media server, a separate service listening only on `127.0.0.1`. The API documentation is available at `/api/docs` while the server is running.

## Development

```bash
npm install
npm run dev      # API (tsx watch) + web (Vite) with a proxy to the API
npm run check    # types, svelte-check, lint and tests
npm run build    # builds shared, web and API
npm start        # production: one port for the API and the site
```

To work on the screens without the API, use the mock mode:

```bash
npm -w @friend-cine/web run mock:media   # once; generates test media (needs ffmpeg)
npm -w @friend-cine/web run dev:mock
```

With `DB_TEST_NAME` set, `npm run test:mysql` runs the API test suite against MariaDB. It needs a separate MariaDB for the tests: `DB_TEST_HOST`, `DB_TEST_USER` (and optionally `DB_TEST_PORT`, `DB_TEST_PASSWORD`), with `DB_TEST_NAME` and `DB_TEST_SHADOW_NAME` created on that server. Nothing is inherited from the `DB_*` keys, and `test:mysql`, `db:ensaio`, `db:trazer` and `db:migracao` refuse to run without `DB_TEST_HOST` or when it points at the production host and port. `npm run db:ensaio` reads the production database through `DB_*` in a READ ONLY session (the read-only guarantee and the separation of the two connections hold only with a separate test server) and clones it into `DB_TEST_NAME` on the test server; `npm run db:trazer` copies a test-server database into the local SQLite.

The refusal of the production server compares the *text* of the host and port (case-insensitive): `localhost` and `127.0.0.1`, or an IP and a host name, count as different servers, so check by hand that `DB_TEST_HOST` is not the production machine under another name.

More documentation (in Portuguese):

- [System design](docs/design/2026-12-05-friend-cine-3-design.md)
- [Visual system](docs/design/2026-12-05-web-sistema-visual.md)
- [Database with Prisma](docs/design/2026-12-06-banco-prisma-design.md)
- [Catalog API](docs/features/api-catalogo.md)
- [Server API (health and metrics)](docs/features/api-servidor.md)
- [Media pipeline, signed links and job queue](docs/midia.md)
- [Installation, services and the media server](docs/instalacao.md)
- [Screens and player](docs/features/web-telas.md)
- [Backlog](docs/backlog.md)
- [Contributing](CONTRIBUTING.md)

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, and run `npm run check` before opening a pull request. If Friend Cine is useful to you, a ⭐ on the repository helps other people find it.

## Author

Made by **Brendown Ferreira** ([@BrendownFerreira](https://github.com/BrendownFerreira)).

## License

[MIT](LICENSE)
