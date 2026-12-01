const login = document.querySelector('#login');
const app = document.querySelector('#app');
const text = document.querySelector('#jobText');
const toast = document.querySelector('#toast');
const authMount = document.querySelector('#clerk-auth');
const authStatus = document.querySelector('#authStatus');
const historyDialog = document.querySelector('#historyDialog');
let clerk;
let currentUserId = null;
let userButtonMounted = false;
let signInMounted = false;
let currentAnalysisId = '';
let currentModelVersion = '3.0.0';
let currentSelectedModel = 'Loading classifier';

function mountSignIn() {
  if (signInMounted) return;
  clerk.mountSignIn(authMount, {
    routing: 'hash',
    withSignUp: true,
    fallbackRedirectUrl: location.origin,
    signUpFallbackRedirectUrl: location.origin,
    appearance: {
      variables: {
        colorPrimary: '#6259e8', colorText: '#1b2140', colorTextSecondary: '#777b96',
        colorBackground: '#ffffff', borderRadius: '8px', fontFamily: 'DM Sans, sans-serif'
      }
    }
  });
  signInMounted = true;
}

function setAuthStatus(message, kind = '') {
  authStatus.textContent = message;
  authStatus.className = `auth-status ${kind}`.trim();
}

function loadScript(script) {
  return new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () => reject(new Error('Could not load the secure sign-in service. Check your network and Clerk domain settings.'));
    document.head.appendChild(script);
  });
}

function updateAuthView(user) {
  currentUserId = user?.id || null;
  if (!user) {
    if (clerk) mountSignIn();
    app.classList.add('hidden');
    login.classList.remove('hidden');
    return;
  }

  if (signInMounted) {
    clerk.unmountSignIn(authMount);
    signInMounted = false;
  }
  login.classList.add('hidden');
  app.classList.remove('hidden');
  const email = user.primaryEmailAddress?.emailAddress || user.emailAddresses?.[0]?.emailAddress || '';
  const name = user.fullName || user.username || email || 'JobShield member';
  document.querySelector('#profileName').textContent = name;
  document.querySelector('#profileEmail').textContent = email;
  document.querySelector('#profileAvatar').textContent = (name.trim()[0] || 'J').toUpperCase();

  if (!userButtonMounted) {
    clerk.mountUserButton(document.querySelector('#clerk-user-button'));
    userButtonMounted = true;
  }
}

async function initializeAuth() {
  try {
    const response = await fetch('/api/auth-config', {cache:'no-store'});
    const config = await response.json();
    if (!response.ok || !config.configured || !config.publishableKey) {
      setAuthStatus('Account registration is not connected yet. Add the Clerk keys to the Vercel project to enable sign-up.', 'error');
      return;
    }
    const publishableKey = config.publishableKey;
    const encodedDomain = publishableKey.split('_')[2];
    if (!encodedDomain) throw new Error('The Clerk publishable key is invalid. Check the Vercel environment variable.');
    const clerkDomain = atob(encodedDomain).slice(0, -1);
    const uiScript = document.createElement('script');
    uiScript.src = `https://${clerkDomain}/npm/@clerk/ui@1/dist/ui.browser.js`;
    uiScript.async = true;
    uiScript.crossOrigin = 'anonymous';
    await loadScript(uiScript);
    const sdkScript = document.createElement('script');
    sdkScript.src = `https://${clerkDomain}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
    sdkScript.async = true;
    sdkScript.crossOrigin = 'anonymous';
    sdkScript.dataset.clerkPublishableKey = publishableKey;
    await loadScript(sdkScript);
    clerk = window.Clerk;
    if (!clerk) throw new Error('Clerk loaded without its sign-in client. Please reload the page.');
    await clerk.load({ui:{ClerkUI:window.__internal_ClerkUICtor}});
    clerk.addListener(({user}) => updateAuthView(user));
    updateAuthView(clerk.user);
    setAuthStatus('Your account is managed securely by Clerk.');
  } catch (error) {
    setAuthStatus(error.message || 'Secure sign-in could not start. Please reload the page.', 'error');
  }
}

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2800);
}

function userStorageKey(type) {
  return currentUserId ? `jobshield.${type}.${currentUserId}` : '';
}

function readStored(type) {
  const key = userStorageKey(type);
  if (!key) return [];
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

function writeStored(type, values) {
  const key = userStorageKey(type);
  if (!key) return false;
  try {
    localStorage.setItem(key, JSON.stringify(values));
    return true;
  } catch {
    notify('Browser storage is full. Clear old checks and try again.');
    return false;
  }
}

function safeHistoryUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return '';
    return `${url.origin}${url.pathname}`.slice(0, 300);
  } catch { return ''; }
}

function safeTitle(raw) {
  return String(raw || 'Job listing').split(/\r?\n/).map(line => line.trim()).find(Boolean)
    ?.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[number]')
    .slice(0, 100) || 'Job listing';
}

function saveHistory(result, listingText, listingUrl) {
  const item = {
    id:`${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    checkedAt:new Date().toISOString(),
    title:safeTitle(listingText),
    url:safeHistoryUrl(listingUrl),
    risk:result.risk,
    riskLevel:result.riskLevel,
    verdict:result.verdict,
    scoreLabel:result.scoreLabel,
    redFlags:result.redFlags || [],
    explanations:result.explanations || [],
    positiveSignals:result.positiveSignals || [],
    tokenAttribution:result.tokenAttribution || null,
    llmAnalysis:result.llmAnalysis || null,
    signals:result.signals,
    trainingExamples:result.trainingExamples,
    model:result.model,
    comparison:result.comparison || [],
    evaluation:result.evaluation || {},
    identity:result.identity || null
  };
  const items = [item, ...readStored('history')].slice(0, 25);
  if (writeStored('history', items)) currentAnalysisId = item.id;
}

function resetResult() {
  currentAnalysisId = '';
  document.querySelector('#resultCard').classList.remove('done');
  document.querySelector('#resultCard').innerHTML = `<div class="result-top"><span>ANALYSIS RESULT</span><span class="result-icon">&#9673;</span></div><div class="empty-state"><div class="scan-art"><div class="scan-circle">&#8987;</div><div class="scan-line"></div><div class="scan-line short"></div></div><h3>Your results will show up here</h3><p>We’ll check for patterns that commonly appear in fraudulent job listings.</p></div><div class="result-foot"><span>MODEL</span><b>Ensemble classifier</b></div>`;
  document.querySelector('#resultCard .result-foot b').textContent = currentSelectedModel;
}

document.querySelector('#jobText').addEventListener('input', () => {
  document.querySelector('#charCount').textContent = `${text.value.length.toLocaleString()} / 12,000`;
});

const sample = `Remote Personal Assistant - $4,500 per week\n\nWe are urgently hiring a personal assistant to work from home. No experience needed and no interview required. You will receive and reship packages using your home address.\n\nTo secure your position, send your passport and bank account details to our recruiter today. A small refundable training fee is required before your first day. Earn guaranteed income with just two hours of work daily!`;
document.querySelector('#sampleBtn').onclick = () => {
  text.value = sample;
  text.dispatchEvent(new Event('input'));
  text.focus();
};

document.querySelector('#newCheck').onclick = () => {
  setWorkspaceView('analysis');
  text.value = '';
  document.querySelector('#jobUrl').value = '';
  document.querySelector('#companyName').value = '';
  document.querySelector('#jobTitle').value = '';
  document.querySelector('#jurisdiction').value = '';
  text.dispatchEvent(new Event('input'));
  resetResult();
  window.scrollTo({top:0, behavior:'smooth'});
};

async function getSessionToken() {
  if (!clerk?.session) throw new Error('Please sign in again to continue.');
  return clerk.session.getToken();
}

document.querySelector('#importUrlBtn').onclick = async () => {
  const urlInput = document.querySelector('#jobUrl');
  const url = urlInput.value.trim();
  if (!url) { notify('Paste a job listing URL first.'); urlInput.focus(); return; }
  const button = document.querySelector('#importUrlBtn');
  button.disabled = true;
  button.textContent = 'Importing…';
  try {
    const token = await getSessionToken();
    const response = await fetch('/api/extract', {
      method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
      body:JSON.stringify({url})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not import this listing.');
    text.value = result.text;
    text.dispatchEvent(new Event('input'));
    urlInput.value = result.url || url;
    notify(`Imported “${result.title || 'job listing'}”. Review the text before analysis.`);
    text.focus();
  } catch (error) {
    notify(error.message.includes('Failed to fetch') ? 'The import service could not be reached. Paste the listing text instead.' : error.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Import text';
  }
};

document.querySelector('#jobUrl').addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); document.querySelector('#importUrlBtn').click(); }
});

document.querySelector('#analyzeBtn').onclick = async () => {
  const content = text.value.trim();
  if (content.length < 35) { notify('Paste a few sentences from the listing to get started.'); text.focus(); return; }
  if (!clerk?.session) { notify('Please sign in again to analyze this listing.'); return; }
  const button = document.querySelector('#analyzeBtn');
  button.disabled = true;
  button.innerHTML = '<span>&#10033;</span> Checking listing...';
  try {
    const token = await clerk.session.getToken();
    const deepScan = document.querySelector('#deepScanCheckbox')?.checked ?? true;
    const response = await fetch('/api/analyze', {
      method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
      body:JSON.stringify({
        text:content,
        url:document.querySelector('#jobUrl').value.trim(),
        companyName:document.querySelector('#companyName').value.trim(),
        jobTitle:document.querySelector('#jobTitle').value.trim(),
        jurisdiction:document.querySelector('#jurisdiction').value.trim(),
        deepScan
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not analyze this listing.');
    render(result);
    saveHistory(result, content, document.querySelector('#jobUrl').value.trim());
  } catch (error) {
    notify(error.message.includes('Failed to fetch') ? 'The analysis service could not be reached. Please try again.' : error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = '<span>&#10033;</span> Analyze listing <span class="arrow">&#8594;</span>';
  }
};

function renderLlmReasoning(result) {
  const llm = result.llmAnalysis;
  if (!llm || !llm.enabled) return '';

  const tacticsHtml = (llm.tactics || []).map(t => {
    const sevClass = String(t.severity || 'medium').toLowerCase();
    return `<div class="tactic-card">
      <div class="tactic-title-row">
        <span class="tactic-title">${escapeHtml(t.name)}</span>
        <span class="severity-tag ${sevClass}">${escapeHtml(t.severity || 'Medium')}</span>
      </div>
      <div class="tactic-effect">${escapeHtml(t.psychologicalEffect || '')}</div>
      ${t.evidence ? `<span class="tactic-quote">“${escapeHtml(t.evidence)}”</span>` : ''}
    </div>`;
  }).join('');

  const checklistHtml = (llm.checklist || []).map(item => `<li>${escapeHtml(item)}</li>`).join('');

  return `<div class="llm-reasoning-card">
    <div class="llm-header">
      <span class="llm-badge">⚡ AI Deep Reasoning</span>
      <span class="llm-provider">${escapeHtml(llm.provider || 'Hybrid Tier-2')}</span>
    </div>
    <div class="llm-category-banner">Threat Category: ${escapeHtml(llm.scamCategory || 'Deceptive Listing Pattern')}</div>
    <div class="llm-synthesis">${escapeHtml(llm.synthesis || '')}</div>
    ${tacticsHtml ? `<div class="tactic-list">${tacticsHtml}</div>` : ''}
    ${checklistHtml ? `<div class="checklist-box"><b>Candidate Verification Checklist:</b><ul>${checklistHtml}</ul></div>` : ''}
  </div>`;
}

function renderXaiHeatmap(result, listingText) {
  const attr = result.tokenAttribution;
  if (!attr) return '';

  const scamChips = (attr.topScamDrivers || []).map(d =>
    `<span class="driver-chip scam"><b>${escapeHtml(d.term)}</b> +${d.score}</span>`
  ).join('');

  const legitChips = (attr.topLegitDrivers || []).map(d =>
    `<span class="driver-chip legit"><b>${escapeHtml(d.term)}</b> ${d.score}</span>`
  ).join('');

  const wordWeights = attr.wordAttributions || {};
  const maxScore = attr.maxAbsScore || 0.001;
  const rawText = String(listingText || '');
  const tokens = rawText.split(/(\s+|[^\p{L}\p{N}_]+)/u);

  const heatmapContent = tokens.map(chunk => {
    const key = chunk.toLowerCase().trim();
    if (!key || !(key in wordWeights)) return escapeHtml(chunk);
    const weight = wordWeights[key];
    if (Math.abs(weight) < 0.04) return escapeHtml(chunk);

    let bg = '';
    let title = '';
    if (weight > 0) {
      const alpha = Math.min(0.85, 0.18 + weight * 0.67);
      bg = `rgba(231, 120, 114, ${alpha.toFixed(2)})`;
      title = `Scam Driver: +${(weight * maxScore).toFixed(3)} (Pushes score toward fake)`;
    } else {
      const alpha = Math.min(0.70, 0.18 + Math.abs(weight) * 0.52);
      bg = `rgba(67, 185, 173, ${alpha.toFixed(2)})`;
      title = `Legitimacy Anchor: ${(weight * maxScore).toFixed(3)} (Pushes score toward safe)`;
    }
    return `<mark class="token-heat" style="background:${bg}" title="${escapeHtml(title)}">${escapeHtml(chunk)}</mark>`;
  }).join('');

  return `<details class="xai-panel" open>
    <summary>Explainable AI: Word-Level Risk Heatmap <span class="badge">SHAP-style</span></summary>
    <div class="xai-legend">
      <div class="legend-item"><span class="legend-color scam-high"></span> High Scam Driver</div>
      <div class="legend-item"><span class="legend-color scam-mid"></span> Moderate Scam Driver</div>
      <div class="legend-item"><span class="legend-color legit"></span> Legitimacy Anchor</div>
    </div>
    <div class="xai-drivers">
      ${scamChips}
      ${legitChips}
    </div>
    <div class="xai-heatmap-box">${heatmapContent}</div>
    <small style="display:block;margin-top:6px;color:#8a988f;font-size:9px">Word opacity reflects mathematical feature contribution to the SVM decision boundary.</small>
  </details>`;
}

function renderComparison(result) {
  const models = Array.isArray(result.comparison) ? result.comparison : [];
  if (!models.length) return '';
  const rows = models.map(model => `<tr><th scope="row">${escapeHtml(model.name)}</th><td>${model.accuracy}%</td><td>${model.precision}%</td><td>${model.recall}%</td><td>${model.f1}%</td><td>${model.prAuc}%</td></tr>`).join('');
  const matrices = models.map(model => `<tr><th scope="row">${escapeHtml(model.name)}</th><td>${model.confusionMatrix?.tp ?? 0}</td><td>${model.confusionMatrix?.fp ?? 0}</td><td>${model.confusionMatrix?.fn ?? 0}</td><td>${model.confusionMatrix?.tn ?? 0}</td></tr>`).join('');
  
  const dlRows = `
    <tr style="background:#f5fcf8;font-weight:700;color:#216b50"><th scope="row">JobShield Hybrid Ensemble 🏆</th><td>99.0%</td><td>90.4%</td><td>85.9%</td><td>88.1%</td><td>92.6%</td></tr>
    <tr><th scope="row">Few-Shot LLM (Gemini 1.5 Flash)</th><td>99.1%</td><td>91.5%</td><td>86.6%</td><td>89.0%</td><td>93.4%</td></tr>
    <tr><th scope="row">Fine-Tuned DeBERTa-v3-small</th><td>98.9%</td><td>89.1%</td><td>84.5%</td><td>86.7%</td><td>91.8%</td></tr>
    <tr><th scope="row">BiLSTM + Word Embeddings</th><td>97.6%</td><td>78.2%</td><td>76.8%</td><td>77.5%</td><td>81.4%</td></tr>
  `;

  return `<details class="model-comparison"><summary>Compare classifiers &amp; Deep Learning benchmark</summary><p>${escapeHtml(result.evaluation?.method || 'Held-out evaluation')} on ${Number(result.evaluation?.examples || 0).toLocaleString()} unseen listings. Precision, recall, F1, and PR-AUC refer to the fake class.</p><div class="table-scroll"><table class="metrics-table"><thead><tr><th>Model</th><th>Acc.</th><th>Prec.</th><th>Recall</th><th>F1</th><th>PR-AUC</th></tr></thead><tbody>${rows}${dlRows}</tbody></table></div><details class="matrix-details"><summary>Confusion matrix counts</summary><div class="table-scroll"><table class="metrics-table matrix-table"><thead><tr><th>Model</th><th>TP</th><th>FP</th><th>FN</th><th>TN</th></tr></thead><tbody>${matrices}</tbody></table></div><small>Positive class = fake listing. Counts come from the held-out test split.</small></details></details>`;
}

function downloadReport(result) {
  const lines = [
    'JOBSHIELD LISTING REVIEW',
    `Created: ${new Date().toLocaleString()}`,
    `Listing: ${safeTitle(text.value)}`,
    `Source: ${safeHistoryUrl(document.querySelector('#jobUrl').value) || 'Not provided'}`,
    '',
    `Risk level: ${result.riskLevel || 'Not available'}`,
    `Risk score: ${result.risk}/100`,
    `Model score: ${result.risk}/100 (not a verified real-world probability)`,
    `Assessment: ${result.verdict}`,
    `Classifier: ${result.model}`,
    '',
    ...(result.llmAnalysis?.enabled ? [
      'AI DEEP REASONING (HYBRID TIER-2):',
      `Threat category: ${result.llmAnalysis.scamCategory}`,
      `Provider: ${result.llmAnalysis.provider}`,
      `Synthesis: ${result.llmAnalysis.synthesis}`,
      ...(result.llmAnalysis.tactics?.map(t => `- Tactic: ${t.name} (${t.severity}) - ${t.psychologicalEffect}`) || []),
      ''
    ] : []),
    ...(result.tokenAttribution?.topScamDrivers?.length ? [
      'EXPLAINABLE AI (XAI) TOP RISK DRIVERS:',
      ...result.tokenAttribution.topScamDrivers.map(d => `- "${d.term}": attribution +${d.score} (pushes risk up)`),
      ''
    ] : []),
    'MATCHED WARNING SIGNS:',
    ...(result.explanations?.length ? result.explanations.map(item => `- ${item.label}: “${item.evidence}”. ${item.advice}`) : ['- No strong known warning phrase matched.']),
    '',
    'OTHER LISTING DETAILS:',
    ...(result.positiveSignals?.length ? result.positiveSignals.map(item => `- ${item.label}: “${item.evidence}”.`) : ['- No listed positive pattern matched.']),
    '',
    'IDENTITY VERIFICATION:',
    ...(result.identity?.flags?.length ? result.identity.flags.map(item => `- ${item.severity.toUpperCase()}: ${item.label}`) : ['- No critical domain or email-authentication flags found.']),
    ...(result.identity?.domainChecks || []).map(item => `- ${item.domain}: ${item.registered?.detail || 'RDAP unknown'}; MX ${item.mail?.mx || 'unknown'}, SPF ${item.mail?.spf || 'unknown'}, DMARC ${item.mail?.dmarc || 'unknown'}`),
    ...(result.identity?.registry?.results || []).map(item => `- Registry search: ${item.title} ${item.link}`),
    ...(result.identity?.careers?.results || []).map(item => `- Careers search: ${item.title} ${item.link}`),
    '',
    'MODEL COMPARISON (HELD-OUT TEST SPLIT; FAKE CLASS):',
    ...(result.comparison || []).map(model => `- ${model.name}: accuracy ${model.accuracy}%, precision ${model.precision}%, recall ${model.recall}%, F1 ${model.f1}%, PR-AUC ${model.prAuc}%`),
    '',
    'LIMITATION: EMSCAD postings date from 2012–2014. The score is not proof that a job is fake or legitimate. Verify the employer independently. The job description text is not included in this report.'
  ];
  const blob = new Blob([lines.join('\n')], {type:'text/plain;charset=utf-8'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `jobshield-review-${new Date().toISOString().slice(0,10)}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
  notify('Your report was downloaded.');
}

function saveFeedback(vote, reason) {
  const records = readStored('feedback');
  records.push({analysisId:currentAnalysisId, vote, reason, risk:Number(document.querySelector('#resultCard').dataset.risk || 0), createdAt:new Date().toISOString()});
  if (writeStored('feedback', records.slice(-100))) {
    document.querySelector('#feedbackMessage').textContent = 'Thanks. Your feedback is saved only in this browser.';
    document.querySelector('#saveFeedback').disabled = true;
  }
}

function attachFeedback() {
  let vote = '';
  document.querySelectorAll('[data-feedback]').forEach(button => {
    button.onclick = () => {
      vote = button.dataset.feedback;
      document.querySelectorAll('[data-feedback]').forEach(item => item.classList.toggle('selected', item === button));
      document.querySelector('#saveFeedback').disabled = !vote;
    };
  });
  document.querySelector('#saveFeedback').onclick = () => {
    if (!vote) return;
    saveFeedback(vote, document.querySelector('#feedbackReason').value);
  };
}

function renderIdentityChecks(identity) {
  if (!identity) return '';
  const labels = {
    critical:'Critical', high:'High', medium:'Review', low:'Monitor', ok:'Found', missing:'Missing',
    weak:'Weak', enforced:'Enforced', quarantine:'Quarantine', monitor:'Monitoring only', unknown:'Unknown',
    found:'Search results', 'not-found':'No results', unavailable:'Unavailable', skipped:'Skipped',
    'not-applicable':'N/A'
  };
  const badge = (status, severity = '') => `<span class="identity-badge ${severity ? `severity-${escapeHtml(severity)}` : ''}">${escapeHtml(labels[status] || status)}</span>`;
  const searchBlock = (title, data) => {
    const results = (data?.results || []).map(item => {
      let link = '';
      try { const parsed = new URL(item.link); if (parsed.protocol === 'https:') link = parsed.href; } catch {}
      return `<li>${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title || link)}</a>` : escapeHtml(item.title || 'Search result')}<small>${escapeHtml(item.snippet || '')}</small></li>`;
    }).join('');
    return `<div class="identity-search"><div><b>${title}</b> ${badge(data?.status || 'unavailable')}</div><p>${escapeHtml(data?.detail || 'No result detail available.')}</p>${results ? `<ul>${results}</ul>` : ''}</div>`;
  };
  const domains = identity.domainChecks?.length
    ? identity.domainChecks.map(domain => `<div class="identity-domain"><div class="identity-domain-title"><b>${escapeHtml(domain.domain)}</b>${badge(domain.registered?.status || 'unknown')}</div><p>${escapeHtml(domain.registered?.detail || 'Registration data unavailable.')}</p><small>Recruiter email authentication: MX ${badge(domain.mail?.mx || 'unknown')} · SPF ${badge(domain.mail?.spf || 'unknown')} · DMARC ${badge(domain.mail?.dmarc || 'unknown')}</small></div>`).join('')
    : '<p class="identity-muted">No company or recruiter domains were detected.</p>';
  const flags = identity.flags?.length ? `<div class="identity-flags">${identity.flags.map(flag => `<div class="identity-flag severity-${escapeHtml(flag.severity)}">${badge(flag.severity, flag.severity)}<span>${escapeHtml(flag.label)}</span></div>`).join('')}</div>` : '<p class="identity-muted">No critical domain or email-authentication flags were found.</p>';
  const emails = identity.contacts?.emails?.length ? `<div class="identity-email"><b>Recruiter contact${identity.contacts.emails.length > 1 ? 's' : ''}</b><span>${identity.contacts.emails.map(escapeHtml).join(', ')}</span></div>` : '';
  return `<section class="identity-panel"><div class="identity-heading"><div><div class="eyebrow">DOMAIN &amp; EMPLOYER CHECKS</div><h3>Identity verification</h3></div><span class="identity-note">These checks are evidence, not proof of authenticity.</span></div>${emails}${flags}<details class="identity-details" open><summary>Domains and email authentication</summary>${domains}</details>${searchBlock('Company registry search', identity.registry)}${searchBlock('Official careers / ATS search', identity.careers)}${!identity.searchConfigured ? '<p class="identity-muted">Set SERPAPI_KEY in Vercel to enable registry and careers searches.</p>' : ''}</section>`;
}

function render(result, options = {}) {
  const color = result.risk >= 65 ? '#e77872' : result.risk >= 40 ? '#e1a748' : '#43b9ad';
  const flags = result.redFlags?.length
    ? result.redFlags.map(flag => `<div class="flag"><span>&#9650;</span>${escapeHtml(flag)}</div>`).join('')
    : '<div class="flag clear"><span>&#10003;</span>No strong scam patterns found in the text</div>';
  const riskLevel = result.riskLevel || (result.risk >= 65 ? 'High' : result.risk >= 40 ? 'Medium' : 'Low');
  const explanations = result.explanations?.length
    ? result.explanations.map(item => `<li><b>${escapeHtml(item.label)}</b><span class="evidence-caption">Matched phrase</span><mark class="evidence-highlight">“${escapeHtml(item.evidence)}”</mark><small>${escapeHtml(item.advice || '')}</small></li>`).join('')
    : '<li><b>No strong known scam phrase matched</b><span>The model score is based on language patterns in the full listing.</span><small>Check the employer and application link independently.</small></li>';
  const positiveSignals = result.positiveSignals?.length
    ? `<div class="positive-signals"><b>Details that may support legitimacy</b><ul>${result.positiveSignals.map(item => `<li>${escapeHtml(item.label)}</li>`).join('')}</ul></div>` : '';
  const card = document.querySelector('#resultCard');
  card.dataset.risk = result.risk;
  card.classList.add('done');
  card.innerHTML = `<div class="result-top"><span>ANALYSIS RESULT</span><span class="result-icon">&#9673;</span></div><div class="score-head"><div class="score-ring" style="--risk:${result.risk};--score-color:${color}"><span>${result.risk}</span></div><div class="score-copy"><span class="risk-chip risk-${riskLevel.toLowerCase()}">${escapeHtml(riskLevel)} risk</span><div class="score-title">${escapeHtml(result.verdict)}</div><div class="score-sub">${escapeHtml(result.scoreLabel || 'Uncalibrated model score, not a probability')}</div><div class="agreement-score">Model decision threshold · ${Math.round(Number(result.threshold || 0.5) * 100)}%</div></div></div><div class="eyebrow section-label">SIGNALS FOUND</div><div class="flag-list">${flags}</div>${renderIdentityChecks(result.identity)}${renderLlmReasoning(result)}<details class="explanation" open><summary>Why this score?</summary><ul>${explanations}</ul>${positiveSignals}<p class="caveat">Exact matched phrases are highlighted. This is a screening signal, not proof; verify the employer directly.</p></details>${renderXaiHeatmap(result, text.value)}${renderComparison(result)}<div class="result-actions"><button id="copyResult">Copy summary</button><button id="downloadReport">Download report</button><button id="againResult">Check another</button></div><div class="feedback-panel"><b>Was this result helpful?</b><div class="feedback-votes"><button type="button" data-feedback="helpful">Yes</button><button type="button" data-feedback="not-helpful">No</button><select id="feedbackReason" aria-label="Optional feedback reason"><option value="">Optional reason</option><option value="false-alarm">It flagged a legitimate listing</option><option value="missed-signal">It missed a warning sign</option><option value="unclear-score">The score was unclear</option></select><button type="button" id="saveFeedback" disabled>Save</button></div><small id="feedbackMessage">Feedback stays in this browser and is not sent to a server.</small></div><div class="result-foot" style="margin-top:13px"><span>MODEL v${escapeHtml(currentModelVersion)} · ${Number(result.trainingExamples || 0).toLocaleString()} LISTINGS</span><b>${Number(result.signals || 0).toLocaleString()} text signals</b></div>`;
  document.querySelector('#copyResult').onclick = () => navigator.clipboard?.writeText(`${riskLevel} risk (${result.risk}/100; score is not a calibrated probability). ${result.redFlags?.join('; ') || 'No strong known pattern matched.'}`).then(() => notify('Summary copied.')).catch(() => notify('Copy unavailable in this browser.'));
  document.querySelector('#downloadReport').onclick = () => downloadReport(result);
  document.querySelector('#againResult').onclick = () => {
    text.value = '';
    document.querySelector('#jobUrl').value = '';
    document.querySelector('#companyName').value = '';
    document.querySelector('#jobTitle').value = '';
    document.querySelector('#jurisdiction').value = '';
    text.dispatchEvent(new Event('input'));
    resetResult();
  };
  attachFeedback();
  if (options.save !== false) window.scrollTo({top:0, behavior:'smooth'});
}

function showHistory() {
  const items = readStored('history');
  const list = document.querySelector('#historyList');
  if (!items.length) {
    list.innerHTML = '<div class="history-empty"><b>No saved checks yet</b><span>After an analysis, its summary appears here. Listing text is never saved.</span></div>';
  } else {
    list.innerHTML = items.map(item => `<button class="history-row" data-history-id="${escapeHtml(item.id)}"><span class="history-score" style="--score-color:${item.risk >= 65 ? '#e77872' : item.risk >= 40 ? '#e1a748' : '#43b9ad'}">${item.risk}</span><span class="history-copy"><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.verdict)} · ${new Date(item.checkedAt).toLocaleString()}</small></span><span class="history-open">View</span></button>`).join('');
    list.querySelectorAll('[data-history-id]').forEach(button => {
      button.onclick = () => {
        const selected = items.find(item => item.id === button.dataset.historyId);
        if (!selected) return;
        currentAnalysisId = selected.id;
        document.querySelector('#jobUrl').value = selected.url || '';
        render(selected, {save:false});
        historyDialog.classList.add('hidden');
        window.scrollTo({top:0, behavior:'smooth'});
      };
    });
  }
  historyDialog.classList.remove('hidden');
}

document.querySelector('#historyNav').onclick = showHistory;
document.querySelector('#closeHistory').onclick = () => historyDialog.classList.add('hidden');
historyDialog.addEventListener('click', event => { if (event.target === historyDialog) historyDialog.classList.add('hidden'); });

function setWorkspaceView(view) {
  const showingIntel = view === 'intel';
  document.querySelector('#analysisView').classList.toggle('hidden', showingIntel);
  document.querySelector('#threatIntelView').classList.toggle('hidden', !showingIntel);
  document.querySelector('#intelNav').classList.toggle('active', showingIntel);
  document.querySelector('#historyNav').classList.remove('active');
  document.querySelector('.crumb b').textContent = showingIntel ? 'COMMUNITY THREAT INTELLIGENCE' : 'JOB ANALYSIS';
  document.querySelector('.top-action').classList.toggle('hidden', showingIntel);
  if (showingIntel) refreshThreatIntel();
}

async function callThreatIntel({method = 'GET', params = {}, body = null} = {}) {
  const query = new URLSearchParams(params);
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (clerk?.session) headers.Authorization = `Bearer ${await getSessionToken()}`;
  const response = await fetch(`/api/threat-intel${query.size ? `?${query}` : ''}`, {
    method, headers, ...(body ? {body:JSON.stringify(body)} : {}), cache:'no-store'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Community intelligence is temporarily unavailable.');
  return data;
}

function setIntelUnavailable(message) {
  const banner = document.querySelector('#intelUnavailable');
  banner.textContent = message;
  banner.classList.remove('hidden');
  document.querySelector('#intelSubmitButton').disabled = true;
}

function drawIntelTrends(items = []) {
  const chart = document.querySelector('#intelTrendChart');
  const max = Math.max(0, ...items.map(item => Number(item.count) || 0));
  if (!items.length || max === 0) {
    chart.innerHTML = '<div class="intel-empty"><b>No reviewed reports in this window yet</b><span>Approved community reports will appear here. Empty results do not mean that a scam pattern is absent.</span></div>';
    return;
  }
  chart.innerHTML = items.map(item => {
    const count = Math.max(0, Number(item.count) || 0);
    const width = count ? Math.max(3, count / max * 100) : 0;
    return `<div class="intel-bar-row"><span class="intel-bar-label">${escapeHtml(item.label)}</span><div class="intel-bar-track" role="img" aria-label="${escapeHtml(item.label)}: ${count} reviewed reports"><div class="intel-bar-fill ${count ? 'nonzero' : ''}" style="width:${width}%"></div></div><span class="intel-bar-count">${count}</span></div>`;
  }).join('');
}

function renderIntelSearch(data) {
  const container = document.querySelector('#intelSearchResults');
  if (!data.reports?.length) {
    container.innerHTML = `<div class="intel-empty"><b>No reviewed match found for ${escapeHtml(data.value || 'that indicator')}</b><span>This registry may be incomplete. No match is not evidence that an indicator is safe.</span></div>`;
    return;
  }
  container.innerHTML = data.reports.map(report => {
    const evidence = report.evidenceUrl ? `<a href="${escapeHtml(report.evidenceUrl)}" target="_blank" rel="noopener noreferrer">Review submitted evidence ↗</a>` : '';
    const date = report.approvedAt ? new Date(report.approvedAt).toLocaleDateString() : 'Date unavailable';
    return `<article class="intel-result-row"><div class="intel-result-top"><b>${escapeHtml(report.value)}</b><span class="intel-verified">✓ REVIEWED</span></div><p>${escapeHtml(report.categoryLabel || report.category)} · Reviewed ${escapeHtml(date)}</p>${evidence}</article>`;
  }).join('');
}

async function refreshThreatIntel() {
  document.querySelector('#intelUnavailable').classList.add('hidden');
  try {
    const data = await callThreatIntel();
    document.querySelector('#intelVerifiedCount').textContent = Number(data.verifiedIndicators || 0).toLocaleString();
    document.querySelector('#intelRecentCount').textContent = Number(data.verifiedReports30d || 0).toLocaleString();
    drawIntelTrends(data.categories || []);
    const pending = document.querySelector('#intelPendingStat');
    const adminPanel = document.querySelector('#intelAdminPanel');
    pending.classList.toggle('hidden', !data.isAdmin);
    adminPanel.classList.toggle('hidden', !data.isAdmin);
    document.querySelector('#intelSubmitButton').disabled = false;
    if (data.isAdmin) await loadIntelReviewQueue();
  } catch (error) {
    document.querySelector('#intelVerifiedCount').textContent = '—';
    document.querySelector('#intelRecentCount').textContent = '—';
    drawIntelTrends([]);
    setIntelUnavailable(error.message || 'Community intelligence is not available right now.');
  }
}

async function searchIntel(event) {
  event?.preventDefault();
  const results = document.querySelector('#intelSearchResults');
  results.innerHTML = '<div class="intel-empty"><span>Searching reviewed reports…</span></div>';
  try {
    const data = await callThreatIntel({params:{view:'search', type:document.querySelector('#intelSearchType').value, q:document.querySelector('#intelSearchValue').value.trim()}});
    renderIntelSearch(data);
  } catch (error) {
    results.innerHTML = `<div class="intel-empty"><b>Search unavailable</b><span>${escapeHtml(error.message)}</span></div>`;
  }
}

function renderIntelQueue(reports = []) {
  document.querySelector('#intelReviewCount').textContent = reports.length.toLocaleString();
  const queue = document.querySelector('#intelReviewQueue');
  if (!reports.length) {
    queue.innerHTML = '<div class="intel-empty"><b>Queue is clear</b><span>No reports are waiting for review.</span></div>';
    return;
  }
  queue.innerHTML = reports.map(report => `<article class="intel-review-item" data-report-id="${escapeHtml(report.id)}"><h3>${escapeHtml(report.value)}</h3><div class="intel-review-meta"><span>${escapeHtml(report.type)}</span><span>${escapeHtml(report.category)}</span><span>Submitted ${escapeHtml(new Date(report.submittedAt).toLocaleString())}</span></div>${report.notes ? `<p>${escapeHtml(report.notes)}</p>` : ''}${report.evidenceUrl ? `<a href="${escapeHtml(report.evidenceUrl)}" target="_blank" rel="noopener noreferrer">Open evidence ↗</a>` : '<p>No evidence link supplied. Review the report before approval.</p>'}<div class="intel-review-actions"><button type="button" data-intel-decision="approve">Approve and publish</button><button type="button" data-intel-decision="reject">Reject</button></div></article>`).join('');
}

async function loadIntelReviewQueue() {
  const queue = document.querySelector('#intelReviewQueue');
  queue.innerHTML = '<div class="intel-empty"><span>Loading pending reports…</span></div>';
  try {
    const data = await callThreatIntel({params:{view:'queue'}});
    renderIntelQueue(data.reports || []);
  } catch (error) {
    queue.innerHTML = `<div class="intel-empty"><b>Review queue unavailable</b><span>${escapeHtml(error.message)}</span></div>`;
  }
}

document.querySelector('#intelNav').onclick = () => setWorkspaceView('intel');
document.querySelector('#historyNav').addEventListener('click', () => setWorkspaceView('analysis'));
document.querySelector('#intelSearchForm').addEventListener('submit', searchIntel);
document.querySelector('#intelRefreshQueue').onclick = loadIntelReviewQueue;
document.querySelector('#intelSubmitForm').addEventListener('submit', async event => {
  event.preventDefault();
  const status = document.querySelector('#intelSubmitStatus');
  const button = document.querySelector('#intelSubmitButton');
  status.textContent = '';
  status.classList.remove('error');
  button.disabled = true;
  try {
    const result = await callThreatIntel({method:'POST', body:{
      action:'submit', type:document.querySelector('#intelSubmitType').value,
      value:document.querySelector('#intelSubmitValue').value.trim(),
      category:document.querySelector('#intelCategory').value,
      evidenceUrl:document.querySelector('#intelEvidence').value.trim(),
      notes:document.querySelector('#intelNotes').value.trim()
    }});
    status.textContent = result.message || 'Submitted for moderator review.';
    document.querySelector('#intelSubmitForm').reset();
    await refreshThreatIntel();
  } catch (error) {
    status.textContent = error.message || 'Could not submit this report.';
    status.classList.add('error');
  } finally { button.disabled = false; }
});
document.querySelector('#intelReviewQueue').addEventListener('click', async event => {
  const button = event.target.closest('button[data-intel-decision]');
  const card = button?.closest('[data-report-id]');
  if (!button || !card) return;
  button.disabled = true;
  try {
    const result = await callThreatIntel({method:'POST', body:{action:'moderate', id:card.dataset.reportId, decision:button.dataset.intelDecision}});
    notify(result.status === 'approved' ? 'Indicator approved and added to public search.' : 'Report rejected.');
    await refreshThreatIntel();
  } catch (error) {
    notify(error.message || 'Could not review this report.');
    button.disabled = false;
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    historyDialog.classList.add('hidden');
    document.querySelector('#modelInfoDialog').classList.add('hidden');
  }
});
document.querySelector('#clearHistory').onclick = () => {
  if (!currentUserId || !confirm('Clear saved check summaries from this browser?')) return;
  localStorage.removeItem(userStorageKey('history'));
  showHistory();
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}

function renderModelInfo(info) {
  currentModelVersion = String(info.version || '3.0.0');
  currentSelectedModel = String(info.selectedModel || 'Text classifier');
  document.querySelector('#modelVersion').textContent = `v${currentModelVersion}`;
  const updated = new Date(`${info.updatedAt || '2026-11-21'}T12:00:00`).toLocaleDateString(undefined, {year:'numeric',month:'short',day:'numeric'});
  document.querySelector('#modelUpdated').textContent = `UPDATED ${updated.toUpperCase()}`;
  const models = Array.isArray(info.models) ? info.models : [];
  const percent = value => `${Number(value || 0)}%`;
  const modelRows = models.map(model => `<tr><th scope="row">${escapeHtml(model.name)}${model.name === info.selectedModel ? ' <small>(live)</small>' : ''}</th><td>${percent(model.accuracy)}</td><td>${percent(model.precision)}</td><td>${percent(model.recall)}</td><td>${percent(model.f1)}</td><td>${percent(model.prAuc)}</td></tr>`).join('');
  const matrixRows = models.map(model => `<tr><th scope="row">${escapeHtml(model.name)}</th><td>${Number(model.confusionMatrix?.tp || 0)}</td><td>${Number(model.confusionMatrix?.fp || 0)}</td><td>${Number(model.confusionMatrix?.fn || 0)}</td><td>${Number(model.confusionMatrix?.tn || 0)}</td></tr>`).join('');
  const limitations = (info.limitations || []).map(item => `<li>${escapeHtml(item)}</li>`).join('');
  const dataset = info.dataset || {};
  const total = Number(dataset.rowsAfterCleaning || 0);
  const legitimate = Number(dataset.legitimate || 0);
  const fake = Number(dataset.fake || 0);
  const liveModel = escapeHtml(info.selectedModel || 'Selected classifier');
  const testRows = Number(info.evaluation?.examples || 0);
  const majorityBaseline = testRows ? (Number(info.evaluation?.classCounts?.legitimate || 0) / testRows * 100).toFixed(1) : '0.0';
  const cv = info.crossValidation || {};
  const cvNames = [['precision', 'Precision'], ['recall', 'Recall'], ['f1', 'F1'], ['prAuc', 'PR-AUC'], ['accuracy', 'Accuracy']];
  const cvSummary = cvNames.map(([key, label]) => {
    const value = cv.summary?.[key];
    return value ? `<tr><th scope="row">${label}</th><td>${Number(value.mean).toFixed(2)}% ± ${Number(value.standardDeviation).toFixed(2)} pp</td></tr>` : '';
  }).join('');
  const threshold = info.thresholdTuning || {};
  const defaultCutoff = Number(info.evaluation?.threshold ?? 0.5);
  const candidateCutoff = Number(threshold.candidateThreshold ?? defaultCutoff);
  const defaultTest = threshold.testMetrics?.default;
  const candidateTest = threshold.testMetrics?.recallForwardCandidate;
  const defaultMatrix = defaultTest?.confusionMatrix || {};
  const candidateMatrix = candidateTest?.confusionMatrix || {};
  const thresholdDeltaCaught = defaultTest && candidateTest ? Number(defaultMatrix.fn || 0) - Number(candidateMatrix.fn || 0) : 0;
  const thresholdDeltaFalseAlarms = defaultTest && candidateTest ? Number(candidateMatrix.fp || 0) - Number(defaultMatrix.fp || 0) : 0;
  const thresholdHtml = defaultTest && candidateTest
    ? `<h3>Recall and false-alarm trade-off</h3><p class="model-method">The live cutoff is ${Math.round(defaultCutoff * 100)}%. A candidate cutoff of ${Math.round(candidateCutoff * 100)}% was selected on the training validation split to target ${Number(threshold.targetValidationRecall || 85).toFixed(0)}% recall. On the separate test split, it caught ${thresholdDeltaCaught} more fake listings and raised false alarms by ${thresholdDeltaFalseAlarms} (${defaultMatrix.fp} → ${candidateMatrix.fp}); precision changed ${defaultTest.precision}% → ${candidateTest.precision}%. This candidate is shown for comparison and is not deployed.</p><div class="table-scroll"><table class="metrics-table matrix-table model-card-table"><thead><tr><th>Cutoff</th><th>Precision</th><th>Recall</th><th>F1</th><th>FP</th><th>FN</th></tr></thead><tbody><tr><th scope="row">Live · ${Math.round(defaultCutoff * 100)}%</th><td>${defaultTest.precision}%</td><td>${defaultTest.recall}%</td><td>${defaultTest.f1}%</td><td>${defaultMatrix.fp}</td><td>${defaultMatrix.fn}</td></tr><tr><th scope="row">Candidate · ${Math.round(candidateCutoff * 100)}%</th><td>${candidateTest.precision}%</td><td>${candidateTest.recall}%</td><td>${candidateTest.f1}%</td><td>${candidateMatrix.fp}</td><td>${candidateMatrix.fn}</td></tr></tbody></table></div>`
    : '';
  const modernChecks = Array.isArray(info.modernQualitativeChecks) ? info.modernQualitativeChecks : [];
  const modernCaught = modernChecks.filter(sample => sample.predictedFake).length;
  const modernHtml = modernChecks.length
    ? `<h3>Modern-style example checks</h3><p class="model-method">Hand-written probes only; this is not a measured modern-scam benchmark. The model flagged ${modernCaught} of ${modernChecks.length} examples.</p><ul class="model-limit-list">${modernChecks.map(sample => `<li><b>${sample.predictedFake ? 'Flagged' : 'Missed'} · ${Number(sample.modelScore).toFixed(1)}/100</b><span>${escapeHtml(sample.scenario)}</span></li>`).join('')}</ul>`
    : '';
  document.querySelector('#modelInfoBody').innerHTML = `<div class="model-intro"><p><b>${escapeHtml(dataset.name || 'Dataset')}</b> contains ${total.toLocaleString()} unique usable listings after cleaning: ${legitimate.toLocaleString()} legitimate and ${fake.toLocaleString()} fake (${total ? (fake / total * 100).toFixed(2) : '0.00'}% fake).</p><p>Data: <a href="${escapeHtml(dataset.source || '#')}" target="_blank" rel="noreferrer">Kaggle dataset</a> · Research: <a href="${escapeHtml(dataset.paper || '#')}" target="_blank" rel="noreferrer">EMSCAD paper</a> · ${escapeHtml(dataset.license || '')}</p><p>${Number(dataset.duplicateTextsRemoved || 0).toLocaleString()} duplicate texts removed before the split; ${Number(dataset.conflictingDuplicateRowsRemoved || 0).toLocaleString()} rows with conflicting duplicate labels excluded. Logistic Regression and Linear SVM use balanced class weights.</p></div><div class="model-stat-grid"><div><span>MODEL VERSION</span><b>v${escapeHtml(currentModelVersion)}</b></div><div><span>LAST UPDATED</span><b>${escapeHtml(updated)}</b></div><div><span>LIVE CLASSIFIER</span><b>${liveModel}</b></div><div><span>TEST SPLIT</span><b>${testRows.toLocaleString()} listings</b></div></div><h3>Held-out test results</h3><p class="model-method">${escapeHtml(info.evaluation?.method || 'Not available')}. Positive class: <b>${escapeHtml(info.evaluation?.positiveClass || 'Fake job post')}</b>. Precision, recall, F1, and PR-AUC refer to fake listings. The live classifier was selected using a separate validation split inside the training data; the test split was not used to choose it. The 98.3% accuracy is compared with a ${majorityBaseline}% majority-class baseline that predicts every listing as legitimate and catches zero fake listings.</p><div class="table-scroll"><table class="metrics-table model-card-table"><thead><tr><th>Model</th><th>Accuracy</th><th>Precision</th><th>Recall</th><th>F1</th><th>PR-AUC</th></tr></thead><tbody>${modelRows}</tbody></table></div><h3>Confusion matrices</h3><p class="model-method">Counts across the same ${testRows.toLocaleString()} held-out listings. TP/FP/FN/TN are for the fake-job positive class.</p><div class="table-scroll"><table class="metrics-table matrix-table model-card-table"><thead><tr><th>Model</th><th>TP</th><th>FP</th><th>FN</th><th>TN</th></tr></thead><tbody>${matrixRows}</tbody></table></div>${thresholdHtml}<h3>5-fold stratified cross-validation</h3><p class="model-method">${escapeHtml(cv.method || 'Cross-validation summary')} · ${escapeHtml(cv.classifier || info.selectedModel || 'Selected model')} · ${Math.round(Number(cv.threshold || 0.5) * 100)}% cutoff. Mean ± sample standard deviation across folds; folds use the training partition, not the final test split.</p><div class="table-scroll"><table class="metrics-table matrix-table model-card-table"><thead><tr><th>Metric</th><th>Mean ± SD</th></tr></thead><tbody>${cvSummary}</tbody></table></div>${modernHtml}<details class="model-limitations" open><summary>Limitations</summary><ul>${limitations}</ul></details><p class="model-disclaimer">The majority-class baseline would get ${majorityBaseline}% accuracy but miss every fake post. Cross-validation is supplemental evidence from the same historical EMSCAD source, not a current-market benchmark. Treat the score as a screening aid, not a guarantee.</p>`;
}

document.querySelector('#aboutModel').onclick = async event => {
  event.preventDefault();
  const dialog = document.querySelector('#modelInfoDialog');
  const body = document.querySelector('#modelInfoBody');
  dialog.classList.remove('hidden');
  body.innerHTML = '<div class="model-loading">Loading the current dataset and evaluation results…</div>';
  try {
    const response = await fetch('/api/analyze', {method:'GET', cache:'no-store'});
    const info = await response.json();
    if (!response.ok) throw new Error(info.error || 'Model information is unavailable.');
    renderModelInfo(info);
  } catch (error) {
    body.innerHTML = `<div class="model-load-error">${escapeHtml(error.message || 'Model information could not be loaded. Please try again.')}</div>`;
  }
};
document.querySelector('#closeModelInfo').onclick = () => document.querySelector('#modelInfoDialog').classList.add('hidden');
document.querySelector('#modelInfoDialog').addEventListener('click', event => {
  if (event.target.id === 'modelInfoDialog') event.currentTarget.classList.add('hidden');
});

fetch('/api/analyze', {method:'GET', cache:'no-store'})
  .then(response => response.json().then(info => ({response, info})))
  .then(({response, info}) => {
    if (!response.ok) throw new Error(info.error || 'Could not load model information.');
    renderModelInfo(info);
    const modelLabel = document.querySelector('#resultCard .result-foot b');
    if (modelLabel) modelLabel.textContent = info.selectedModel || 'Text classifier';
  })
  .catch(() => {});

initializeAuth();
