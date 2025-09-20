# BAAP Legal Monorepo

Scalable vertical slice built fast: Next.js web + Node BFF.

## Apps & Services

- apps/web — Next.js 14 (React 18), Tailwind, minimal routes
  - `/` Landing with three CTAs
  - `/start` Start Case
  - `/start/login`, `/start/register` Auth stubs
  - `/start/intake` Camera + Chat Intake (hash + presign stub + chat stub)
  - `/lawyer` Lawyer stub
  - `/emergency` Emergency stub
- services/bff — Express BFF
  - `POST /api/presign` — stubbed presign (replace with AWS S3 presigned POST)
  - `POST /api/chat` — stubbed Gemini call (wire to real Gemini)
  - `GET /health`

Ports:
- Web: 3002
- BFF: 3001

## Getting Started

1. Install dependencies at the repo root:

```bash
npm install
```

2. Start both servers (web + BFF):

```bash
npm run dev
```

This runs:
- Web dev server on http://localhost:3002
- BFF on http://localhost:3001

3. Try the vertical slice:
- Open http://localhost:3002
- Click "Start Case" → "Skip to Intake" to reach camera + chat screen
- Capture or upload a file to compute SHA-256 and request a presign (stub)
- Chat sends a message to the BFF stub and displays a reply

## Next steps (48h staging plan)

- Replace presign stub with AWS S3 presigned POST (S3 + SSE-KMS, size caps)
- Add evidence pipeline worker (AV scan, EXIF strip, redaction stub, IPFS + Polygon anchor)
- Wire chat to Gemini 2.0 (non-stream first, then streaming)
- Add i18n (EN+HI), quick-exit, RBAC scaffolding, and PDF pack builder stub

## Env

Create a `.env` in `services/bff/` when wiring to real services:

```
PORT=3001
GEMINI_API_KEY=your_key
AWS_REGION=ap-south-1
AWS_S3_BUCKET=justice-evidence-staging
```

## Notes

- This is optimized for fast iteration and staging. Security controls (WAF, rate-limits, Secrets Manager) will be applied in deployment.
- Mobile (Expo) emergency intake can be added after web slice is stable.
