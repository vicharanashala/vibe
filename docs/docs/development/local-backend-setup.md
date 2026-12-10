# ViBe — Local Backend Setup Guide

A practical guide for getting the ViBe backend running locally for development.

Derived from a scan of:
- `backend/`
- `backend/.example.env`
- `.github/workflows/jest-test.yml`
- `firebase.json` (repo root)
- `backend/firebase.json`

> **Do not follow** `self-hosting/README.md` for local development. That one is for production (Docker + MongoDB Atlas + real Firebase + GCP buckets + Tailscale tunnel).

---

## Which guide to follow

The canonical contributor/dev pattern is the CI workflow: `.github/workflows/jest-test.yml`.

It boots the backend with:
- **Firebase Auth emulator** (so no real Firebase project is required)
- A **real MongoDB Atlas cluster** (CI secret) 

For local dev, replace Atlas with:
- a local `mongod` (recommended for running the dev server), or
- `mongodb-memory-server` (tests-only; the dev server typically expects a real `DB_URL` reachable from your running process).

---

## Stack the backend actually uses

| Service | Purpose | Local replacement |
|---|---|---|
| MongoDB | Primary database (Mongo driver; not Mongoose) | Local `mongod` (Docker or installed) |
| firebase-admin | Auth verification | Firebase Auth emulator |
| @google-cloud/storage | Evidence + DB backups | Disabled unless `ENABLE_DB_BACKUP=true` |
| @sentry/node | Error tracking | Auto-disabled when `NODE_ENV!=production` |
| @anthropic-ai/sdk | Direct Claude calls (genAI module) | Optional: leave `ANTHROPIC_*` unset to skip |
| Self-hosted AI | `vibe-ai` over Tailscale (genAI module) | Optional: leave `AI_SERVER_*` unset to skip |
| nodemailer | Emails | Only triggers on SMTP paths |
| node-cron | Scheduled jobs | Runs locally; gated by env flags |

---

## Prerequisites

- Node.js 20 LTS or 22 (CI uses 23.11.0)
- pnpm 10.x
- Docker (recommended) **or** local MongoDB install
- Firebase CLI (one-time)
  ```bash
  npm i -g firebase-tools
  ```
- Windows note: if you’re using Windows, prefer the repo’s `scripts/setup-win.ps1` where applicable.

---

## Step-by-step

### 1) Install dependencies (repo root)

```bash
cd c:/Users/anujy/vibe
pnpm install
```

The repo has a helper to pre-download `mongodb-memory-server` binaries so tests start quickly:

```bash
pnpm binaries
```

Also note: the backend has a `postinstall` patch script for `class-transformer`. **Do not** run pnpm with `--ignore-scripts`.

---

### 2) Start MongoDB

Pick one.

#### Option A (recommended): MongoDB via Docker

```bash
docker run -d --name vibe-mongo -p 27017:27017 mongo:7
```

#### Option B: MongoDB installed locally

Follow MongoDB’s official installation docs for your OS.

---

#### Tests-only: mongodb-memory-server

`mongodb-memory-server` is a dev dependency used by the test setup (CI uses Atlas for integration tests). 

Use this for:
- `pnpm test:ci`

Use Docker/local `mongod` for:
- `pnpm dev` (backend dev server). The dev server expects `DB_URL` to be reachable from the running Node process.

---

### 3) Start the Firebase Auth emulator

The backend uses `firebase-admin`. In dev, configure it to verify JWTs against the local Auth emulator.

From the backend directory:

```bash
cd backend
firebase emulators:start --only auth --project demo-test
```

Keep this running in a separate terminal.

**Why this matters:** `backend/firebase.json` declares the auth emulator on port `9099` (and uses `singleProjectMode`).

---

### 4) Create `backend/.env`

In this repo, environment variables are loaded by `backend/src/utils/env.ts` using `dotenv.config()`.

That means:
- it loads `.env` from the **current working directory**
- so you must create the file at: **`backend/.env`**

#### Minimal dev template

Create `backend/.env` with:

```dotenv
NODE_ENV=development
APP_PORT=3141

APP_URL=http://localhost:3141
APP_ORIGINS=http://localhost:5173
APP_ROUTE_PREFIX=/api
APP_MODULE=all
FRONTEND_URL=http://localhost:5173

ADMIN_PASSWORD=changeme

# Local Mongo
DB_URL=mongodb://localhost:27017
DB_NAME=vibe

# Firebase Auth emulator (matches backend/firebase.json)
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
FIREBASE_EMULATOR_HOST=127.0.0.1:4000
GCLOUD_PROJECT=demo-test

# Optional (leave unset/false to skip)
SENTRY_DSN=
ENABLE_DB_BACKUP=false
ENABLE_HP_JOB=false
IS_RECAPTCHA_ENABLED=false
RECAPTCHA_SECRET_KEY=
```

Notes:
- `backend/.example.env` exists, but it’s geared toward production-ish defaults. For local dev, the template above is intentionally minimal.
- `dotenv.config()` does **not** automatically pick `.env.<NODE_ENV>` (the code comments show that it was considered but isn’t active).

---

### 5) Run the backend

```bash
cd backend
pnpm dev
```

On boot you should see:
- module loading
- Mongo connection
- route table / startup summary

Verify health:

```bash
curl http://localhost:3141/health
```

OpenAPI docs:
- `http://localhost:3141/reference`

---

### 6) Optional: run tests (cheapest sanity check)

```bash
cd backend
pnpm test:ci
```

This is the fastest way to confirm the stack is healthy without manually standing up everything.

---

## What can be skipped for pure dev

You can boot the backend and exercise most routes without any of the following:

- Real Firebase project (auth emulator is enough)
- MongoDB Atlas (use local Mongo or rely on in-test memory server)
- Google Cloud Storage backups (`ENABLE_DB_BACKUP=false`)
- Sentry (`NODE_ENV=development` + empty DSN)
- Anthropic/Claude API (leave `ANTHROPIC_*` unset; only hits genAI endpoints)
- Self-hosted AI server over Tailscale (`AI_SERVER_*` unset)
- SMTP/real email sending (only triggers on email paths)
- reCAPTCHA (set `IS_RECAPTCHA_ENABLED=false`)

---

## Common failure modes

| Symptom | Cause | Fix |
|---|---|---|
| `Environment variable DB_URL is not set` | Missing/incorrect env file | Ensure `backend/.env` exists and you run from `backend/` |
| Auth routes 500 / invalid-credential | Firebase Auth emulator not running | Start `firebase emulators:start --only auth --project demo-test` |
| `ECONNREFUSED 127.0.0.1:27017` | Mongo not running | Start Mongo via Docker/local `mongod` |
| Startup warnings about project mismatch | `GCLOUD_PROJECT` differs from emulator project | Use `demo-test` for both |
| Backup job logs/behavior surprises | `ENABLE_DB_BACKUP` enabled | Set `ENABLE_DB_BACKUP=false` in `backend/.env` |

---

## Quick reference commands

| Task | Command |
|---|---|
| Install all deps | `pnpm install` (repo root) |
| Pre-download mongo-memory-server | `pnpm binaries` |
| Start Mongo (Docker) | `docker run -d --name vibe-mongo -p 27017:27017 mongo:7` |
| Start Firebase Auth emulator | `cd backend && firebase emulators:start --only auth --project demo-test` |
| Boot backend (dev) | `cd backend && pnpm dev` |
| Health check | `curl http://localhost:3141/health` |
| OpenAPI | `http://localhost:3141/reference` |
| Run tests | `cd backend && pnpm test:ci` |

