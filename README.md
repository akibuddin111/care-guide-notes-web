# Secure Notes (Frontend)

A minimal, framework-free frontend for the Secure Notes API. Plain HTML and vanilla JavaScript, no build step. Styling is intentionally minimal: the focus is on functionality and integration with the backend.

- **Live frontend:** `https://care-guide-notes-web.vercel.app/`
- **Backend repository:** `https://github.com/akibuddin111/care-guide-notes-api`
- **Live API:** `https://care-guide-notes-api.vercel.app/api/health`

> The backend runs as a serverless function, so the first request after a quiet period can be a little slower. The page shows a message while the server wakes up.

## Demo accounts

| Role | Email | Password |
|---|---|---|
| Admin | `admin@example.com` | `Admin123!` |
| User | `demo@example.com` | `ChangeMe123!` |

The login page has one-click buttons for both. You can also register your own account (new accounts are regular users).

## What you can do

- **Log in, register, log out** (JWT stored in the browser)
- **My notes:** create, edit, delete, and browse your own notes with pagination
- **Community:** publish posts, see users grouped by interest (the grouped-by-interests aggregation), and open any user's posts (the `$lookup` aggregation)
- **Admin** (admin accounts only): list, add, edit, and delete users, and view everyone's notes with pagination

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure and minimal styles |
| `app.js` | API calls, rendering, and event handling |
| `config.js` | `API_BASE_URL` and the demo logins shown on the login page |

## Run locally

1. Start the backend (`npm run dev` in the backend repo). It listens on `http://localhost:3000`.
2. Serve this folder over HTTP on port 5500, for example with the VS Code Live Server extension or `npx serve -l 5500`. Do not open `index.html` directly from the file system, because the browser sends no usable origin and the API's CORS rules will block it.
3. Open `http://localhost:5500`.

## Point the frontend at a different backend

Edit `API_BASE_URL` in `config.js` (include `/api`, no trailing slash), for example:

```js
const API_BASE_URL = 'https://your-backend.vercel.app/api';
```

The backend's `CORS_ORIGIN` setting must contain this site's exact origin (for example `https://your-frontend.vercel.app`, no trailing slash).

## Deployment

This is a static site. Deploy the repository root to Vercel or Netlify with no build command and no output directory.
