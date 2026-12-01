const dns = require('node:dns').promises;
const net = require('node:net');
const {domainToASCII} = require('node:url');

const multiLabelSuffixes = new Set([
  'co.uk','org.uk','ac.uk','gov.uk','com.au','net.au','org.au','co.nz','org.nz',
  'co.in','firm.in','net.in','org.in','gen.in','ind.in','com.br','com.sg','com.my',
  'com.ph','co.za','com.mx','com.tr','com.tw','com.hk','com.cn','com.ar','com.pl'
]);

function registrableDomain(host) {
  const domain = domainToASCII(String(host || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, ''));
  if (!domain || net.isIP(domain) || domain.length > 253) return null;
  const parts = domain.split('.');
  if (parts.length < 2 || parts.some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return null;
  const suffix2 = parts.slice(-2).join('.');
  return parts.slice(-(multiLabelSuffixes.has(suffix2) ? 3 : 2)).join('.');
}

function extractContacts(text, listingUrl) {
  const emails = [...new Set((String(text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).map(value => value.toLowerCase()))].slice(0, 8);
  const hosts = [];
  const candidates = String(text).match(/(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[\w./?%&=+#~-]*)?/gi) || [];
  for (const candidate of candidates) {
    try { hosts.push(new URL(candidate.startsWith('http') ? candidate : `https://${candidate}`).hostname); } catch {}
  }
  if (listingUrl) {
    try {
      const url = new URL(listingUrl);
      if (url.protocol === 'https:') hosts.push(url.hostname);
    } catch {}
  }
  const emailDomains = [...new Set(emails.map(email => registrableDomain(email.split('@')[1])).filter(Boolean))];
  const domains = [...new Set([...emailDomains, ...hosts.map(registrableDomain).filter(Boolean)])].slice(0, 6);
  return {emails, emailDomains, domains};
}

async function txtRecords(name) {
  try { return await dns.resolveTxt(name); } catch { return []; }
}

async function inspectDomain(domain, isEmailDomain) {
  const result = {
    domain,
    registered: {status:'unknown', detail:'RDAP registration data is unavailable.'},
    mail: {mx:'not-applicable', spf:'not-applicable', dmarc:'not-applicable'}
  };
  try {
    const response = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      signal:AbortSignal.timeout(6500), headers:{accept:'application/rdap+json'}
    });
    if (response.ok) {
      const data = await response.json();
      const date = data.events?.find(event => event.eventAction === 'registration')?.eventDate;
      if (date && Number.isFinite(Date.parse(date))) {
        const ageDays = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 86400000));
        result.registered = {
          status:ageDays < 30 ? 'critical' : 'ok', createdAt:date, ageDays,
          detail:ageDays < 30 ? `Registered ${ageDays} days ago (under 30 days).` : `Registered ${ageDays} days ago.`
        };
      } else result.registered.detail = 'RDAP did not return a domain registration date.';
    } else result.registered.detail = `RDAP returned HTTP ${response.status}.`;
  } catch { result.registered.detail = 'RDAP lookup timed out or failed.'; }

  if (isEmailDomain) {
    try {
      const mx = await dns.resolveMx(domain);
      result.mail.mx = mx.length ? 'ok' : 'missing';
    } catch (error) {
      result.mail.mx = ['ENODATA','ENOTFOUND'].includes(error.code) ? 'missing' : 'unknown';
    }
    const [spfRecords, dmarcRecords] = await Promise.all([txtRecords(domain), txtRecords(`_dmarc.${domain}`)]);
    const spf = spfRecords.flat().find(record => /^v=spf1\b/i.test(record));
    const dmarc = dmarcRecords.flat().find(record => /^v=DMARC1\b/i.test(record));
    result.mail.spf = !spf ? 'missing' : /\s[+?]all\b/i.test(spf) ? 'weak' : 'ok';
    result.mail.dmarc = !dmarc ? 'missing' : /\bp=reject\b/i.test(dmarc) ? 'enforced' : /\bp=quarantine\b/i.test(dmarc) ? 'quarantine' : 'monitor';
  }
  return result;
}

async function search(query) {
  if (!process.env.SERPAPI_KEY) return {status:'unavailable', detail:'Public search is not configured (SERPAPI_KEY).', results:[]};
  try {
    const params = new URLSearchParams({engine:'google', q:query, api_key:process.env.SERPAPI_KEY, num:'5'});
    const response = await fetch(`https://serpapi.com/search.json?${params}`, {signal:AbortSignal.timeout(7000)});
    if (!response.ok) return {status:'unavailable', detail:`Search provider returned HTTP ${response.status}.`, results:[]};
    const data = await response.json();
    const results = (data.organic_results || []).slice(0, 5).map(item => ({title:item.title, link:item.link, snippet:item.snippet}));
    return {status:results.length ? 'found' : 'not-found', detail:results.length ? 'Public search results found. Review the source and exact role; search results alone do not verify either.' : 'No matching public search results returned.', results};
  } catch { return {status:'unavailable', detail:'Public search timed out or failed.', results:[]}; }
}

async function inspectIdentity({text, url, companyName, jobTitle, jurisdiction}) {
  const contacts = extractContacts(text, url);
  const domainChecks = await Promise.all(contacts.domains.map(domain => inspectDomain(domain, contacts.emailDomains.includes(domain))));
  const company = String(companyName || '').trim().replace(/[\r\n]/g, ' ').slice(0, 100);
  const title = String(jobTitle || '').trim().replace(/[\r\n]/g, ' ').slice(0, 100);
  const country = String(jurisdiction || '').trim().replace(/[\r\n]/g, ' ').slice(0, 60);
  let registryQuery = `${company} company registry ${country}`.trim();
  if (/\b(united states|usa|us)\b/i.test(country)) registryQuery = `site:sec.gov/edgar ${company} company`;
  if (/\b(united kingdom|uk|britain)\b/i.test(country)) registryQuery = `site:find-and-update.company-information.service.gov.uk ${company}`;
  if (/\bindia\b/i.test(country)) registryQuery = `site:mca.gov.in ${company} company registration`;
  const [registry, careers] = await Promise.all([
    company ? search(registryQuery) : Promise.resolve({status:'skipped', detail:'Enter a company name to search registry sources.', results:[]}),
    company ? search(`"${company}" "${title}" (careers OR jobs OR Workday OR Greenhouse OR Lever)`) : Promise.resolve({status:'skipped', detail:'Enter a company name to search careers and ATS sources.', results:[]})
  ]);
  const flags = [];
  for (const domain of domainChecks) {
    if (domain.registered.status === 'critical') flags.push({severity:'critical', label:`Very new domain: ${domain.domain} registered ${domain.registered.ageDays} days ago`});
    if (contacts.emailDomains.includes(domain.domain) && domain.mail.mx === 'missing') flags.push({severity:'high', label:`No MX record for recruiter email domain ${domain.domain}`});
    if (contacts.emailDomains.includes(domain.domain) && domain.mail.spf === 'missing') flags.push({severity:'medium', label:`No SPF record for recruiter email domain ${domain.domain}`});
    if (contacts.emailDomains.includes(domain.domain) && domain.mail.spf === 'weak') flags.push({severity:'high', label:`Weak SPF policy for recruiter email domain ${domain.domain}`});
    if (contacts.emailDomains.includes(domain.domain) && domain.mail.dmarc === 'missing') flags.push({severity:'medium', label:`No DMARC record for recruiter email domain ${domain.domain}`});
    if (contacts.emailDomains.includes(domain.domain) && domain.mail.dmarc === 'monitor') flags.push({severity:'low', label:`DMARC for recruiter email domain ${domain.domain} is monitoring only`});
  }
  return {contacts, domainChecks, registry, careers, flags, searchConfigured:Boolean(process.env.SERPAPI_KEY)};
}

module.exports = {inspectIdentity};
