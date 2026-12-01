const {createHash} = require('node:crypto');
const {createClerkClient} = require('@clerk/backend');

const CATEGORIES = {
  'youtube-task':'Video liking / engagement tasks',
  'deposit-data-entry':'Data entry deposit scams',
  reshipping:'Package reshipping schemes',
  'fake-check':'Fake check / equipment purchase scams',
  'identity-harvesting':'Early identity or banking data requests',
  'crypto-task':'Crypto / payment task scams',
  other:'Other employment fraud'
};
const TYPES = new Set(['phone','telegram','upi','domain','crypto']);
const authorizedParties = [
  'https://jobshield-fake-job-detection.vercel.app',
  'https://jobshield-fake-job-detection-simoneanand0-web.vercel.app',
  'http://localhost:3000', 'http://localhost:5173'
];

const hash = value => createHash('sha256').update(value).digest('hex');
const redisKey = (...parts) => `jobshield:intel:${parts.join(':')}`;

function redisConfigured() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return Boolean(url && token);
}

async function redis(...command) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  const response = await fetch(url, {
    method:'POST',
    headers:{authorization:`Bearer ${token}`, 'content-type':'application/json'},
    body:JSON.stringify(command), signal:AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error('Threat intelligence storage is unavailable.');
  const body = await response.json();
  if (body.error) throw new Error('Threat intelligence storage is unavailable.');
  return body.result;
}

async function authenticate(req) {
  const secretKey = process.env.CLERK_SECRET_KEY;
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || process.env.CLERK_PUBLISHABLE_KEY;
  const bearer = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!secretKey || !publishableKey || !bearer) return null;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const proto = String(req.headers['x-forwarded-proto'] || (host.startsWith('localhost') ? 'http' : 'https')).split(',')[0].trim();
  if (!host) return null;
  const headers = new Headers({authorization:`Bearer ${bearer[1]}`});
  if (req.headers.origin) headers.set('origin', String(req.headers.origin));
  const request = new Request(new URL(req.url || '/api/threat-intel', `${proto}://${host}`), {method:req.method, headers});
  const clerk = createClerkClient({secretKey, publishableKey});
  const state = await clerk.authenticateRequest(request, {authorizedParties});
  if (!state.isAuthenticated) return null;
  const auth = state.toAuth();
  let email = '';
  if (process.env.THREAT_INTEL_ADMIN_EMAILS) {
    const profile = await clerk.users.getUser(auth.userId);
    email = profile.primaryEmailAddress?.emailAddress || profile.emailAddresses?.[0]?.emailAddress || '';
  }
  return {userId:auth.userId, email:email.toLowerCase()};
}

function normalizeIndicator(type, raw) {
  let value = String(raw || '').trim();
  if (!TYPES.has(type) || value.length < 3 || value.length > 256 || /[\r\n\0]/.test(value)) return null;
  if (type === 'domain') {
    try { value = new URL(value.includes('://') ? value : `https://${value}`).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, ''); }
    catch { return null; }
    if (value.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return null;
  } else if (type === 'phone') {
    value = value.replace(/[\s().-]/g, '');
    if (!/^\+?[1-9]\d{6,14}$/.test(value)) return null;
  } else if (type === 'telegram') {
    value = value.replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{5,32}$/.test(value)) return null;
  } else if (type === 'upi') {
    value = value.toLowerCase();
    if (!/^[a-z0-9._-]{2,100}@[a-z0-9.-]{2,64}$/.test(value)) return null;
  } else if (!/^[A-Za-z0-9:_./-]{20,128}$/.test(value)) return null;
  return value;
}

function cleanUrl(raw) {
  if (!raw) return '';
  try {
    const url = new URL(String(raw));
    return url.protocol === 'https:' ? url.href.slice(0, 500) : '';
  } catch { return ''; }
}

function isAdmin(user) {
  const emails = String(process.env.THREAT_INTEL_ADMIN_EMAILS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  return Boolean(user?.email && emails.includes(user.email));
}

async function publicSearch(type, raw) {
  const value = normalizeIndicator(type, raw);
  if (!value) return {error:'Enter a valid phone, Telegram handle, UPI ID, domain, or crypto address.'};
  const ids = await redis('SMEMBERS', redisKey('index', type, hash(value)));
  const reports = [];
  for (const id of (ids || []).slice(0, 20)) {
    const item = await redis('GET', redisKey('report', id));
    if (item) {
      const report = JSON.parse(item);
      if (report.status === 'approved') reports.push({
        type:report.type, value:report.value, category:report.category,
        evidenceUrl:report.evidenceUrl, approvedAt:report.approvedAt
      });
    }
  }
  return {value, reports};
}

async function dashboard() {
  const now = Date.now();
  const cutoff = now - 30 * 86400000;
  const retentionCutoff = now - 180 * 86400000;
  await redis('ZREMRANGEBYSCORE', redisKey('approved'), '-inf', retentionCutoff);
  const categories = await Promise.all(Object.entries(CATEGORIES).map(async ([id, label]) => ({
    id, label, count:Number(await redis('ZCOUNT', redisKey('trend', id), cutoff, '+inf'))
  })));
  categories.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return {
    verifiedIndicators:Number(await redis('ZCOUNT', redisKey('approved'), retentionCutoff, '+inf')),
    verifiedReports30d:categories.reduce((sum, item) => sum + item.count, 0),
    windowDays:30,
    categories,
    configured:true
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({error:'Use GET or POST.'});
  if (!redisConfigured()) return res.status(503).json({configured:false, error:'Community intelligence storage is not configured yet.'});

  let user = null;
  try { user = await authenticate(req); }
  catch { return res.status(401).json({error:'Your session could not be verified. Sign in again.'}); }

  try {
    if (req.method === 'GET') {
      const view = String(req.query?.view || 'dashboard');
      if (view === 'search') {
        const found = await publicSearch(String(req.query?.type || ''), String(req.query?.q || ''));
        return res.status(found.error ? 400 : 200).json(found);
      }
      if (view === 'queue') {
        if (!user) return res.status(401).json({error:'Sign in to view the review queue.'});
        if (!isAdmin(user)) return res.status(403).json({error:'Admin access is required.'});
        const ids = await redis('LRANGE', redisKey('pending'), '0', '49');
        const reports = [];
        for (const id of (ids || [])) {
          const value = await redis('GET', redisKey('report', id));
          if (value) { const report = JSON.parse(value); if (report.status === 'pending') reports.push(report); }
        }
        return res.status(200).json({isAdmin:true, reports});
      }
      const result = await dashboard();
      return res.status(200).json({...result, isAdmin:Boolean(user && isAdmin(user))});
    }

    if (!user) return res.status(401).json({error:'Sign in to submit or review a report.'});
    const action = String(req.body?.action || 'submit');
    if (action === 'submit') {
      const type = String(req.body?.type || '');
      const value = normalizeIndicator(type, req.body?.value);
      const category = String(req.body?.category || '');
      if (!value) return res.status(400).json({error:'Enter a valid indicator for the selected type.'});
      if (!Object.hasOwn(CATEGORIES, category)) return res.status(400).json({error:'Select a scam category.'});
      const notes = String(req.body?.notes || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 500);
      const id = createHash('sha256').update(`${Date.now()}-${Math.random()}-${user.userId}`).digest('hex').slice(0, 24);
      const report = {
        id, type, value, category, notes, evidenceUrl:cleanUrl(req.body?.evidenceUrl),
        status:'pending', submittedAt:new Date().toISOString(),
        submitterHash:hash(user.userId).slice(0, 16)
      };
      const rateKey = redisKey('rate', hash(user.userId), new Date().toISOString().slice(0, 10));
      const count = Number(await redis('INCR', rateKey));
      if (count === 1) await redis('EXPIRE', rateKey, 86400);
      if (count > 5) return res.status(429).json({error:'Daily report limit reached. Try again tomorrow.'});
      await redis('SET', redisKey('report', id), JSON.stringify(report), 'EX', 15552000);
      await redis('LPUSH', redisKey('pending'), id);
      await redis('LTRIM', redisKey('pending'), '0', '999');
      return res.status(202).json({id, status:'pending', message:'Report submitted for moderator review. It will not appear in public search until verified.'});
    }

    if (action === 'moderate') {
      if (!isAdmin(user)) return res.status(403).json({error:'Admin access is required.'});
      const id = String(req.body?.id || '').replace(/[^a-f0-9]/gi, '').slice(0, 24);
      const decision = String(req.body?.decision || '');
      if (!id || !['approve','reject'].includes(decision)) return res.status(400).json({error:'Invalid moderation request.'});
      const key = redisKey('report', id);
      const raw = await redis('GET', key);
      if (!raw) return res.status(404).json({error:'Report not found.'});
      const report = JSON.parse(raw);
      if (report.status !== 'pending') return res.status(409).json({error:'Report has already been reviewed.'});
      await redis('LREM', redisKey('pending'), '0', id);
      if (decision === 'approve') {
        report.status = 'approved';
        report.approvedAt = new Date().toISOString();
        const indexKey = redisKey('index', report.type, hash(report.value));
        const approvedKey = redisKey('approved');
        const trendKey = redisKey('trend', report.category);
        await redis('SADD', indexKey, id);
        await redis('EXPIRE', indexKey, 15552000);
        await redis('ZADD', approvedKey, Date.now(), id);
        await redis('EXPIRE', approvedKey, 15552000);
        await redis('ZADD', trendKey, Date.now(), id);
        await redis('EXPIRE', trendKey, 15552000);
      } else report.status = 'rejected';
      await redis('SET', key, JSON.stringify(report), 'EX', 15552000);
      return res.status(200).json({id, status:report.status});
    }
    return res.status(400).json({error:'Unknown action.'});
  } catch {
    return res.status(503).json({error:'Community intelligence is temporarily unavailable. Please try again later.'});
  }
};
