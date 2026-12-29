# How to Run ViBe (Windows & macOS)

This guide explains how to run this project on **Windows** and **macOS**, along with critical advice on transferring the codebase between operating systems.

---

## ⚠️ Important: Moving Between Windows & macOS

> **Rule of Thumb**: **Never copy the `node_modules` directory between different operating systems.**

- **Why?**
  - Node dependencies include platform-specific native binaries (e.g., `esbuild`, `@swc/core`, native watchers).
  - macOS uses Unix symlinks, while Windows requires NTFS junctions/symlinks. Copying `node_modules` across OS boundaries breaks these symlinks and native bindings.
- **Before transferring this folder to Windows (or vice versa)**:
  1. Delete `node_modules` from the root, `backend/`, and `frontend/` folders (or zip the project without `node_modules`).
  2. Run `pnpm install` freshly on the target machine.

---

## 🛠️ Prerequisites (Both Windows & macOS)

1. **Node.js**: Version `20.x` or `22.x` (LTS recommended)
   - Download from [nodejs.org](https://nodejs.org/)
   - Verify in terminal: `node -v`
2. **pnpm**: Version `10.x` or later
   - **On Windows (PowerShell) — pick any method**:
     - *Method A (via npm - recommended if Node is installed)*:
       ```powershell
       npm install -g pnpm
       ```
     - *Method B (official PowerShell script - no npm required)*:
       ```powershell
       iwr -useb https://get.pnpm.io/install.ps1 | iex
       ```
     - *Method C (via Windows winget)*:
       ```powershell
       winget install pnpm.pnpm
       ```
   - **On macOS**:
     ```bash
     npm install -g pnpm
     ```
   - Verify in terminal: `pnpm -v`

---

## 🪟 Windows Setup & Execution

### 1. Windows Developer Mode (Recommended)
pnpm uses symlinks by default. To allow pnpm to create symlinks without administrator prompts:
- Open **Windows Settings** → **System** → **For developers**.
- Toggle **Developer Mode** to **On**.
*(Alternatively, open your PowerShell or Command Prompt as **Administrator**).*

### 2. Environment Configuration
Verify that the `.env` files are present:
- **`backend/.env`**:
  ```env
  NODE_ENV=development
  PORT=4001
  APP_PORT=4001
  APP_URL=http://localhost:4001
  APP_ORIGINS=http://localhost:5173
  APP_ROUTE_PREFIX=/api
  APP_MODULE=all
  SKIP_DB_CONNECTION=true
  FRONTEND_URL=http://localhost:5173
  FIREBASE_PROJECT_ID=vibe-f9bef
  ```
- **`frontend/.env`**:
  ```env
  VITE_BASE_URL=http://localhost:4001/api
  VITE_CALENDAR_DEMO=true
  ```

### 3. Install Dependencies
Open PowerShell or Command Prompt in the project root (`vibe-feature-calendar`):
```powershell
# Remove old node_modules if copied from macOS:
Remove-Item -Recurse -Force node_modules, backend/node_modules, frontend/node_modules -ErrorAction SilentlyContinue
pnpm
# Fresh install for Windows:
pnpm install
```

### 4. Build Backend
```powershell
pnpm --filter ./backend build
```

### 5. Run the Application

#### Option A: 1-Command Script (Recommended)
Run both the backend and frontend together from a single terminal in the project root:
```powershell
node scripts/dev.mjs
```
*(Or `pnpm dev` / `npm run dev`. `node scripts/dev.mjs` avoids Windows PowerShell `pnpm.ps1` execution policy errors and stops both servers cleanly on `Ctrl+C`.)*





cd "D:\IIT ROPAR\test-main-2\test-main-2"; node scripts/dev.mjs





#### Option B: Command by Command (Two Terminals)
Open two terminal windows:

- **Terminal 1: Start Backend API Server**
  ```powershell
  cd backend
  pnpm dev
  ```
  *(Or `node build/index.js` after building.)*
  *Server runs at `http://localhost:4001` (API Reference at `http://localhost:4001/reference`).*

- **Terminal 2: Start Frontend Dev Server**
  ```powershell
  cd frontend
  pnpm dev
  ```
  *Frontend runs at `http://localhost:5173/`.*

---

## 🍏 macOS Setup & Execution

### 1. Install Dependencies
Open Terminal in the project root:
```bash
# If node_modules was copied from Windows, remove it first:
rm -rf node_modules backend/node_modules frontend/node_modules

# Clean install for macOS (Apple Silicon or Intel):
pnpm install
```

### 2. Build Backend
```bash
pnpm --filter ./backend build
```

### 3. Run the Application

#### Option A: 1-Command Script (Recommended)
Run both the backend and frontend together from a single terminal in the project root:
```bash
node scripts/dev.mjs
```
*(Or `pnpm dev` / `npm run dev`. Press `Ctrl+C` to stop both servers.)*

#### Option B: Command by Command (Two Tabs)
Open two terminal tabs:

- **Tab 1: Start Backend API Server**
  ```bash
  cd backend && pnpm dev
  ```
  *(Or `cd backend && node build/index.js` after building.)*
- **Tab 2: Start Frontend Dev Server**
  ```bash
  cd frontend && pnpm dev
  ```

---

## 🧪 Running Tests

To verify that the learning analytics and calendar business logic pass:

```bash
pnpm --filter ./backend exec vitest run src/modules/setting/tests/learningCalendar.test.ts
```

---

## 🌐 URLs Summary

| Service | URL | Notes |
|---|---|---|
| **Frontend Web App** | [http://localhost:5173](http://localhost:5173) | Learning Analytics dashboard |
| **Backend API** | [http://localhost:4001](http://localhost:4001) | Express REST API |
| **API Docs (Scalar)** | [http://localhost:4001/reference](http://localhost:4001/reference) | Interactive API Explorer |

