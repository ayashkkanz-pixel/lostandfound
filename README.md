# Lost & Found — Online Lost and Found Platform

A website for finding lost items and reporting found items. It includes Lost / Found listings, search, AI Matching, an interactive map, user accounts, chat, and an admin panel.

Data is stored in an SQLite database, and the server is written in Python without any third-party libraries.

## Running with Docker

```powershell
docker compose up -d --build
```

Open http://localhost:5517 in your browser.

The database is stored in the `lfdata` volume and persists across container restarts.

To start with a fresh database:

```powershell
docker compose down -v
```

## Running without Docker

```powershell
python server.py
```

Then open http://localhost:5517 in your browser.

On the first launch, a `lostfound.db` database file containing demo data is automatically created in the project directory.

To start with a fresh database, stop the server and delete `lostfound.db`.

## Demo Accounts

| Role | Email | Password |
|---|---|---|
| Administrator | `admin@lostfound.kz` | `admin123` |
| User | `aigerim@example.kz` | `demo123` |
| User | `daniyar@example.kz` | `demo123` |
| User | `maria@example.kz` | `demo123` |

The admin panel is a separate page available at `/admin` (or `/админ`) and has its own login system. Administrators cannot log in through the regular website login form.

To test the chat between two users, log in with two different accounts in two separate browser tabs. New messages are automatically retrieved every 5 seconds.

## Project Files

- `server.py` — Server, API, and SQLite database (tables: `users`, `sessions`, `items`, `favs`, `chats`, `messages`, `notifs`, `complaints`).
- `index.html`, `styles.css`, `app.js` — Website frontend (routing is handled through `#/...`).
- `i18n.js` — Kazakh and English interface translations. The language can be selected in the header and is stored in the browser.
- `match.js` — AI Matching algorithm.
- `seed_photos/` — Demo listing photos from Unsplash (free license). Links to the original sources are available in `SOURCES.txt`.
- `server_test.py` and `match.test.js` — Tests. Run them using `python server_test.py` and `node match.test.js`.

## Security

- Passwords are stored using PBKDF2-SHA256 with salt.
- Authentication uses randomly generated session tokens.
- Permissions are verified on the server: users cannot delete other people's listings, only administrators can hide listings or block users, and access to other users' private conversations is restricted.
- Only JPG and PNG files can be uploaded.
- The database file and server source code are not accessible through HTTP.
- The server listens only on `127.0.0.1`. Hosting with HTTPS is required for network access.

## How Item Similarity Is Calculated

The matching algorithm evaluates several characteristics using the following weights:

| Feature | Weight | Comparison Method |
|---|---:|---|
| Photo | 25% | 4×4×4 color histogram |
| Description | 20% | Shared keywords (basic stemming) |
| Category | 15% | Exact match or no match |
| Color | 10% | Exact match or no match |
| Brand | 10% | Exact match or no match |
| Location | 10% | 100% at the same location, 0% beyond 8 km |
| Date | 10% | Found date must not be earlier than the lost date; similarity decreases over 30 days |

If a characteristic is missing (for example, the brand is not specified), its weight is excluded from the calculation.

## Current Limitations

- Similarity is calculated in the browser, while the server only sends notifications based on the submitted matching results. Therefore, the similarity percentage in a notification can be manipulated.
- Photos are compared based on color rather than neural network image recognition. A possible future improvement is to use image embeddings (such as CLIP) on the server.
- Chat images are protected only by randomly generated URLs. Images can be accessed without an authentication token.
- Only interface text is translated. Listings, messages, and server-generated notifications remain in the language in which they were originally written.
