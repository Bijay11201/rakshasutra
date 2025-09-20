import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import PDFDocument from 'pdfkit';

dotenv.config();

// ---- AI Lawyer Assistant orchestration helpers ----
function normalizeJurisdiction(j) {
  const fallback = process.env.DEFAULT_JURISDICTION || 'India';
  if (!j) return fallback;
  const s = String(j).trim();
  return s || fallback;
}

function buildLawyerSystemPreamble(jurisdiction) {
  const juris = normalizeJurisdiction(jurisdiction);
  return [
    'SYSTEM: You are an AI Lawyer Assistant, not a generic chatbot.',
    `Jurisdiction focus: ${juris}.`,
    'Objectives:',
    '- Provide precise, practical, jurisdiction-appropriate guidance.',
    '- Prefer statutory citations (sections/acts/rules) and leading case law.',
    '- State assumptions when facts are missing and ask up to 2 clarifying questions.',
    '- When giving steps, lay them out in a numbered checklist that a user can follow.',
    'Output style:',
    '- Start with a concise Summary (2-3 lines).',
    '- Then Legal Basis (statutes/precedents with citations).',
    '- Then Suggested Actions (numbered).',
    '- End with Citations (bulleted, full names + sections).',
    'Compliance:',
    '- Do not fabricate laws or cases; if uncertain, say so and suggest how to verify.',
    '- Keep tone professional and neutral.',
    '- Include the disclaimer: "This is general information, not legal advice."'
  ].join('\n');
}

function wrapLawyerPrompt(instruction, jurisdiction) {
  const pre = buildLawyerSystemPreamble(jurisdiction);
  // Many callers already include a Jurisdiction line; keep preamble first.
  return `${pre}\n\nInstruction:\n${String(instruction || '')}`.trim();
}
function wrapLawyerPromptJson(instruction, jurisdiction) {
  const juris = normalizeJurisdiction(jurisdiction);
  const pre = [
    'SYSTEM: You are an AI Lawyer Assistant. Respond ONLY in strict JSON. Do not include explanations, markdown, or disclaimers outside JSON.',
    `Jurisdiction focus: ${juris}.`,
    'Follow the provided JSON schema exactly when given. If a field is unknown, omit it or set it to null as instructed.'
  ].join('\n');
  return `${pre}\n\nInstruction:\n${String(instruction || '')}`.trim();
}
// ---- end helpers ----

const app = express();
// Allow any localhost/127.0.0.1 origin in dev so refresh cookies work from preview ports
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    try {
      const ok = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      return callback(null, ok);
    } catch {
      return callback(null, false);
    }
  },
  credentials: true,
}));
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

const PORT = process.env.PORT || 3001;

// Simple in-memory rate limiter (60 req/min/IP)
const hits = new Map();
const WINDOW_MS = 60 * 1000;
const LIMIT = 60;
app.use((req, res, next) => {
  const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let entry = hits.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) {
    entry = { start: now, count: 0 };
  }
  entry.count += 1;
  hits.set(ip, entry);
  if (entry.count > LIMIT) {
    res.setHeader('Retry-After', String(Math.ceil((WINDOW_MS - (now - entry.start)) / 1000)));
    return res.status(429).json({ error: 'rate_limited' });
  }
  next();
});

async function geminiGenerateText(prompt, jurisdiction) {
  // Orchestrate every call as an AI Lawyer Assistant
  prompt = wrapLawyerPrompt(String(prompt || ''), jurisdiction || process.env.DEFAULT_JURISDICTION || 'India');
  const key = process.env.GEMINI_API_KEY;
  if (!key) return 'Stubbed legal assistant response.';
  const preferred = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const models = [preferred, 'gemini-1.5-flash', 'gemini-1.5-flash-8b'];
  const versions = [String(process.env.GEMINI_API_VERSION || 'v1beta'), 'v1'];
  let lastErr = null;
  for (const version of versions) {
    for (const model of models) {
      const url = `https://generativelanguage.googleapis.com/${version}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const body = {
        contents: [{ role: 'user', parts: [{ text: String(prompt || '') }]}],
        generationConfig: { temperature: 0.2, topP: 0.9, maxOutputTokens: 1536 }
      };
      try {
        const controller = new AbortController();
        const to = setTimeout(() => controller.abort(), 20000);
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Accept-Encoding': 'identity', 'Connection': 'close' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(to);
        const j = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const msg = j?.error?.message || `HTTP ${resp.status}`;
          throw new Error(msg);
        }
        const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
        if (text) {
          console.info('[gemini] success', { model, version });
          return text;
        }
        // If empty, try next
        lastErr = new Error('empty_response');
      } catch (e) {
        lastErr = e;
        console.error('geminiGenerateText error', { version, model, message: e?.message || String(e) });
      }
    }
  }
  if (lastErr) throw lastErr;
  return 'No answer.';
}

// Lawyer Dashboard APIs
// List cases (simple filter by status/q); advocate role required
app.get('/api/lawyer/cases', requireAuth, requireRole('advocate'), (req, res) => {
  const { status, q } = req.query || {};
  const items = [...cases.values()].filter((c) => {
    if (status && String(status).toLowerCase() !== String(c.status).toLowerCase()) return false;
    if (q) {
      const s = String(q).toLowerCase();
      const hay = `${c.id} ${c.transcript || ''} ${c.draft || ''} ${c?.client?.name || ''}`.toLowerCase();
      if (!hay.includes(s)) return false;
    }
    return true;
  }).map((c) => ({ id: c.id, status: c.status, updatedAt: c.updatedAt, createdAt: c.createdAt, clientName: c?.client?.name || null, createdByRole: c?.createdByRole || 'citizen' }));
  return res.json({ cases: items });
});

// Case details for review
app.get('/api/lawyer/cases/:id', requireAuth, requireRole('advocate'), (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  const evs = c.evidenceIds.map(eid => evidences.get(eid)).filter(Boolean);
  return res.json({ case: c, evidences: evs });
});

// Research query using Gemini (and optional vector retrieval stub)
app.post('/api/lawyer/research', requireAuth, requireRole('advocate'), async (req, res) => {
  const { caseId, query, jurisdiction } = req.body || {};
  if (!query) return res.status(400).json({ error: 'query_required' });
  const c = caseId ? cases.get(caseId) : null;
  const context = c ? `Transcript:\n${c.transcript || ''}\n\nDetails:\n${JSON.stringify(c.details || {})}` : '';
  const useVector = String(process.env.USE_VECTOR || '').toLowerCase() === 'true';
  const retrieved = useVector ? ['[Stubbed precedent 1]', '[Stubbed section reference 2]'].join('\n') : '';
  const juris = String(jurisdiction || 'India');
  const jurisLine = `Jurisdiction: ${juris}`;
  const prompt = `You are a law research assistant. ${jurisLine}. Answer the lawyer's question with precise, practical guidance. Cite relevant statutes/case law for the specified jurisdiction (e.g., India: IPC/CrPC/IT Act; USA: federal/state; UK: relevant Acts; Cross-border: conflict of laws and international instruments).\n\nCaseContext:\n${context}\n\nRetrieved:\n${retrieved}\n\nQuestion: ${query}\n\nAnswer:`;
  try {
    const answer = await geminiGenerateText(prompt, juris);
    return res.json({ answer });
  } catch (e) {
    return res.status(502).json({ error: 'llm_unavailable', detail: e?.message || String(e) });
  }
});

// Generate Filing / PDF (stub Filing Engine)
app.post('/api/lawyer/generate-pdf', requireAuth, requireRole('advocate'), async (req, res) => {
  const { caseId, docType } = req.body || {};
  const c = caseId ? cases.get(caseId) : null;
  if (!c) return res.status(404).json({ error: 'case_not_found' });
  const fileName = `${docType || 'Document'}-${c.id}.pdf`;
  // Stub: return a fake URL placeholder
  const url = `https://example.com/pdfs/${encodeURIComponent(fileName)}`;
  return res.json({ fileName, url });
});

// Notifications API
app.get('/api/lawyer/notifications', requireAuth, requireRole('advocate'), (req, res) => {
  const uid = req.user?.sub;
  const list = notifications.get(uid) || [];
  return res.json({ notifications: list });
});

app.post('/api/lawyer/notifications', requireAuth, requireRole('advocate'), (req, res) => {
  const uid = req.user?.sub;
  const note = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    userId: uid,
    type: req.body?.type || 'info',
    message: req.body?.message || '',
    read: false,
    createdAt: new Date().toISOString(),
  };
  const list = notifications.get(uid) || [];
  list.push(note);
  notifications.set(uid, list);
  return res.json({ notification: note });
});

app.post('/api/lawyer/notifications/:id/read', requireAuth, requireRole('advocate'), (req, res) => {
  const uid = req.user?.sub;
  const list = notifications.get(uid) || [];
  const found = list.find(n => n.id === req.params.id);
  if (!found) return res.status(404).json({ error: 'not_found' });
  found.read = true;
  return res.json({ notification: found });
});

// General Notifications API for all users (citizen, lawyer, ngo, etc.)
app.get('/api/notifications', requireAuth, (req, res) => {
  const uid = req.user?.sub;
  const list = notifications.get(uid) || [];
  return res.json({ notifications: list });
});

app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
  const uid = req.user?.sub;
  const list = notifications.get(uid) || [];
  const found = list.find(n => n.id === req.params.id);
  if (!found) return res.status(404).json({ error: 'not_found' });
  found.read = true;
  return res.json({ notification: found });
});

// Lawyer chat-style research with attachments
app.post('/api/lawyer/chat', requireAuth, requireRole('advocate'), async (req, res) => {
  try {
    const { caseId, messages, attachments, jurisdiction } = req.body || {};
    const c = caseId ? cases.get(caseId) : null;
    const context = c ? `Transcript:\n${c.transcript || ''}\n\nDetails:\n${JSON.stringify(c.details || {})}` : '';
    const attList = Array.isArray(attachments) ? attachments : [];
    const attLines = attList
      .map((a) => {
        const e = evidences.get(a?.evidenceId);
        if (!e) return null;
        return `- ${e.key} (sha256: ${e.sha256})`;
      })
      .filter(Boolean)
      .join('\n');
    const convo = Array.isArray(messages) ? messages : [];
    const convoText = convo
      .map((m) => `${m.role || 'user'}: ${String(m.text || '').trim()}`)
      .join('\n');

    const juris = String(jurisdiction || 'India');
    const jurisLine = `Jurisdiction: ${juris}`;
    const prompt = `You are a law research assistant conversing with a lawyer. ${jurisLine}. Be concise, practical, and cite relevant sources for that jurisdiction (India: IPC/CrPC/IT Act; USA: federal/state; UK: relevant Acts; Cross-border: conflict of laws/international instruments).\n\nCaseContext:\n${context}\n\nAttachments:\n${attLines || '(none)'}\n\nConversation so far:\n${convoText}\n\nAssistant:`;
    const reply = await geminiGenerateText(prompt, juris);
    return res.json({ reply });
  } catch (e) {
    return res.status(502).json({ error: 'llm_unavailable' });
  }
});

// Optional AWS S3 client if env is configured
function getS3Client() {
  const region = process.env.AWS_REGION;
  if (!region) return null;
  try {
    const endpoint = process.env.AWS_S3_ENDPOINT; // e.g., http://localhost:4566 for LocalStack
    const opts = { region };
    if (endpoint) {
      Object.assign(opts, {
        endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'test',
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'test',
        },
      });
    }
    return new S3Client(opts);
  } catch {
    return null;
  }
}
const s3 = getS3Client();
const bucket = process.env.AWS_S3_BUCKET;
const kmsKeyId = process.env.AWS_KMS_KEY_ID;

// Helpers for document generation and storage
function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);
}

function createPdfBuffer(title, content) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 50 });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Header
      doc.fontSize(18).text(title || 'Legal Document', { align: 'center' });
      doc.moveDown();
      doc.fontSize(10).fillColor('#666').text('Generated by BAAP Legal', { align: 'center' });
      doc.moveDown(1.5);

      // Body
      doc.fillColor('#000').fontSize(12).text(String(content || ''), { align: 'left' });

      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

async function savePdfToStorage({ caseId, title, content, type }) {
  const pdfBuffer = await createPdfBuffer(title, content);
  const fileName = `${slugify(title || type || 'document')}.pdf`;
  const key = `docs/${caseId}/${Date.now()}-${fileName}`;

  if (s3 && bucket) {
    const putParams = {
      Bucket: bucket,
      Key: key,
      Body: pdfBuffer,
      ContentType: 'application/pdf',
      Metadata: { caseId: String(caseId || '') },
      ...(kmsKeyId ? { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: kmsKeyId } : {}),
    };
    await s3.send(new PutObjectCommand(putParams));
    const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 60 });
    return { storage: 's3', key, fileName, contentType: 'application/pdf', url };
  }

  // Local in-memory fallback
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  docBlobs.set(id, pdfBuffer);
  return { storage: 'local', id, fileName, contentType: 'application/pdf', url: `/api/docs/${id}` };
}

// Auth config
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-access';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'dev-secret-refresh';
const ACCESS_TTL = process.env.JWT_ACCESS_TTL || '15m';
const REFRESH_TTL = process.env.JWT_REFRESH_TTL || '7d';

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'bff' });
});

// LLM health check: verifies GEMINI_API_KEY and attempts a minimal call
app.get('/health/llm', async (_req, res) => {
  const hasKey = !!process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const version = String(process.env.GEMINI_API_VERSION || 'v1beta');
  if (!hasKey) return res.json({ ok: false, missing: 'GEMINI_API_KEY' });
  try {
    const answer = await geminiGenerateText('ok');
    return res.json({ ok: true, model, version, answer: String(answer || '').slice(0, 64) });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'llm_unavailable', detail: e?.message || String(e), model, version });
  }
});

// In-memory stores for dev
const evidences = new Map();
const cocEvents = new Map(); // evidenceId -> Array of events
const users = new Map(); // email -> user
const refreshTokens = new Map(); // token -> userId
const cases = new Map(); // caseId -> case
const notifications = new Map(); // userId -> Array of notifications
const kycSessions = new Map(); // sessionId -> { userId, aadhaar, otp, expiresAt }
const docBlobs = new Map(); // docId -> Buffer (PDF) for local fallback

function addCoCEvent(evidenceId, actor, action, meta = {}) {
  const evt = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    evidenceId,
    actor,
    action,
    timestamp: new Date().toISOString(),
    meta,
  };
  if (!cocEvents.has(evidenceId)) cocEvents.set(evidenceId, []);
  cocEvents.get(evidenceId).push(evt);
  return evt;
}

function signAccessToken(user) {
  return jwt.sign({ sub: user.id, email: user.email, roles: user.roles || ['citizen'] }, JWT_SECRET, { expiresIn: ACCESS_TTL });
}
function signRefreshToken(user) {
  const token = jwt.sign({ sub: user.id, typ: 'refresh' }, JWT_REFRESH_SECRET, { expiresIn: REFRESH_TTL });
  refreshTokens.set(token, user.id);
  return token;
}
function setRefreshCookie(res, token) {
  res.cookie('refresh_token', token, {
    httpOnly: true,
    secure: false, // set true behind HTTPS
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}
function clearRefreshCookie(res) {
  res.clearCookie('refresh_token', { path: '/' });
}

function requireAuth(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'unauthorized' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    return next();
  } catch {
    return res.status(401).json({ error: 'unauthorized' });
  }
}

function requireRole(role) {
  return (req, res, next) => {
    const roles = req.user?.roles || [];
    if (!Array.isArray(roles) || !roles.includes(role)) {
      return res.status(403).json({ error: 'forbidden' });
    }
    next();
  };
}

// Enforce that the user has completed KYC (Aadhaar) for protected operations
function requireKyc(req, res, next) {
  const enforce = String(process.env.REQUIRE_KYC || 'true').toLowerCase() === 'true';
  if (!enforce) return next();
  const email = req.user?.email;
  const user = email ? users.get(email) : null;
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  if (user.kycVerified) return next();
  return res.status(403).json({ error: 'kyc_required' });
}

// Optional auth middleware: parses Bearer token if present, but never blocks.
function optionalAuth(req, _res, next) {
  try {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (token) {
      try {
        const payload = jwt.verify(token, JWT_SECRET);
        req.user = payload;
      } catch {}
    }
  } catch {}
  return next();
}

// Auth endpoints
app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password, roleType, phone, language, consentAccepted, citizenship } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ error: 'name, email, password required' });
  const emailKey = String(email).toLowerCase().trim();
  if (users.has(emailKey)) return res.status(409).json({ error: 'email_exists' });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const passwordHash = await bcrypt.hash(password, 10);
  let roles = ['citizen'];
  const rt = String(roleType || '').toLowerCase();
  if (rt === 'lawyer') roles = ['advocate'];
  else if (rt === 'ngo') roles = ['ngo_agent'];
  else if (rt === 'victim' || rt === 'citizen') roles = ['citizen'];
  // For citizens, capture optional inputs
  const isCitizen = roles.includes('citizen');
  if (isCitizen && consentAccepted !== true) return res.status(400).json({ error: 'consent_required' });
  const user = {
    id,
    name,
    email: emailKey,
    passwordHash,
    roles,
    createdAt: new Date().toISOString(),
    kycVerified: false,
    phone: phone ? String(phone) : null,
    language: language ? String(language) : null, // e.g., 'en' | 'hi'
    consentAt: isCitizen ? new Date().toISOString() : null,
    citizenship: citizenship ? String(citizenship) : null,
  };
  users.set(emailKey, user);
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  setRefreshCookie(res, refreshToken);
  return res.json({ user: { id, name, email: emailKey, roles: user.roles }, accessToken });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email, password required' });
  const emailKey = String(email).toLowerCase().trim();
  const user = users.get(emailKey);
  if (!user) return res.status(401).json({ error: 'invalid_credentials' });
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(401).json({ error: 'invalid_credentials' });
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  setRefreshCookie(res, refreshToken);
  return res.json({ user: { id: user.id, name: user.name, email: user.email, roles: user.roles }, accessToken });
});

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies?.refresh_token;
  if (token) refreshTokens.delete(token);
  clearRefreshCookie(res);
  return res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const email = req.user?.email;
  const user = email ? users.get(email) : null;
  if (!user) return res.status(404).json({ error: 'not_found' });
  return res.json({ user: { id: user.id, name: user.name, email: user.email, roles: user.roles, kycVerified: !!user.kycVerified, phone: user.phone || null, language: user.language || null, consentAt: user.consentAt || null, citizenship: user.citizenship || null } });
});

// KYC status and verify (dev stub)
app.get('/api/kyc/status', requireAuth, (req, res) => {
  const email = req.user?.email;
  const user = email ? users.get(email) : null;
  if (!user) return res.status(404).json({ error: 'not_found' });
  return res.json({ kycVerified: !!user.kycVerified });
});

app.post('/api/kyc/verify', requireAuth, (req, res) => {
  const email = req.user?.email;
  const user = email ? users.get(email) : null;
  if (!user) return res.status(404).json({ error: 'not_found' });
  user.kycVerified = true;
  return res.json({ kycVerified: true });
});

// Aadhaar eKYC (dev stub flow): initiate -> verify OTP
app.post('/api/kyc/aadhaar/initiate', requireAuth, (req, res) => {
  const email = req.user?.email;
  const user = email ? users.get(email) : null;
  if (!user) return res.status(404).json({ error: 'not_found' });
  if ((user.citizenship || 'India') !== 'India') return res.status(400).json({ error: 'invalid_method_for_citizenship', message: 'Use passport KYC for non-Indian citizens' });
  const aadhaar = String(req.body?.aadhaar || '').replace(/\s+/g, '');
  if (!/^\d{12}$/.test(aadhaar)) return res.status(400).json({ error: 'invalid_aadhaar' });
  const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 5 * 60 * 1000;
  kycSessions.set(sessionId, { type: 'aadhaar', userId: user.id, aadhaar, otp, expiresAt });
  // In production: send OTP via Aadhaar eKYC provider; do not return it. For dev, include.
  return res.json({ sessionId, message: 'OTP sent to registered mobile (dev stub)', devOtp: otp });
});

app.post('/api/kyc/aadhaar/verify', requireAuth, (req, res) => {
  const { sessionId, otp } = req.body || {};
  const rec = sessionId ? kycSessions.get(sessionId) : null;
  if (!rec) return res.status(400).json({ error: 'invalid_session' });
  if (rec.type && rec.type !== 'aadhaar') return res.status(400).json({ error: 'wrong_kyc_type' });
  if (Date.now() > rec.expiresAt) {
    kycSessions.delete(sessionId);
    return res.status(400).json({ error: 'otp_expired' });
  }
  if (String(otp) !== String(rec.otp)) return res.status(400).json({ error: 'otp_invalid' });
  // Mark user verified
  const user = [...users.values()].find(u => u.id === rec.userId);
  if (user) user.kycVerified = true;
  kycSessions.delete(sessionId);
  return res.json({ kycVerified: true });
});

// Passport KYC (dev stub) for non-Indian citizens
app.post('/api/kyc/passport/initiate', requireAuth, (req, res) => {
  const email = req.user?.email;
  const user = email ? users.get(email) : null;
  if (!user) return res.status(404).json({ error: 'not_found' });
  if ((user.citizenship || 'India') === 'India') return res.status(400).json({ error: 'invalid_method_for_citizenship', message: 'Use Aadhaar KYC for Indian citizens' });
  const passportNumber = String(req.body?.passportNumber || '').trim();
  const country = String(req.body?.country || user.citizenship || 'Other');
  if (!/^[A-Za-z0-9]{6,9}$/.test(passportNumber)) return res.status(400).json({ error: 'invalid_passport_number' });
  const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 5 * 60 * 1000;
  kycSessions.set(sessionId, { type: 'passport', userId: user.id, passportNumber, country, otp, expiresAt });
  // In production: call passport verification provider / MRZ OCR. Dev returns OTP.
  return res.json({ sessionId, message: 'Verification code sent (dev stub)', devOtp: otp });
});

app.post('/api/kyc/passport/verify', requireAuth, (req, res) => {
  const { sessionId, otp } = req.body || {};
  const rec = sessionId ? kycSessions.get(sessionId) : null;
  if (!rec) return res.status(400).json({ error: 'invalid_session' });
  if (rec.type && rec.type !== 'passport') return res.status(400).json({ error: 'wrong_kyc_type' });
  if (Date.now() > rec.expiresAt) {
    kycSessions.delete(sessionId);
    return res.status(400).json({ error: 'otp_expired' });
  }
  if (String(otp) !== String(rec.otp)) return res.status(400).json({ error: 'otp_invalid' });
  const user = [...users.values()].find(u => u.id === rec.userId);
  if (user) user.kycVerified = true;
  kycSessions.delete(sessionId);
  return res.json({ kycVerified: true });
});

app.post('/api/auth/refresh', (req, res) => {
  const token = req.cookies?.refresh_token;
  if (!token) return res.status(401).json({ error: 'no_refresh' });
  if (!refreshTokens.has(token)) return res.status(401).json({ error: 'invalid_refresh' });
  try {
    const payload = jwt.verify(token, JWT_REFRESH_SECRET);
    // Lookup user by id
    const user = [...users.values()].find(u => u.id === payload.sub);
    if (!user) return res.status(401).json({ error: 'invalid_refresh' });
    const accessToken = signAccessToken(user);
    return res.json({ accessToken });
  } catch {
    return res.status(401).json({ error: 'invalid_refresh' });
  }
});

// Presign endpoint: real S3 when env available, otherwise stub response
app.post('/api/presign', requireAuth, requireKyc, async (req, res) => {
  try {
    const { sha256, mime, size } = req.body || {};
    if (!sha256 || !mime || !size) {
      return res.status(400).json({ error: 'sha256, mime, size are required' });
    }

    const isVideo = /^video\//i.test(mime);
    const maxSize = isVideo ? 200 * 1024 * 1024 : 50 * 1024 * 1024;
    if (size > maxSize) {
      return res.status(413).json({ error: `File too large. Max ${isVideo ? '200MB (video)' : '50MB'}` });
    }

    const key = `uploads/${Date.now()}-${Math.random().toString(36).slice(2)}`;

    if (s3 && bucket) {
      // Real presigned POST with SSE-KMS and constraints
      const conditions = [
        ['content-length-range', 1, maxSize],
        ['eq', '$Content-Type', mime],
        ['eq', '$x-amz-meta-sha256', sha256],
      ];
      if (kmsKeyId) {
        conditions.push(['eq', '$x-amz-server-side-encryption', 'aws:kms']);
        conditions.push(['eq', '$x-amz-server-side-encryption-aws-kms-key-id', kmsKeyId]);
      }

      const presign = await createPresignedPost(s3, {
        Bucket: bucket,
        Key: key,
        Conditions: conditions,
        Fields: {
          'Content-Type': mime,
          'x-amz-meta-sha256': sha256,
          ...(kmsKeyId
            ? {
                'x-amz-server-side-encryption': 'aws:kms',
                'x-amz-server-side-encryption-aws-kms-key-id': kmsKeyId,
              }
            : {}),
        },
        Expires: 60, // seconds
      });
      return res.json({ url: presign.url, fields: presign.fields, key, maxSize });
    }

    // Stub fallback
    return res.json({
      url: 'https://example-bucket.s3.amazonaws.com',
      fields: {
        key,
        'x-amz-algorithm': 'AWS4-HMAC-SHA256',
        'x-amz-credential': '<stubbed-credential>',
        'x-amz-date': new Date().toISOString().replace(/[:-]|\..+/g, ''),
        'x-amz-signature': '<stubbed-signature>'
      },
      key,
      maxSize
    });
  } catch (err) {
    console.error('presign error', err);
    return res.status(500).json({ error: 'presign_failed' });
  }
});

// Gemini chat proxy with simple retries and timeout
app.post('/api/chat', optionalAuth, async (req, res) => {
  const { message, country, caseId } = req.body || {};
  const juris = String(country || 'India');
  const apiKey = process.env.GEMINI_API_KEY;
  // If a caseId is provided and exists, optionally append the user message to the transcript for continuity
  let caseRef = null;
  if (caseId && cases.has(caseId)) {
    caseRef = cases.get(caseId);
    const prev = String(caseRef.transcript || '').trim();
    const appended = [prev, `user: ${String(message || '').trim()}`].filter(Boolean).join('\n');
    caseRef.transcript = appended;
    caseRef.updatedAt = new Date().toISOString();
  }

  if (!apiKey) {
    const stub = `Stubbed legal assistant response for ${juris}: ${message || ''}`;
    if (caseRef) {
      caseRef.transcript = [String(caseRef.transcript || '').trim(), `assistant: ${stub}`].filter(Boolean).join('\n');
      caseRef.updatedAt = new Date().toISOString();
    }
    return res.json({ reply: stub });
  }
  try {
    const chatContext = caseRef ? (caseRef.transcript || '') : '';
    const instruction = `Jurisdiction: ${juris}\n\nConversation so far:\n${chatContext}\n\nNew user message:\n${String(message || '')}\n\nAssistant:`;
    const reply = await geminiGenerateText(instruction, juris);
    if (caseRef) {
      caseRef.transcript = [String(caseRef.transcript || '').trim(), `assistant: ${reply}`].filter(Boolean).join('\n');
      caseRef.updatedAt = new Date().toISOString();
      // Fire-and-forget: auto-extract details from updated transcript and compute questions
      (async () => {
        try {
          const transcript = caseRef.transcript || '';
          const existing = caseRef.details || {};
          const jurisdiction = String(existing?.jurisdiction || existing?.summary?.jurisdiction || 'India');
          const prompt = `You are a legal intake assistant for ${jurisdiction} jurisdiction. Read the user's conversation transcript (user and assistant messages). Extract structured case details commonly required for filing.\n\nRespond ONLY in JSON with a top-level key 'details' whose value is an object with the following optional keys (omit keys you cannot infer):\n{\n  "jurisdiction": string,\n  "incidentDate": string | null,\n  "incidentTime": string | null,\n  "location": string | null,\n  "policeStation": string | null,\n  "sections": string[] | null,\n  "victimName": string | null,\n  "accusedName": string | null,\n  "parties": string[] | null,\n  "contactPhone": string | null,\n  "contactEmail": string | null,\n  "witnesses": string[] | null,\n  "description": string | null\n}\n\nTranscript:\n\n${transcript}`;
          const out = await geminiGenerateJson(prompt, jurisdiction);
          const det = (out && typeof out === 'object' && out.details && typeof out.details === 'object') ? out.details : {};
          const merged = { ...(existing || {}) };
          for (const [k, v] of Object.entries(det)) {
            const cur = merged[k];
            const isEmpty = cur === undefined || cur === null || (typeof cur === 'string' && cur.trim() === '') || (Array.isArray(cur) && cur.length === 0);
            if (isEmpty) merged[k] = v;
          }
          caseRef.details = merged;
          caseRef.status = 'details_autofilled';
          caseRef.updatedAt = new Date().toISOString();
          // Precompute clarifying questions
          try {
            const qPrompt = `You are a legal intake assistant for ${jurisdiction} jurisdiction. Based on the incident transcript and existing details, ask concise questions to collect missing information needed for filing (names, dates, location, police station, sections if applicable, contact, witness info). Respond ONLY in JSON with: questions: Array<{ key: string, label: string, type: 'text'|'date'|'number'|'boolean', required: boolean }>. Transcript: \n\n${transcript}\n\nExistingDetails:\n${JSON.stringify(merged)}`;
            const qOut = await geminiGenerateJson(qPrompt, jurisdiction);
            const questions = Array.isArray(qOut?.questions) ? qOut.questions : [];
            caseRef.ai = caseRef.ai || {};
            caseRef.ai.questions = questions;
            caseRef.ai.questionsAt = new Date().toISOString();
          } catch (qe) {
            console.error('chat->questions precompute error', qe?.message || qe);
          }
        } catch (e) {
          console.error('chat->auto-extract details error', e?.message || e);
        }
      })();
    }
    return res.json({ reply });
  } catch (e) {
    console.error('gemini error', e);
    return res.status(502).json({ error: 'llm_unavailable', detail: e?.message || String(e) });
  }
});

// Evidence registry (dev in-memory)
app.post('/api/evidence', requireAuth, requireKyc, (req, res) => {
  const { sha256, key, mime, size, caseId } = req.body || {};
  if (!sha256 || !key) return res.status(400).json({ error: 'sha256 and key are required' });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const record = { id, sha256, key, mime: mime || null, size: size || null, caseId: caseId || null, docType: (req.body?.docType || null), createdAt: new Date().toISOString() };
  evidences.set(id, record);
  const evt = addCoCEvent(id, 'system', 'EVIDENCE_UPLOADED', { sha256, key });
  if (caseId && cases.has(caseId)) {
    const c = cases.get(caseId);
    c.evidenceIds.push(id);
    c.updatedAt = new Date().toISOString();
  }
  return res.json({ evidence: record, events: [evt] });
});

app.get('/api/evidence/:id', requireAuth, requireKyc, (req, res) => {
  const e = evidences.get(req.params.id);
  if (!e) return res.status(404).json({ error: 'not_found' });
  return res.json({ evidence: e, events: cocEvents.get(req.params.id) || [] });
});

// Serve locally stored PDFs (fallback when S3 not configured)
app.get('/api/docs/:id', requireAuth, requireKyc, (req, res) => {
  const b = docBlobs.get(req.params.id);
  if (!b) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="document.pdf"');
  return res.end(b);
});

// Update evidence docType
app.put('/api/evidence/:id/doc-type', requireAuth, requireKyc, (req, res) => {
  const e = evidences.get(req.params.id);
  if (!e) return res.status(404).json({ error: 'not_found' });
  e.docType = req.body?.docType || null;
  return res.json({ evidence: e });
});

// Case flow endpoints (dev in-memory)
app.post('/api/cases', requireAuth, requireKyc, (req, res) => {
  const userId = req.user?.sub;
  const creatorRoles = Array.isArray(req.user?.roles) ? req.user.roles : [];
  const createdByRole = creatorRoles[0] || 'citizen';
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const client = typeof req.body?.client === 'object' && req.body.client ? {
    name: req.body.client.name || null,
    phone: req.body.client.phone || null,
    email: req.body.client.email || null,
    aadhaarLast4: req.body.client.aadhaarLast4 || null,
  } : null;
  const c = {
    id,
    userId,
    createdBy: userId,
    createdByRole,
    phase: 'draft',
    client,
    status: 'draft',
    transcript: '',
    draft: '',
    evidenceIds: [],
    ai: { improvements: [], strictActionSteps: [] },
    details: {},
    documents: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  cases.set(id, c);
  return res.json({ case: c });
});

// Generate dynamic questions to fill missing details needed for filing
app.post('/api/cases/:id/questions', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  try {
    // Return cached questions if we have them
    if (c.ai && Array.isArray(c.ai.questions) && c.ai.questions.length) {
      return res.json({ questions: c.ai.questions });
    }
    const transcript = c.transcript || '';
    const existing = JSON.stringify(c.details || {});
    const prompt = `You are a legal intake assistant for India jurisdiction. Based on the incident transcript and existing details, ask concise questions to collect missing information needed for filing (names, dates, location, police station, sections if applicable, contact, witness info). Respond ONLY in JSON with: questions: Array<{ key: string, label: string, type: 'text'|'date'|'number'|'boolean', required: boolean }>. Transcript: \n\n${transcript}\n\nExistingDetails:\n${existing}`;
    const out = await geminiGenerateJson(prompt);
    const questions = Array.isArray(out?.questions) ? out.questions : [];
    c.ai = c.ai || {};
    c.ai.questions = questions;
    c.ai.questionsAt = new Date().toISOString();
    c.status = 'questions_ready';
    c.updatedAt = new Date().toISOString();
    return res.json({ questions });
  } catch (e) {
    console.error('questions error', e);
    return res.status(502).json({ error: 'ai_unavailable', detail: e?.message || String(e) });
  }
});

// Generate a structured case summary (facts, issues, jurisdiction, parties, timeline)
app.post('/api/cases/:id/summary', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  try {
    const transcript = c.transcript || '';
    const details = JSON.stringify(c.details || {});
    const prompt = `You are a legal intake assistant. Read the incident transcript and details, then return ONLY JSON with keys: facts (string[]), issues (string[]), jurisdiction (string), parties (string[]), timeline (string). Transcript:\n\n${transcript}\n\nDetails:\n${details}`;
    const out = await geminiGenerateJson(prompt);
    const summary = {
      facts: Array.isArray(out?.facts) ? out.facts : [],
      issues: Array.isArray(out?.issues) ? out.issues : [],
      jurisdiction: String(out?.jurisdiction || c.details?.jurisdiction || 'India'),
      parties: Array.isArray(out?.parties) ? out.parties : [],
      timeline: String(out?.timeline || ''),
    };
    c.details = { ...(c.details || {}), summary };
    c.phase = 'draft_summary';
    c.status = 'draft_summary';
    c.updatedAt = new Date().toISOString();
    return res.json({ summary });
  } catch (e) {
    console.error('summary error', e);
    return res.status(502).json({ error: 'ai_unavailable', detail: e?.message || String(e) });
  }
});

// Save provided case details (answers)
app.post('/api/cases/:id/details', requireAuth, requireKyc, (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  const payload = req.body || {};
  if (typeof payload !== 'object') return res.status(400).json({ error: 'invalid_details' });
  c.details = { ...(c.details || {}), ...payload };
  c.phase = 'details_saved';
  c.status = 'details_saved';
  c.updatedAt = new Date().toISOString();
  // Fire-and-forget background summarization and notification
  (async () => {
    try {
      const transcript = c.transcript || '';
      const details = JSON.stringify(c.details || {});
      const prompt = `You are a legal intake assistant. Read the incident transcript and details, then return ONLY JSON with keys: facts (string[]), issues (string[]), jurisdiction (string), parties (string[]), timeline (string). Transcript:\n\n${transcript}\n\nDetails:\n${details}`;
      const out = await geminiGenerateJson(prompt);
      const summary = {
        facts: Array.isArray(out?.facts) ? out.facts : [],
        issues: Array.isArray(out?.issues) ? out.issues : [],
        jurisdiction: String(out?.jurisdiction || c.details?.jurisdiction || 'India'),
        parties: Array.isArray(out?.parties) ? out.parties : [],
        timeline: String(out?.timeline || ''),
      };
      c.details = { ...(c.details || {}), summary };
      c.phase = 'draft_summary';
      c.status = 'draft_summary';
      c.updatedAt = new Date().toISOString();
      // Notify
      const note = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        userId: c.userId,
        type: 'info',
        message: 'Case summary ready',
        read: false,
        createdAt: new Date().toISOString(),
      };
      const list = notifications.get(c.userId) || [];
      list.push(note);
      notifications.set(c.userId, list);
    } catch (e) {
      console.error('auto-summary error', e?.message || e);
    }
  })();
  return res.json({ details: c.details });
});

// Generate multiple filing documents using transcript + details
app.post('/api/cases/:id/generate-docs', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  try {
    const transcript = c.transcript || '';
    const draft = c.draft || '';
    const summary = c?.details?.summary || {};
    const jurisdiction = String(summary?.jurisdiction || c?.details?.jurisdiction || 'India');
    const details = JSON.stringify(c.details || {});
    let improvements = Array.isArray(c?.ai?.improvements) ? c.ai.improvements : [];
    let strictSteps = Array.isArray(c?.ai?.strictActionSteps) ? c.ai.strictActionSteps : [];
    let analysis = c?.ai?.analysis || {};
    let solutionSummary = String(analysis?.solutionSummary || '');
    let stepsToFiling = Array.isArray(analysis?.stepsToFiling) ? analysis.stepsToFiling : [];
    let requiredDocuments = Array.isArray(analysis?.requiredDocuments) ? analysis.requiredDocuments : [];

    // Ensure analysis exists so strict steps and required docs are grounded
    if (!(solutionSummary || stepsToFiling.length || requiredDocuments.length)) {
      try {
        const aPrompt = `You are a legal assistant. Analyze the user's incident transcript and produce: solutionSummary (string), stepsToFiling (string[]), requiredDocuments (string[]). Respond ONLY in JSON. Transcript: \n\n${transcript}`;
        const aOut = await geminiGenerateJson(aPrompt);
        analysis = {
          solutionSummary: String(aOut?.solutionSummary || ''),
          stepsToFiling: Array.isArray(aOut?.stepsToFiling) ? aOut.stepsToFiling : [],
          requiredDocuments: Array.isArray(aOut?.requiredDocuments) ? aOut.requiredDocuments : [],
        };
        c.ai = c.ai || {};
        c.ai.analysis = analysis;
        c.status = 'analysis_ready';
        c.updatedAt = new Date().toISOString();
        solutionSummary = analysis.solutionSummary;
        stepsToFiling = analysis.stepsToFiling;
        requiredDocuments = analysis.requiredDocuments;
      } catch (e) {
        console.error('generate-docs auto-analysis error', e?.message || e);
      }
    }

    // Ensure improvements and strict steps exist
    if (!(improvements.length || strictSteps.length)) {
      try {
        const iPrompt = `You are a legal intake and drafting assistant. Using transcript, structured details, and prior analysis, suggest practical improvements to the draft and strict action guidelines tailored to the case. Respond ONLY in JSON with keys: improvements (string[]), strictActionSteps (string[]).\n\nTranscript:\n\n${transcript}\n\nDetails JSON:\n${details}\n\nAnalysis (solutionSummary, stepsToFiling, requiredDocuments):\n${JSON.stringify(analysis || {})}`;
        const iOut = await geminiGenerateJson(iPrompt);
        improvements = Array.isArray(iOut?.improvements) ? iOut.improvements : [];
        strictSteps = Array.isArray(iOut?.strictActionSteps) ? iOut.strictActionSteps : [];
        c.ai = { ...(c.ai || {}), improvements, strictActionSteps: strictSteps };
        c.status = 'improvements_ready';
        c.updatedAt = new Date().toISOString();
      } catch (e) {
        console.error('generate-docs auto-improvements error', e?.message || e);
      }
    }

    const prompt = `You are a legal drafting assistant. Jurisdiction: ${jurisdiction}.
Use ALL provided context to generate key filing documents tailored to this case.

Context:
- Transcript (user + assistant snippets):\n${transcript}
- Current Draft (if any):\n${draft}
- Structured Details JSON:\n${details}
- Summary (facts, issues, parties, timeline):\n${JSON.stringify(summary || {})}
- Assistant Improvements (bullet points):\n${JSON.stringify(improvements || [])}
- Strict Action Steps (from assistant):\n${JSON.stringify(strictSteps || [])}
- Analysis: solutionSummary=${JSON.stringify(solutionSummary)}, stepsToFiling=${JSON.stringify(stepsToFiling)}, requiredDocuments=${JSON.stringify(requiredDocuments)}

Output Requirements (JSON ONLY):
Return: { documents: Array<{ type: string, title: string, content: string }> }
For content of each document:
1) Write a clear, formal draft tailored to the jurisdiction.
2) Add a section: "Required Attachments Checklist" using the requiredDocuments list (if applicable to that doc type). Use ✓ boxes.
3) Add a section: "Next Steps (Strict Action)" consolidating strictActionSteps and stepsToFiling into concrete, ordered steps.
4) Include placeholders for any missing data (e.g., <Police Station>, <Date>, <Witness Name>), and keep tone professional.
5) If any sections are not applicable, still include the heading and state 'None' to keep structure consistent.
6) Prefer citing relevant sections/statutes for ${jurisdiction} where appropriate.`;

    const out = await geminiGenerateJson(prompt);
    const docs = Array.isArray(out?.documents) ? out.documents : [];

    // Persist PDFs to storage and return signed URLs
    const files = [];
    for (const d of docs) {
      const meta = await savePdfToStorage({ caseId: c.id, title: d.title || d.type || 'Document', content: d.content || '', type: d.type || 'document' });
      files.push({ type: d.type || 'document', title: d.title || 'Document', ...meta });
    }
    c.documents = docs; // store metadata/content JSON
    c.files = files; // store storage info
    c.status = 'docs_ready';
    c.updatedAt = new Date().toISOString();

    // Notify user that documents are ready
    const note = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      userId: c.userId,
      type: 'success',
      message: 'Your documents are ready for download',
      read: false,
      createdAt: new Date().toISOString(),
    };
    const list = notifications.get(c.userId) || [];
    list.push(note);
    notifications.set(c.userId, list);

    return res.json({ documents: docs, files });
  } catch (e) {
    console.error('generate-docs error', e);
    return res.status(502).json({ error: 'ai_unavailable', detail: e?.message || String(e) });
  }
});

// List generated documents for a case with fresh signed URLs
app.get('/api/cases/:id/documents', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  const files = Array.isArray(c.files) ? c.files : [];
  const refreshed = [];
  for (const f of files) {
    if (f.storage === 's3' && s3 && bucket && f.key) {
      try {
        const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: f.key }), { expiresIn: 60 });
        refreshed.push({ ...f, url });
      } catch {
        refreshed.push(f);
      }
    } else {
      refreshed.push(f);
    }
  }
  return res.json({ files: refreshed, documents: c.documents || [] });
});

// Generate improvements and strict action guidelines without changing draft
app.post('/api/cases/:id/improvements', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  try {
    const transcript = c.transcript || '';
    const details = JSON.stringify(c.details || {});
    const analysis = c?.ai?.analysis || {};
    const prompt = `You are a legal intake and drafting assistant. Using transcript, structured details, and prior analysis, suggest practical improvements to the draft and strict action guidelines tailored to the case. Respond ONLY in JSON with keys: improvements (string[]), strictActionSteps (string[]).

Transcript:\n\n${transcript}

Details JSON:\n${details}

Analysis (solutionSummary, stepsToFiling, requiredDocuments):\n${JSON.stringify(analysis || {})}`;
    const out = await geminiGenerateJson(prompt);
    const improvements = Array.isArray(out?.improvements) ? out.improvements : [];
    const steps = Array.isArray(out?.strictActionSteps) ? out.strictActionSteps : [];
    c.ai = { ...(c.ai || {}), improvements, strictActionSteps: steps };
    c.status = 'improvements_ready';
    c.updatedAt = new Date().toISOString();
    return res.json({ improvements, strictActionSteps: steps });
  } catch (e) {
    console.error('improvements error', e);
    return res.status(502).json({ error: 'ai_unavailable', detail: e?.message || String(e) });
  }
});

app.get('/api/cases/:id', requireAuth, requireKyc, (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  const evs = c.evidenceIds.map(eid => evidences.get(eid)).filter(Boolean);
  return res.json({ case: c, evidences: evs });
});

app.put('/api/cases/:id/transcript', requireAuth, requireKyc, (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  c.transcript = String(req.body?.content || '');
  c.updatedAt = new Date().toISOString();
  // Fire-and-forget: auto-extract structured details from transcript and assistant chat
  (async () => {
    try {
      const transcript = c.transcript || '';
      const existing = c.details || {};
      const jurisdiction = String(existing?.jurisdiction || existing?.summary?.jurisdiction || 'India');
      const prompt = `You are a legal intake assistant for ${jurisdiction} jurisdiction. Read the user's conversation transcript (user and assistant messages). Extract structured case details commonly required for filing.

Respond ONLY in JSON with a top-level key 'details' whose value is an object with the following optional keys (omit keys you cannot infer):
{
  "jurisdiction": string,
  "incidentDate": string | null,            // YYYY-MM-DD if known
  "incidentTime": string | null,            // HH:MM or human-readable if known
  "location": string | null,                // city/area details
  "policeStation": string | null,
  "sections": string[] | null,              // relevant legal sections/acts
  "victimName": string | null,
  "accusedName": string | null,
  "parties": string[] | null,
  "contactPhone": string | null,
  "contactEmail": string | null,
  "witnesses": string[] | null,
  "description": string | null              // concise incident summary
}

Transcript:\n\n${transcript}`;
      // Try to get JSON; ignore failures silently
      const out = await geminiGenerateJson(prompt);
      const det = (out && typeof out === 'object' && out.details && typeof out.details === 'object') ? out.details : {};
      // Merge without clobbering non-empty existing values
      const merged = { ...(existing || {}) };
      for (const [k, v] of Object.entries(det)) {
        const cur = merged[k];
        const isEmpty = cur === undefined || cur === null || (typeof cur === 'string' && cur.trim() === '') || (Array.isArray(cur) && cur.length === 0);
        if (isEmpty) merged[k] = v;
      }
      c.details = merged;
      c.status = 'details_autofilled';
      c.updatedAt = new Date().toISOString();
      // Precompute clarifying questions based on updated details
      try {
        const qPrompt = `You are a legal intake assistant for ${jurisdiction} jurisdiction. Based on the incident transcript and existing details, ask concise questions to collect missing information needed for filing (names, dates, location, police station, sections if applicable, contact, witness info). Respond ONLY in JSON with: questions: Array<{ key: string, label: string, type: 'text'|'date'|'number'|'boolean', required: boolean }>. Transcript: \n\n${transcript}\n\nExistingDetails:\n${JSON.stringify(merged)}`;
        const qOut = await geminiGenerateJson(qPrompt);
        const questions = Array.isArray(qOut?.questions) ? qOut.questions : [];
        c.ai = c.ai || {};
        c.ai.questions = questions;
        c.ai.questionsAt = new Date().toISOString();
      } catch (qe) {
        console.error('transcript->questions precompute error', qe?.message || qe);
      }
    } catch (e) {
      console.error('auto-extract details error', e?.message || e);
    }
  })();
  return res.json({ case: c });
});

app.put('/api/cases/:id/draft', requireAuth, requireKyc, (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  c.draft = String(req.body?.content || '');
  c.updatedAt = new Date().toISOString();
  return res.json({ case: c });
});

async function geminiGenerateJson(prompt, jurisdiction) {
  // Orchestrate every call as an AI Lawyer Assistant (strict JSON)
  prompt = wrapLawyerPromptJson(String(prompt || ''), jurisdiction || process.env.DEFAULT_JURISDICTION || 'India');
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('missing_gemini_key');
  const preferred = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const models = [preferred, 'gemini-1.5-flash', 'gemini-1.5-flash-8b'];
  const versions = [String(process.env.GEMINI_API_VERSION || 'v1beta'), 'v1'];
  let lastErr = null;
  for (const version of versions) {
    for (const model of models) {
      const url = `https://generativelanguage.googleapis.com/${version}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const body = {
        contents: [{ role: 'user', parts: [{ text: String(prompt || '') }]}],
        generationConfig: {
          temperature: 0.3,
          topP: 0.9,
          maxOutputTokens: 2048,
          // REST often expects snake_case; SDKs use camelCase. Send both for safety.
          responseMimeType: 'application/json',
          response_mime_type: 'application/json'
        }
      };
      try {
        const controller = new AbortController();
        const to = setTimeout(() => controller.abort(), 20000);
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Accept-Encoding': 'identity', 'Connection': 'close' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(to);
        const j = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const msg = j?.error?.message || `HTTP ${resp.status}`;
          throw new Error(msg);
        }
        const text = j?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (!text) throw new Error('empty_response');
        try {
          console.info('[gemini] success', { model, version });
          return JSON.parse(text);
        } catch (e) {
          // If model did not honor JSON, return raw text in a standard shape
          return { draft: text || '', improvements: [], strictActionSteps: [] };
        }
      } catch (e) {
        lastErr = e;
        console.error('geminiGenerateJson error', { version, model, message: e?.message || String(e) });
        // try next model/version
      }
    }
  }
  if (lastErr) throw lastErr;
  throw new Error('llm_failed');
}

// Generate case draft with Gemini
app.post('/api/cases/:id/generate-draft', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  try {
    const transcript = c.transcript || '';
    const prompt = `You are a legal drafting assistant for India jurisdiction. Read the user's incident transcript and write a clear, concise complaint draft suitable for initial filing. Also list concrete improvements to ask the user, and list the steps required to pursue the strictest lawful action (e.g., police FIR, IPC sections if applicable, evidence checklist). Respond ONLY in JSON with keys: draft (string), improvements (string[]), strictActionSteps (string[]). Transcript:\n\n${transcript}`;
    const out = await geminiGenerateJson(prompt);
    c.draft = String(out?.draft || '');
    c.ai = {
      improvements: Array.isArray(out?.improvements) ? out.improvements : [],
      strictActionSteps: Array.isArray(out?.strictActionSteps) ? out.strictActionSteps : [],
    };
    c.updatedAt = new Date().toISOString();
    return res.json({ case: c, draft: c.draft, improvements: c.ai.improvements, strictActionSteps: c.ai.strictActionSteps });
  } catch (e) {
    console.error('generate-draft error', e);
    return res.status(502).json({ error: 'ai_unavailable' });
  }
});

// Improve existing draft with Gemini
app.post('/api/cases/:id/improve-draft', requireAuth, requireKyc, async (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  try {
    const transcript = c.transcript || '';
    const draft = c.draft || '';
    const prompt = `You are a legal drafting assistant for India jurisdiction. Improve the user's existing complaint draft based on the incident transcript, fixing clarity, structure, and adding missing critical elements. Respond ONLY in JSON with keys: draft (string), improvements (string[]), strictActionSteps (string[]). Transcript:\n\n${transcript}\n\nCurrentDraft:\n\n${draft}`;
    const out = await geminiGenerateJson(prompt);
    c.draft = String(out?.draft || draft);
    c.ai = {
      improvements: Array.isArray(out?.improvements) ? out.improvements : (c.ai?.improvements || []),
      strictActionSteps: Array.isArray(out?.strictActionSteps) ? out.strictActionSteps : (c.ai?.strictActionSteps || []),
    };
    c.updatedAt = new Date().toISOString();
    return res.json({ case: c, draft: c.draft, improvements: c.ai.improvements, strictActionSteps: c.ai.strictActionSteps });
  } catch (e) {
    console.error('improve-draft error', e);
    return res.status(502).json({ error: 'ai_unavailable' });
  }
});

// Analyze case from transcript and prescribe solution and required documents
app.post('/api/cases/:id/analyze', requireAuth, requireKyc, async (req, res) => {
const c = cases.get(req.params.id);
if (!c) return res.status(404).json({ error: 'not_found' });
try {
  const transcript = c.transcript || '';
  const prompt = `You are a legal assistant. Analyze the user's incident transcript and produce: solutionSummary (string), stepsToFiling (string[]), requiredDocuments (string[]). Respond ONLY in JSON. Transcript: \n\n${transcript}`;
  const out = await geminiGenerateJson(prompt);
  const analysis = {
    solutionSummary: String(out?.solutionSummary || ''),
    stepsToFiling: Array.isArray(out?.stepsToFiling) ? out.stepsToFiling : [],
    requiredDocuments: Array.isArray(out?.requiredDocuments) ? out.requiredDocuments : [],
  };
  c.ai = c.ai || {};
  c.ai.analysis = analysis;
  c.status = 'analysis_ready';
  // Precompute clarifying questions and cache for Details page
  try {
    const existing = JSON.stringify(c.details || {});
    const qPrompt = `You are a legal intake assistant for India jurisdiction. Based on the incident transcript and existing details, ask concise questions to collect missing information needed for filing (names, dates, location, police station, sections if applicable, contact, witness info). Respond ONLY in JSON with: questions: Array<{ key: string, label: string, type: 'text'|'date'|'number'|'boolean', required: boolean }>. Transcript: \n\n${transcript}\n\nExistingDetails:\n${existing}`;
    const qOut = await geminiGenerateJson(qPrompt);
    const questions = Array.isArray(qOut?.questions) ? qOut.questions : [];
    c.ai.questions = questions;
    c.ai.questionsAt = new Date().toISOString();
  } catch (qe) {
    console.error('analyze->questions precompute error', qe?.message || qe);
  }
  c.updatedAt = new Date().toISOString();
  return res.json({ analysis, case: c, questions: c.ai?.questions || [] });
} catch (e) {
  console.error('analyze error', e);
  return res.status(502).json({ error: 'ai_unavailable' });
}
});

// Append to Rust vault (stub)
app.post('/api/vault/append', requireAuth, requireKyc, (req, res) => {
  const { evidenceId } = req.body || {};
  const e = evidences.get(evidenceId);
  if (!e) return res.status(404).json({ error: 'evidence_not_found' });
  const attestation = `VAULT-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  addCoCEvent(evidenceId, 'vault', 'EVIDENCE_VAULT_APPENDED', { attestation });
  return res.json({ attestation });
});

// Emergency Vault Anchor (simulated Rust Vault + IPFS + chain anchoring).
// Auth required, but KYC not required so users can anchor in emergencies.
app.post('/api/vault/anchor', requireAuth, (req, res) => {
  try {
    const { sha256, mime, size } = req.body || {};
    if (!sha256) return res.status(400).json({ error: 'sha256_required' });
    const isVideo = typeof mime === 'string' && /^video\//i.test(mime);
    const maxSize = isVideo ? 200 * 1024 * 1024 : 50 * 1024 * 1024;
    if (typeof size === 'number' && size > maxSize) {
      return res.status(413).json({ error: `File too large. Max ${isVideo ? '200MB (video)' : '50MB'}` });
    }
    const immutableId = `IMM-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const ipfsCid = `bafy${String(sha256).slice(0, 20)}`; // stubbed
    const chainTxId = `0x${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
    const anchoredAt = new Date().toISOString();
    // Record a minimal evidence entry
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const record = {
      id,
      sha256: String(sha256),
      key: `vault/${immutableId}`,
      mime: mime || null,
      size: size || null,
      caseId: null,
      docType: 'emergency',
      anchor: { immutableId, ipfsCid, chainTxId, anchoredAt },
      createdAt: anchoredAt,
    };
    evidences.set(id, record);
    const evt = addCoCEvent(id, 'vault', 'VAULT_ANCHORED', { immutableId, ipfsCid, chainTxId });
    // Notify user
    const uid = req.user?.sub;
    const list = notifications.get(uid) || [];
    const note = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      userId: uid,
      type: 'emergency_anchor',
      message: `Emergency anchor created: ${immutableId}`,
      read: false,
      createdAt: anchoredAt,
    };
    list.push(note);
    notifications.set(uid, list);
    return res.json({ immutableId, ipfsCid, chainTxId, anchoredAt, evidenceId: id, metadata: { sha256, mime: mime || null, size: size || null } });
  } catch (e) {
    return res.status(500).json({ error: 'anchor_failed' });
  }
});
// Filing engine submit (stub)
app.post('/api/cases/:id/submit', requireAuth, requireKyc, (req, res) => {
  const c = cases.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'not_found' });
  c.status = 'submitted';
  c.updatedAt = new Date().toISOString();
  const submissionId = `SUB-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return res.json({ submissionId, filedAt: new Date().toISOString(), case: c });
});

app.listen(PORT, () => {
  console.log(`BFF listening on http://localhost:${PORT}`);
});
