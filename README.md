# 🤖 Autonomous AI Research & LinkedIn Content Creator

A production-ready monorepo that autonomously researches engineering topics, generates authentic LinkedIn posts through a two-stage LLM pipeline (Writer → Critic), and publishes them directly to your LinkedIn profile — on a daily schedule with zero manual effort.

---

## Architecture

```
linked-in-automator/
├── backend/          Express + TypeScript + MongoDB + LangChain
├── frontend/         Next.js 14 App Router + Tailwind + shadcn/ui
└── .github/
    └── workflows/
        └── cron.yml  Daily 09:00 UTC automation
```

### Pipeline Flow

```
Tavily Search API
       │
       ▼
  Writer Agent (Llama 3.3 70B, temp 0.7)
       │
       ▼
  Critic Agent (Llama 3.3 70B, temp 0.3)
       │
       ▼
  LinkedIn REST API (202605)
       │
       ▼
  MongoDB audit log
```

---

## Quick Start

### 1. Clone and install dependencies

```bash
# Backend
cd backend
npm install

# Frontend
cd ../frontend
npm install
```

### 2. Configure environment variables

**Backend** – copy and fill in `backend/.env`:
```env
PORT=5000
MONGO_URI=mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/linkedin_automator
LINKEDIN_CLIENT_ID=...
LINKEDIN_CLIENT_SECRET=...
LINKEDIN_REDIRECT_URI=http://localhost:5000/api/auth/linkedin/callback
GROQ_API_KEY=...
TAVILY_API_KEY=tvly-...
CRON_SECRET=<long-random-string>
FRONTEND_URL=http://localhost:3000
```

**Frontend** – copy and fill in `frontend/.env.local`:
```env
NEXT_PUBLIC_BACKEND_URL=http://localhost:5000
```

### 3. Start both servers

```bash
# Terminal 1 – Backend
cd backend && npm run dev

# Terminal 2 – Frontend
cd frontend && npm run dev
```

Open **http://localhost:3000** to see the dashboard.

---

## LinkedIn OAuth Setup

1. Go to [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps) and create an app.
2. Add `http://localhost:5000/api/auth/linkedin/callback` as an authorised redirect URI.
3. Enable the **OpenID Connect** and **Share on LinkedIn** products.
4. Copy the Client ID and Secret into your `.env`.
5. Visit **http://localhost:3000** and click **Connect with LinkedIn**.

---

## GitHub Actions Cron

The workflow in `.github/workflows/cron.yml` fires every day at **09:00 UTC**.

Add these secrets to your GitHub repository:

| Secret         | Value                                         |
|----------------|-----------------------------------------------|
| `BACKEND_URL`  | Your deployed backend URL (e.g. Railway, Fly) |
| `CRON_SECRET`  | Must match `CRON_SECRET` in your backend `.env` |

The workflow also rotates topics by day of the week automatically. You can override the topic manually via the **workflow_dispatch** trigger.

---

## API Reference

| Method | Endpoint                          | Description                        |
|--------|-----------------------------------|------------------------------------|
| GET    | `/api/health`                     | Server health check                |
| GET    | `/api/auth/linkedin`              | Initiate LinkedIn OAuth flow       |
| GET    | `/api/auth/linkedin/callback`     | OAuth callback (LinkedIn redirects here) |
| GET    | `/api/auth/status`                | Check if LinkedIn is connected     |
| POST   | `/api/agent/run`                  | Trigger research + write + publish |
| GET    | `/api/agent/logs`                 | Fetch paginated run history        |
| GET    | `/api/agent/logs/:id`             | Fetch a single run record          |

---

## Tech Stack

| Layer        | Technology                              |
|--------------|-----------------------------------------|
| Backend      | Node.js, Express, TypeScript            |
| Database     | MongoDB Atlas, Mongoose                 |
| LLM          | Groq API, LangChain, Llama 3.3 70B      |
| Research     | Tavily Search API                       |
| Publishing   | LinkedIn REST API v202605               |
| Frontend     | Next.js 14, Tailwind CSS, shadcn/ui     |
| Automation   | GitHub Actions, node-cron               |
| Validation   | Zod                                     |

---

## Free Tier Limits

| Service  | Free Tier                                  |
|----------|--------------------------------------------|
| Groq     | 14,400 tokens/min, 500 req/day             |
| Tavily   | 1,000 searches/month                       |
| MongoDB  | 512 MB storage (M0 cluster)                |
| LinkedIn | Rate limits apply per app                  |
