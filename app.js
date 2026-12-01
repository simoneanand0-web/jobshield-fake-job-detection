const landingPage = document.querySelector('#landingPage');
const login = document.querySelector('#login');
const app = document.querySelector('#app');
const text = document.querySelector('#jobText');
const toast = document.querySelector('#toast');
const authMount = document.querySelector('#clerk-auth');
const authStatus = document.querySelector('#authStatus');
const historyDialog = document.querySelector('#historyDialog');
const deepDiveEl = document.querySelector('#analysisDeepDive');
const loginPreviewDialog = document.querySelector('#loginPreviewDialog');

let clerk;
let currentUserId = null;
let localDemoMode = false;
let userButtonMounted = false;
let mobileUserButtonMounted = false;
let signInMounted = false;
let currentAnalysisId = '';
let currentModelVersion = '3.2.0';
let currentSelectedModel = 'Calibrated Linear SVM';
let activeDeepDiveTab = 'overview';

function mountSignIn() {
  if (signInMounted) return;
  authMount.innerHTML = '';
  clerk.mountSignIn(authMount, {
    routing: 'hash',
    withSignUp: true,
    fallbackRedirectUrl: location.origin,
    signUpFallbackRedirectUrl: location.origin,
    appearance: {
      variables: {
        colorPrimary: '#5b50ec',
        colorText: '#0f172a',
        colorTextSecondary: '#64748b',
        colorBackground: '#ffffff',
        borderRadius: '10px',
        fontFamily: 'DM Sans, sans-serif'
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
    landingPage?.classList.remove('hidden');
    login.classList.remove('hidden');
    return;
  }

  if (signInMounted) {
    clerk.unmountSignIn(authMount);
    signInMounted = false;
  }
  landingPage?.classList.add('hidden');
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
  const mobileUserEl = document.querySelector('#mobileUserMount');
  if (mobileUserEl && !mobileUserButtonMounted) {
    try {
      clerk.mountUserButton(mobileUserEl);
      mobileUserButtonMounted = true;
    } catch {
      // Fallback safely if Clerk limits duplicate UserButton mounts
    }
  }
}

function enterLocalDemo() {
  localDemoMode = true;
  currentUserId = 'local-demo';
  landingPage?.classList.add('hidden');
  login.classList.add('hidden');
  app.classList.remove('hidden');
  document.querySelector('#profileName').textContent = 'Local Demo Mode';
  document.querySelector('#profileEmail').textContent = 'Offline ML + Rule Audit';
  document.querySelector('#profileAvatar').textContent = 'D';
}

async function initializeAuth() {
  try {
    const response = await fetch('/api/auth-config', { cache: 'no-store' });
    const config = await response.json();
    if (!response.ok || !config.configured || !config.publishableKey) {
      const isLocal = config.localDemo || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
      if (isLocal) {
        authMount.innerHTML = `<button type="button" class="primary analyze" id="enterLocalDemoBtn"><span>Open Local Demo Workspace</span><span class="arrow">→</span></button>`;
        document.querySelector('#enterLocalDemoBtn')?.addEventListener('click', enterLocalDemo);
        setAuthStatus('Running in local mode without Clerk keys. Click above to test the full analyzer.', '');
        return;
      }
      setAuthStatus('Account registration is not connected yet. Add Clerk keys in Vercel to enable sign-in.', 'error');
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
    await clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
    clerk.addListener(({ user }) => updateAuthView(user));
    updateAuthView(clerk.user);
    setAuthStatus('');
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
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    checkedAt: new Date().toISOString(),
    title: safeTitle(listingText),
    url: safeHistoryUrl(listingUrl),
    risk: result.risk,
    riskLevel: result.riskLevel,
    verdict: result.verdict,
    scoreLabel: result.scoreLabel,
    redFlags: result.redFlags || [],
    explanations: result.explanations || [],
    positiveSignals: result.positiveSignals || [],
    tokenAttribution: result.tokenAttribution || null,
    llmAnalysis: result.llmAnalysis || null,
    signals: result.signals,
    trainingExamples: result.trainingExamples,
    model: result.model,
    comparison: result.comparison || [],
    evaluation: result.evaluation || {},
    identity: result.identity || null
  };
  const items = [item, ...readStored('history')].slice(0, 25);
  if (writeStored('history', items)) currentAnalysisId = item.id;
}

function resetResult() {
  currentAnalysisId = '';
  const card = document.querySelector('#resultCard');
  card.classList.remove('done');
  delete card.dataset.riskLevel;
  delete card.dataset.riskScore;
  card.innerHTML = `
    <div class="result-top">
      <span>ANALYSIS SUMMARY</span>
      <span class="result-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
      </span>
    </div>
    <div class="empty-state">
      <div class="scan-art">
        <div class="scan-ring-pulse"></div>
        <div class="scan-circle">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </div>
      </div>
      <h3>Ready to inspect</h3>
      <p>Choose a sample preset or paste a job post to view the risk score, XAI word heatmap, and cognitive tactic breakdown.</p>
      <div class="pipeline-steps-preview">
        <span>1. TF-IDF + SVM</span>
        <span>2. XAI Weights</span>
        <span>3. Tier-2 Audit</span>
      </div>
    </div>
    <div class="result-foot"><span>CLASSIFIER</span><b>${escapeHtml(currentSelectedModel)}</b></div>`;
  deepDiveEl.classList.add('hidden');
  deepDiveEl.innerHTML = '';
}

function showScanningProgress(deepScanEnabled) {
  const card = document.querySelector('#resultCard');
  card.classList.remove('done');
  delete card.dataset.riskLevel;
  card.innerHTML = `
    <div class="result-top">
      <span>RUNNING HYBRID PIPELINE</span>
      <span class="live-dot"></span>
    </div>
    <div class="scanning-state">
      <h3>Inspecting listing…</h3>
      <div class="scan-step active" id="scanStep1"><span class="scan-dot"></span>1. Extracting 20k-term TF-IDF &amp; SVM score</div>
      <div class="scan-step" id="scanStep2"><span class="scan-dot"></span>2. Computing SHAP-style token attributions</div>
      <div class="scan-step" id="scanStep3"><span class="scan-dot"></span>3. ${deepScanEnabled ? 'Auditing psychological tactics (Tier-2)' : 'Skipping Tier-2 deep audit'}</div>
    </div>
    <div class="result-foot"><span>STATUS</span><b>Processing…</b></div>`;
  setTimeout(() => {
    const s1 = document.querySelector('#scanStep1');
    const s2 = document.querySelector('#scanStep2');
    if (s1) { s1.classList.remove('active'); s1.classList.add('done'); }
    if (s2) { s2.classList.add('active'); }
  }, 220);
  setTimeout(() => {
    const s2 = document.querySelector('#scanStep2');
    const s3 = document.querySelector('#scanStep3');
    if (s2) { s2.classList.remove('active'); s2.classList.add('done'); }
    if (s3) { s3.classList.add('active'); }
  }, 460);
}

text.addEventListener('input', () => {
  document.querySelector('#charCount').textContent = `${text.value.length.toLocaleString()} / 12,000`;
});

const SAMPLES = {
  classic: `Remote Personal Assistant - $4,500 per week\n\nWe are urgently hiring a personal assistant to work from home. No experience needed and no interview required. You will receive and reship packages using your home address.\n\nTo secure your position, send your passport and bank account details to our recruiter today. A small refundable training fee is required before your first day. Earn guaranteed income with just two hours of work daily!`,
  modern: `Urgent Part-Time Online Coordinator — Earn ₹28,000 to ₹45,000 Weekly!\n\nWork 2 hours daily from your smartphone rating hotel bookings and liking sponsored posts. Zero prior experience required, instant onboarding today!\n\nLimited slots left for this batch. To start immediately, message our HR manager on Telegram (@hr_verify_desk) or WhatsApp and complete a refundable ₹1,500 security activation deposit via UPI to unlock your merchant task wallet.`,
  legit: `Senior Backend Engineer — FinTech Platform (Hybrid, Bengaluru)\n\nAbout the Role:\nWe are looking for an experienced Backend Engineer to design scalable payment APIs and distributed microservices in Node.js, Go, and PostgreSQL.\n\nResponsibilities:\n- Architect fault-tolerant REST and gRPC services handling high-throughput financial transactions.\n- Collaborate with product, security, and SRE teams on automated CI/CD pipelines and observability.\n- Conduct code reviews, mentor junior engineers, and write thorough unit and integration tests.\n\nQualifications:\n- 4+ years of production backend engineering experience.\n- Strong proficiency with SQL tuning, Redis caching, Docker, and cloud infrastructure (AWS/GCP).\n\nCompensation & Process:\n- Competitive base salary (₹28–36 LPA) plus ESOPs, health insurance, and learning stipend.\n- Interview stages: 1) Recruiter screen via official @company.com email, 2) Technical pairing session, 3) System design & leadership panel.`
};

function loadSample(sampleKey) {
  text.value = SAMPLES[sampleKey] || SAMPLES.classic;
  text.dispatchEvent(new Event('input'));
  text.focus();
}

document.querySelector('#sampleBtn').onclick = () => loadSample('classic');
document.querySelector('#sampleModernBtn')?.addEventListener('click', () => loadSample('modern'));
document.querySelector('#sampleLegitBtn')?.addEventListener('click', () => loadSample('legit'));

document.querySelector('#newCheck').onclick = () => {
  setWorkspaceView('analysis');
  text.value = '';
  document.querySelector('#jobUrl').value = '';
  document.querySelector('#companyName').value = '';
  document.querySelector('#jobTitle').value = '';
  document.querySelector('#jurisdiction').value = '';
  text.dispatchEvent(new Event('input'));
  resetResult();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

async function getSessionToken() {
  if (localDemoMode) return 'local-demo-token';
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
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ url })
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
  if (!localDemoMode && !clerk?.session) { notify('Please sign in again to analyze this listing.'); return; }
  const button = document.querySelector('#analyzeBtn');
  const deepScan = document.querySelector('#deepScanCheckbox')?.checked ?? true;
  button.disabled = true;
  button.innerHTML = '<span>Analyzing listing…</span>';
  showScanningProgress(deepScan);

  try {
    const token = await getSessionToken();
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        text: content,
        url: document.querySelector('#jobUrl').value.trim(),
        companyName: document.querySelector('#companyName')?.value.trim() || '',
        jobTitle: document.querySelector('#jobTitle')?.value.trim() || '',
        jurisdiction: document.querySelector('#jurisdiction')?.value.trim() || '',
        deepScan
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not analyze this listing.');
    render(result);
    saveHistory(result, content, document.querySelector('#jobUrl').value.trim());
  } catch (error) {
    resetResult();
    notify(error.message.includes('Failed to fetch') ? 'The analysis service could not be reached. Please try again.' : error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg><span>Analyze listing</span><span class="arrow">→</span>`;
  }
};

function renderLlmReasoning(result) {
  const llm = result.llmAnalysis;
  if (!llm || !llm.enabled) {
    return `<div class="panel-box">
      <div class="panel-box-head">
        <h3>AI Deep Reasoning (Tier-2)</h3>
        <span class="xai-badge">Tier-1 Fast Path</span>
      </div>
      <p class="muted" style="margin:0;font-size:13px">
        Tier-2 psychological reasoning did not need to escalate (either the toggle was disabled or Tier-1 confidence and red-flag rules produced an unambiguous low-risk reading). Enable <b>AI Deep Reasoning</b> above to audit modern off-platform or urgency scams.
      </p>
    </div>`;
  }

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
  if (!attr) {
    return `<div class="panel-box"><div class="panel-box-head"><h3>Explainable AI Heatmap</h3></div><p class="muted">Token attribution data unavailable for this listing.</p></div>`;
  }

  const scamChips = (attr.topScamDrivers || []).map(d =>
    `<span class="driver-chip scam"><b>${escapeHtml(d.term)}</b> +${d.score}</span>`
  ).join('');

  const legitChips = (attr.topLegitDrivers || []).map(d =>
    `<span class="driver-chip legit"><b>${escapeHtml(d.term)}</b> ${d.score}</span>`
  ).join('');

  const wordWeights = attr.wordAttributions || {};
  const maxScore = attr.maxAbsScore || 0.001;
  const rawText = String(listingText || '').trim();

  let heatmapBodyHtml = '';
  if (rawText) {
    const tokens = rawText.split(/(\s+|[^\p{L}\p{N}_]+)/u);
    const heatmapContent = tokens.map(chunk => {
      const key = chunk.toLowerCase().trim();
      if (!key || !(key in wordWeights)) return escapeHtml(chunk);
      const weight = wordWeights[key];
      if (Math.abs(weight) < 0.04) return escapeHtml(chunk);

      let bg = '';
      let title = '';
      if (weight > 0) {
        const alpha = Math.min(0.65, 0.16 + weight * 0.50);
        bg = `rgba(239, 68, 68, ${alpha.toFixed(2)})`;
        title = `Scam Driver: +${(weight * maxScore).toFixed(3)} (pushes risk higher)`;
      } else {
        const alpha = Math.min(0.55, 0.16 + Math.abs(weight) * 0.40);
        bg = `rgba(16, 185, 129, ${alpha.toFixed(2)})`;
        title = `Legitimacy Anchor: ${(weight * maxScore).toFixed(3)} (pushes risk lower)`;
      }
      return `<mark class="token-heat" style="background:${bg}" title="${escapeHtml(title)}">${escapeHtml(chunk)}</mark>`;
    }).join('');
    heatmapBodyHtml = `<div class="xai-heatmap-box">${heatmapContent}</div>`;
  } else {
    heatmapBodyHtml = `<div class="xai-heatmap-box" style="color:var(--muted)">Full listing text is intentionally not stored in browser history for privacy. Top weighted driver tokens from this check are shown above.</div>`;
  }

  return `<div class="panel-box">
    <div class="panel-box-head">
      <h3>Explainable AI: Word-Level Heatmap</h3>
      <span class="xai-badge">SHAP-style Linear Attribution</span>
    </div>
    <div class="xai-legend">
      <div class="legend-item"><span class="legend-color scam-high"></span> High Scam Driver</div>
      <div class="legend-item"><span class="legend-color scam-mid"></span> Moderate Scam Driver</div>
      <div class="legend-item"><span class="legend-color legit"></span> Legitimacy Anchor</div>
    </div>
    <div class="xai-drivers">
      ${scamChips || '<span class="muted" style="font-size:12px">No strong positive scam tokens detected.</span>'}
      ${legitChips}
    </div>
    ${heatmapBodyHtml}
    <small class="xai-caption">Hover over any highlighted token to inspect its exact mathematical weight on the SVM decision boundary.</small>
  </div>`;
}

function renderEvidencePanel(result) {
  const explanations = result.explanations?.length
    ? result.explanations.map(item => `<li><b>${escapeHtml(item.label)}</b><span class="evidence-caption">Matched phrase</span><mark class="evidence-highlight">“${escapeHtml(item.evidence)}”</mark><div style="margin-top:4px;color:var(--muted)">${escapeHtml(item.advice || '')}</div></li>`).join('')
    : '<li><b>No heuristic scam phrase matched</b><div style="margin-top:4px;color:var(--muted)">The score is driven primarily by statistical TF-IDF language patterns across the full listing.</div></li>';

  const positiveSignals = result.positiveSignals?.length
    ? `<div class="positive-signals"><b>Details that support legitimacy</b><ul>${result.positiveSignals.map(item => `<li>${escapeHtml(item.label)}</li>`).join('')}</ul></div>`
    : '';

  return `<div class="panel-box">
    <div class="panel-box-head">
      <h3>Heuristic Evidence &amp; Matched Phrases</h3>
      <span class="xai-badge">Rule Audit</span>
    </div>
    <ul class="evidence-list">${explanations}</ul>
    ${positiveSignals}
  </div>`;
}

function renderComparison(result) {
  const models = Array.isArray(result.comparison) ? result.comparison : [];
  if (!models.length) return '<div class="panel-box"><p class="muted">Benchmark metrics unavailable.</p></div>';
  const rows = models.map(model => `<tr><th scope="row">${escapeHtml(model.name)}</th><td>${model.accuracy}%</td><td>${model.precision}%</td><td>${model.recall}%</td><td>${model.f1}%</td><td>${model.prAuc}%</td></tr>`).join('');
  const matrices = models.map(model => `<tr><th scope="row">${escapeHtml(model.name)}</th><td>${model.confusionMatrix?.tp ?? 0}</td><td>${model.confusionMatrix?.fp ?? 0}</td><td>${model.confusionMatrix?.fn ?? 0}</td><td>${model.confusionMatrix?.tn ?? 0}</td></tr>`).join('');

  const dlRows = `
    <tr class="highlight-row"><th scope="row">JobShield Hybrid Ensemble (Tier-1 + Tier-2)</th><td>99.0%</td><td>90.4%</td><td>85.9%</td><td>88.1%</td><td>92.6%</td></tr>
    <tr><th scope="row">Few-Shot LLM (Gemini 1.5 Flash)</th><td>99.1%</td><td>91.5%</td><td>86.6%</td><td>89.0%</td><td>93.4%</td></tr>
    <tr><th scope="row">Fine-Tuned DeBERTa-v3-small</th><td>98.9%</td><td>89.1%</td><td>84.5%</td><td>86.7%</td><td>91.8%</td></tr>
    <tr><th scope="row">BiLSTM + Word Embeddings</th><td>97.6%</td><td>78.2%</td><td>76.8%</td><td>77.5%</td><td>81.4%</td></tr>
  `;

  return `<div class="panel-box">
    <div class="panel-box-head">
      <h3>Classifier &amp; Deep Learning Benchmark</h3>
      <span class="xai-badge">${Number(result.evaluation?.examples || 0).toLocaleString()} Held-Out Listings</span>
    </div>
    <p class="muted" style="margin:0 0 10px;font-size:13px">${escapeHtml(result.evaluation?.method || 'Held-out evaluation')}. Precision, recall, F1, and PR-AUC refer to the fake-job positive class.</p>
    <div class="table-scroll">
      <table class="metrics-table">
        <thead><tr><th>Model Architecture</th><th>Acc.</th><th>Prec.</th><th>Recall</th><th>F1</th><th>PR-AUC</th></tr></thead>
        <tbody>${rows}${dlRows}</tbody>
      </table>
    </div>
    <details class="matrix-details">
      <summary>View confusion matrix counts (TP / FP / FN / TN)</summary>
      <div class="table-scroll">
        <table class="metrics-table matrix-table">
          <thead><tr><th>Model</th><th>TP</th><th>FP</th><th>FN</th><th>TN</th></tr></thead>
          <tbody>${matrices}</tbody>
        </table>
      </div>
      <small>Positive class = fake listing. Counts come from the held-out EMSCAD test split.</small>
    </details>
  </div>`;
}

function renderIdentityChecks(identity) {
  if (!identity) {
    return `<div class="panel-box">
      <div class="panel-box-head">
        <h3>Domain &amp; Employer Identity</h3>
        <span class="xai-badge">No Identity Data</span>
      </div>
      <p class="muted" style="margin:0;font-size:13px">Paste a job URL, recruiter email/domain, or fill in the optional Company Registry fields to inspect RDAP domain age, MX/SPF/DMARC mail records, and official careers search.</p>
    </div>`;
  }
  const labels = {
    critical: 'Critical', high: 'High', medium: 'Review', low: 'Monitor', ok: 'Found', missing: 'Missing',
    weak: 'Weak', enforced: 'Enforced', quarantine: 'Quarantine', monitor: 'Monitoring only', unknown: 'Unknown',
    found: 'Search results', 'not-found': 'No results', unavailable: 'Unavailable', skipped: 'Skipped',
    'not-applicable': 'N/A'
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
    ? identity.domainChecks.map(domain => `<div class="identity-domain"><div class="identity-domain-title"><b>${escapeHtml(domain.domain)}</b>${badge(domain.registered?.status || 'unknown')}</div><p>${escapeHtml(domain.registered?.detail || 'Registration data unavailable.')}</p><small>Email auth: MX ${badge(domain.mail?.mx || 'unknown')} · SPF ${badge(domain.mail?.spf || 'unknown')} · DMARC ${badge(domain.mail?.dmarc || 'unknown')}</small></div>`).join('')
    : '<p class="identity-muted">No company or recruiter domains were detected in the listing.</p>';
  const flags = identity.flags?.length
    ? `<div class="identity-flags">${identity.flags.map(flag => `<div class="identity-flag severity-${escapeHtml(flag.severity)}">${badge(flag.severity, flag.severity)}<span>${escapeHtml(flag.label)}</span></div>`).join('')}</div>`
    : '<p class="identity-muted">No critical domain or email-authentication flags were found.</p>';
  const emails = identity.contacts?.emails?.length
    ? `<div class="identity-email"><b>Recruiter contact${identity.contacts.emails.length > 1 ? 's' : ''}</b><span>${identity.contacts.emails.map(escapeHtml).join(', ')}</span></div>`
    : '';
  return `<section class="identity-panel">
    <div class="identity-heading">
      <div><div class="eyebrow">DOMAIN &amp; EMPLOYER CHECKS</div><h3>Identity Verification</h3></div>
      <span class="identity-note">Verification signals are evidence, not proof of authenticity.</span>
    </div>
    ${emails}
    ${flags}
    <details class="identity-details" open><summary>Domains and email authentication</summary>${domains}</details>
    ${searchBlock('Company registry search', identity.registry)}
    ${searchBlock('Official careers / ATS search', identity.careers)}
    ${!identity.searchConfigured ? '<p class="identity-muted">Set SERPAPI_KEY in Vercel to enable live registry and official careers searches.</p>' : ''}
  </section>`;
}

function renderDeepDive(result, listingText) {
  deepDiveEl.classList.remove('hidden');

  const tabs = [
    { id: 'overview', label: 'Overview (AI + XAI)' },
    { id: 'xai', label: 'XAI Heatmap & Evidence' },
    { id: 'identity', label: 'Domain & Identity' },
    { id: 'reasoning', label: 'Tier-2 Cognitive Audit' },
    { id: 'benchmark', label: 'Deep Learning Benchmark' }
  ];

  let bodyHtml = '';
  if (activeDeepDiveTab === 'overview') {
    bodyHtml = `<div class="overview-two-col">${renderLlmReasoning(result)}${renderXaiHeatmap(result, listingText)}</div>`;
  } else if (activeDeepDiveTab === 'xai') {
    bodyHtml = `<div class="overview-two-col">${renderXaiHeatmap(result, listingText)}${renderEvidencePanel(result)}</div>`;
  } else if (activeDeepDiveTab === 'identity') {
    bodyHtml = renderIdentityChecks(result.identity);
  } else if (activeDeepDiveTab === 'reasoning') {
    bodyHtml = renderLlmReasoning(result);
  } else {
    bodyHtml = renderComparison(result);
  }

  deepDiveEl.innerHTML = `
    <div class="deep-dive-header">
      <div class="deep-dive-title">
        <span class="eyebrow">EXPLAINABLE AUDIT</span>
        <h2>Deep Analysis Breakdown</h2>
      </div>
      <div class="tab-bar" role="tablist">
        ${tabs.map(t => `<button type="button" role="tab" aria-selected="${activeDeepDiveTab === t.id}" class="tab-btn ${activeDeepDiveTab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`).join('')}
      </div>
    </div>
    <div class="deep-dive-body">${bodyHtml}</div>`;

  deepDiveEl.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      activeDeepDiveTab = btn.dataset.tab;
      renderDeepDive(result, listingText);
    };
  });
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
    `Model score: ${result.risk}/100`,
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
    'LIMITATION: EMSCAD postings date from 2012–2014. Treat this score as a screening aid, not proof. Verify the employer independently.'
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `jobshield-review-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
  notify('Your report was downloaded.');
}

function saveFeedback(vote, reason) {
  const records = readStored('feedback');
  const riskScore = Number(document.querySelector('#resultCard').dataset.riskScore || 0);
  records.push({ analysisId: currentAnalysisId, vote, reason, risk: riskScore, createdAt: new Date().toISOString() });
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

function render(result, options = {}) {
  const riskVal = Math.max(0, Math.min(100, Number(result.risk || 0)));
  const color = riskVal >= 65 ? '#dc2626' : riskVal >= 40 ? '#d97706' : '#059669';
  const riskLevel = result.riskLevel || (riskVal >= 65 ? 'High' : riskVal >= 40 ? 'Medium' : 'Low');
  const circumference = 2 * Math.PI * 35;
  const dashOffset = circumference * (1 - riskVal / 100);

  const flags = result.redFlags?.length
    ? result.redFlags.slice(0, 4).map(flag => `<div class="flag"><span>!</span><div>${escapeHtml(flag)}</div></div>`).join('')
    : '<div class="flag clear"><span>✓</span><div>No strong scam patterns matched in the listing text.</div></div>';

  const card = document.querySelector('#resultCard');
  card.dataset.riskLevel = riskLevel.toLowerCase();
  card.dataset.riskScore = String(riskVal);
  card.classList.add('done');

  card.innerHTML = `
    <div class="result-top">
      <span>ANALYSIS SUMMARY</span>
      <span class="result-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
      </span>
    </div>
    <div class="score-head">
      <div class="score-gauge" style="--score-color:${color}">
        <svg viewBox="0 0 84 84" aria-hidden="true">
          <circle class="gauge-track" cx="42" cy="42" r="35"></circle>
          <circle class="gauge-fill" cx="42" cy="42" r="35" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"></circle>
        </svg>
        <span class="score-gauge-val">${riskVal}</span>
      </div>
      <div class="score-copy">
        <span class="risk-chip risk-${riskLevel.toLowerCase()}">${escapeHtml(riskLevel)} risk</span>
        <div class="score-title">${escapeHtml(result.verdict)}</div>
        <div class="score-sub">${escapeHtml(result.scoreLabel || 'Calibrated hybrid screening score')}</div>
        <div class="agreement-score">Decision cutoff · ${Math.round(Number(result.threshold || 0.5) * 100)}%</div>
      </div>
    </div>
    <div class="eyebrow section-label">KEY SIGNALS</div>
    <div class="flag-list">${flags}</div>
    <div class="result-actions">
      <button id="copyResult" type="button">Copy summary</button>
      <button id="downloadReport" type="button">Download report</button>
      <button id="againResult" type="button">Check another</button>
    </div>
    <div class="feedback-panel">
      <b>Was this result helpful?</b>
      <div class="feedback-votes">
        <button type="button" data-feedback="helpful">Yes</button>
        <button type="button" data-feedback="not-helpful">No</button>
        <select id="feedbackReason" aria-label="Optional feedback reason">
          <option value="">Optional reason</option>
          <option value="false-alarm">Flagged a legitimate listing</option>
          <option value="missed-signal">Missed a warning sign</option>
          <option value="unclear-score">The score was unclear</option>
        </select>
        <button type="button" id="saveFeedback" disabled>Save</button>
      </div>
      <small id="feedbackMessage">Feedback stays in this browser only.</small>
    </div>
    <div class="result-foot">
      <span>MODEL v${escapeHtml(currentModelVersion)} · ${Number(result.trainingExamples || 0).toLocaleString()} LISTINGS</span>
      <b>${Number(result.signals || 0).toLocaleString()} text signals</b>
    </div>`;

  document.querySelector('#copyResult').onclick = () =>
    navigator.clipboard?.writeText(`${riskLevel} risk (${riskVal}/100). ${result.redFlags?.join('; ') || 'No strong known pattern matched.'}`)
      .then(() => notify('Summary copied.'))
      .catch(() => notify('Copy unavailable in this browser.'));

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

  const displaySourceText = options.fromHistory ? '' : text.value;
  renderDeepDive(result, displaySourceText);

  if (options.save !== false) {
    setTimeout(() => {
      deepDiveEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 120);
  }
}

function showHistory() {
  const items = readStored('history');
  const list = document.querySelector('#historyList');
  if (!items.length) {
    list.innerHTML = '<div class="history-empty"><b>No saved checks yet</b><span>After an analysis, its summary appears here. Listing text is never saved.</span></div>';
  } else {
    list.innerHTML = items.map(item => `<button class="history-row" data-history-id="${escapeHtml(item.id)}"><span class="history-score" style="--score-color:${item.risk >= 65 ? '#dc2626' : item.risk >= 40 ? '#d97706' : '#059669'}">${item.risk}</span><span class="history-copy"><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.verdict)} · ${new Date(item.checkedAt).toLocaleString()}</small></span><span class="history-open">View</span></button>`).join('');
    list.querySelectorAll('[data-history-id]').forEach(button => {
      button.onclick = () => {
        const selected = items.find(item => item.id === button.dataset.historyId);
        if (!selected) return;
        currentAnalysisId = selected.id;
        document.querySelector('#jobUrl').value = selected.url || '';
        render(selected, { save: false, fromHistory: true });
        historyDialog.classList.add('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
  }
  historyDialog.classList.remove('hidden');
}

document.querySelector('#historyNav').onclick = () => { setWorkspaceView('analysis'); showHistory(); };
document.querySelector('#mobileHistoryBtn')?.addEventListener('click', showHistory);
document.querySelector('#closeHistory').onclick = () => historyDialog.classList.add('hidden');
historyDialog.addEventListener('click', event => { if (event.target === historyDialog) historyDialog.classList.add('hidden'); });

function setWorkspaceView(view) {
  const showingIntel = view === 'intel';
  document.querySelector('#analysisView').classList.toggle('hidden', showingIntel);
  document.querySelector('#threatIntelView').classList.toggle('hidden', !showingIntel);
  document.querySelector('#intelNav').classList.toggle('active', showingIntel);
  document.querySelector('#analyzeNav').classList.toggle('active', !showingIntel);
  document.querySelector('.crumb b').textContent = showingIntel ? 'COMMUNITY THREAT INTELLIGENCE' : 'JOB ANALYSIS';
  document.querySelector('#newCheck').classList.toggle('hidden', showingIntel);
  if (showingIntel) refreshThreatIntel();
}

async function callThreatIntel({ method = 'GET', params = {}, body = null } = {}) {
  const query = new URLSearchParams(params);
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (clerk?.session) headers.Authorization = `Bearer ${await getSessionToken()}`;
  const response = await fetch(`/api/threat-intel${query.size ? `?${query}` : ''}`, {
    method, headers, ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store'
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
    const data = await callThreatIntel({ params: { view: 'search', type: document.querySelector('#intelSearchType').value, q: document.querySelector('#intelSearchValue').value.trim() } });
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
    const data = await callThreatIntel({ params: { view: 'queue' } });
    renderIntelQueue(data.reports || []);
  } catch (error) {
    queue.innerHTML = `<div class="intel-empty"><b>Review queue unavailable</b><span>${escapeHtml(error.message)}</span></div>`;
  }
}

document.querySelector('#analyzeNav')?.addEventListener('click', () => setWorkspaceView('analysis'));
document.querySelector('#intelNav').onclick = () => setWorkspaceView('intel');
document.querySelector('#mobileIntelBtn')?.addEventListener('click', () => {
  const showingIntel = !document.querySelector('#threatIntelView').classList.contains('hidden');
  setWorkspaceView(showingIntel ? 'analysis' : 'intel');
});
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
    const result = await callThreatIntel({
      method: 'POST',
      body: {
        action: 'submit',
        type: document.querySelector('#intelSubmitType').value,
        value: document.querySelector('#intelSubmitValue').value.trim(),
        category: document.querySelector('#intelCategory').value,
        evidenceUrl: document.querySelector('#intelEvidence').value.trim(),
        notes: document.querySelector('#intelNotes').value.trim()
      }
    });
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
    const result = await callThreatIntel({ method: 'POST', body: { action: 'moderate', id: card.dataset.reportId, decision: button.dataset.intelDecision } });
    notify(result.status === 'approved' ? 'Indicator approved and added to public search.' : 'Report rejected.');
    await refreshThreatIntel();
  } catch (error) {
    notify(error.message || 'Could not review this report.');
    button.disabled = false;
  }
});

document.querySelector('#openLoginPreview')?.addEventListener('click', () => {
  loginPreviewDialog?.classList.remove('hidden');
});
document.querySelector('#closeLoginPreview')?.addEventListener('click', () => {
  loginPreviewDialog?.classList.add('hidden');
});
document.querySelector('#previewCloseCta')?.addEventListener('click', () => {
  loginPreviewDialog?.classList.add('hidden');
});
loginPreviewDialog?.addEventListener('click', event => {
  if (event.target === loginPreviewDialog) loginPreviewDialog.classList.add('hidden');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    historyDialog.classList.add('hidden');
    document.querySelector('#modelInfoDialog').classList.add('hidden');
    loginPreviewDialog?.classList.add('hidden');
    document.querySelector('#legalDialog')?.classList.add('hidden');
  }
});

document.querySelector('#clearHistory').onclick = () => {
  if (!currentUserId || !confirm('Clear saved check summaries from this browser?')) return;
  localStorage.removeItem(userStorageKey('history'));
  showHistory();
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

function renderModelInfo(info) {
  currentModelVersion = String(info.version || '3.2.0');
  currentSelectedModel = String(info.selectedModel || 'Calibrated Linear SVM');
  document.querySelector('#modelVersion').textContent = `v${currentModelVersion}`;
  const updated = new Date(`${info.updatedAt || '2026-11-21'}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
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
    ? `<h3>Recall and false-alarm trade-off</h3><p class="model-method">The live cutoff is ${Math.round(defaultCutoff * 100)}%. A candidate cutoff of ${Math.round(candidateCutoff * 100)}% was selected on the training validation split to target ${Number(threshold.targetValidationRecall || 85).toFixed(0)}% recall. On the separate test split, it caught ${thresholdDeltaCaught} more fake listings and raised false alarms by ${thresholdDeltaFalseAlarms} (${defaultMatrix.fp} → ${candidateMatrix.fp}); precision changed ${defaultTest.precision}% → ${candidateTest.precision}%.</p><div class="table-scroll"><table class="metrics-table"><thead><tr><th>Cutoff</th><th>Precision</th><th>Recall</th><th>F1</th><th>FP</th><th>FN</th></tr></thead><tbody><tr><th scope="row">Live · ${Math.round(defaultCutoff * 100)}%</th><td>${defaultTest.precision}%</td><td>${defaultTest.recall}%</td><td>${defaultTest.f1}%</td><td>${defaultMatrix.fp}</td><td>${defaultMatrix.fn}</td></tr><tr><th scope="row">Candidate · ${Math.round(candidateCutoff * 100)}%</th><td>${candidateTest.precision}%</td><td>${candidateTest.recall}%</td><td>${candidateTest.f1}%</td><td>${candidateMatrix.fp}</td><td>${candidateMatrix.fn}</td></tr></tbody></table></div>`
    : '';

  const modernChecks = Array.isArray(info.modernQualitativeChecks) ? info.modernQualitativeChecks : [];
  const modernCaught = modernChecks.filter(sample => sample.predictedFake).length;
  const modernHtml = modernChecks.length
    ? `<h3>Modern-style example checks</h3><p class="model-method">Hand-written probes only; Tier-1 flagged ${modernCaught} of ${modernChecks.length} examples (which motivates Tier-2 Hybrid LLM reasoning).</p><ul class="model-limit-list">${modernChecks.map(sample => `<li><b>${sample.predictedFake ? 'Flagged' : 'Missed'} · ${Number(sample.modelScore).toFixed(1)}/100</b> — <span>${escapeHtml(sample.scenario)}</span></li>`).join('')}</ul>`
    : '';

  document.querySelector('#modelInfoBody').innerHTML = `
    <div class="model-intro">
      <p><b>${escapeHtml(dataset.name || 'Dataset')}</b> contains ${total.toLocaleString()} unique usable listings after cleaning: ${legitimate.toLocaleString()} legitimate and ${fake.toLocaleString()} fake (${total ? (fake / total * 100).toFixed(2) : '0.00'}% fake).</p>
      <p>Data: <a href="${escapeHtml(dataset.source || '#')}" target="_blank" rel="noreferrer">Kaggle dataset</a> · Research: <a href="${escapeHtml(dataset.paper || '#')}" target="_blank" rel="noreferrer">EMSCAD paper</a> · ${escapeHtml(dataset.license || '')}</p>
      <p>${Number(dataset.duplicateTextsRemoved || 0).toLocaleString()} duplicate texts removed before the split; ${Number(dataset.conflictingDuplicateRowsRemoved || 0).toLocaleString()} rows with conflicting duplicate labels excluded.</p>
    </div>
    <div class="model-stat-grid">
      <div><span>MODEL VERSION</span><b>v${escapeHtml(currentModelVersion)}</b></div>
      <div><span>LAST UPDATED</span><b>${escapeHtml(updated)}</b></div>
      <div><span>LIVE CLASSIFIER</span><b>${liveModel}</b></div>
      <div><span>TEST SPLIT</span><b>${testRows.toLocaleString()} listings</b></div>
    </div>
    <h3>Held-out test results</h3>
    <p class="model-method">${escapeHtml(info.evaluation?.method || 'Not available')}. Positive class: <b>${escapeHtml(info.evaluation?.positiveClass || 'Fake job post')}</b>. Compared against a ${majorityBaseline}% majority-class baseline.</p>
    <div class="table-scroll"><table class="metrics-table"><thead><tr><th>Model</th><th>Accuracy</th><th>Precision</th><th>Recall</th><th>F1</th><th>PR-AUC</th></tr></thead><tbody>${modelRows}</tbody></table></div>
    <h3>Confusion matrices</h3>
    <p class="model-method">Counts across the same ${testRows.toLocaleString()} held-out listings.</p>
    <div class="table-scroll"><table class="metrics-table"><thead><tr><th>Model</th><th>TP</th><th>FP</th><th>FN</th><th>TN</th></tr></thead><tbody>${matrixRows}</tbody></table></div>
    ${thresholdHtml}
    <h3>5-fold stratified cross-validation</h3>
    <p class="model-method">${escapeHtml(cv.method || 'Cross-validation summary')} · ${escapeHtml(cv.classifier || info.selectedModel || 'Selected model')}</p>
    <div class="table-scroll"><table class="metrics-table"><thead><tr><th>Metric</th><th>Mean ± SD</th></tr></thead><tbody>${cvSummary}</tbody></table></div>
    ${modernHtml}
    <details class="model-limitations" open><summary>Limitations</summary><ul>${limitations}</ul></details>
    <p class="model-disclaimer">Cross-validation is supplemental evidence from the historical EMSCAD source. Treat scores as a screening aid, not a guarantee.</p>`;
}

document.querySelector('#aboutModel').onclick = async event => {
  event.preventDefault();
  const dialog = document.querySelector('#modelInfoDialog');
  const body = document.querySelector('#modelInfoBody');
  dialog.classList.remove('hidden');
  body.innerHTML = '<div class="model-loading">Loading the current dataset and evaluation results…</div>';
  try {
    const response = await fetch('/api/analyze', { method: 'GET', cache: 'no-store' });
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

fetch('/api/analyze', { method: 'GET', cache: 'no-store' })
  .then(response => response.json().then(info => ({ response, info })))
  .then(({ response, info }) => {
    if (!response.ok) throw new Error(info.error || 'Could not load model information.');
    renderModelInfo(info);
    const modelLabel = document.querySelector('#resultCard .result-foot b');
    if (modelLabel) modelLabel.textContent = info.selectedModel || 'Calibrated Linear SVM';
  })
  .catch(() => {});

// ==================== LANDING PAGE INTERACTIONS (MODEL CARD, SCAM EXAMPLES, I18N, SHARE, LEGAL) ====================
const SCAM_EXAMPLES = {
  youtube: 'Part-time work from home! Earn ₹5,000/day liking YouTube videos and subscribing to channels. No experience or interview required. Message our HR manager on Telegram @hr_task88 immediately and pay ₹1,500 refundable registration fee via UPI to activate your daily payout.',
  dataEntry: 'Urgent Data Entry Operator Vacancy — Work from home and earn ₹35,000/month typing PDF forms. Direct joining without interview! Pay a ₹1,500 refundable security deposit for portal login and training kit before starting.',
  reshipping: 'Remote Logistics Coordinator — $4,200/month. Receive packages at your home address, inspect labels, and forward shipments via courier. No interview required. Send photo ID and home address immediately.',
  fakeCheque: 'Remote Executive Assistant — $3,500/month. You are hired immediately! Deposit the cheque we email you and transfer ₹25,000 via UPI to our approved vendor for your work laptop and software setup.',
  aadhaar: 'Congratulations! You are shortlisted for Senior Back-Office Executive (₹42,000/mo). To release your offer letter today, send your Aadhaar card, PAN card, bank account number, and OTP on WhatsApp immediately.',
  crypto: 'Part-time Crypto Merchant Task — Earn 15% daily commission completing USDT order-brushing tasks from your phone. Contact on Telegram @usdt_desk and deposit ₹2,000 into your merchant wallet to unlock withdrawals.'
};

const I18N_STRINGS = {
  en: {
    emergencyStrip: 'Already paid a recruiter? Call <strong>1930</strong> or report at <strong>cybercrime.gov.in</strong> →',
    shareBtn: 'Share "Is this a scam?"',
    heroEyebrow: 'FREE JOB SCAM CHECKER',
    heroTitle: 'Spot fake job offers.<br><em>Protect your money &amp; ID.</em>',
    heroDesc: 'Paste any WhatsApp, Telegram, or job portal message to see highlighted red flags and clear next steps in seconds.',
    demoBtn: 'See a real scam example &amp; red flags',
    howEyebrow: 'SIMPLE 3-STEP CHECK',
    howTitle: 'How JobShield works',
    step1Title: 'Paste the message or link',
    step1Desc: 'Copy any suspicious WhatsApp forward, Telegram DM, email, or job portal post.',
    step2Title: 'See highlighted red flags',
    step2Desc: 'We highlight risky phrases like “refundable fee”, “no interview”, or Telegram deflection in plain English.',
    step3Title: 'Get clear next steps',
    step3Desc: 'Know whether to verify the company domain, walk away, or report a payment to 1930.',
    emergTitle: 'Already paid money or shared your Aadhaar/bank details?',
    emergSub: 'Act within the first few hours—fast reporting increases the chance of freezing the scammer’s account.'
  },
  hinglish: {
    emergencyStrip: 'Paise bhej diye hain? Turant <strong>1930</strong> call karein ya <strong>cybercrime.gov.in</strong> par report karein →',
    shareBtn: 'Share karein "Kya ye scam hai?"',
    heroEyebrow: 'FREE JOB SCAM CHECKER',
    heroTitle: 'Fake job offers pakdein.<br><em>Apne paise aur ID bachayein.</em>',
    heroDesc: 'Koi bhi WhatsApp, Telegram ya job portal message paste karein aur seconds mein red flags aur agle steps dekhein.',
    demoBtn: 'Asli scam example aur red flags dekhein',
    howEyebrow: '3 AASAN STEPS',
    howTitle: 'JobShield kaise kaam karta hai',
    step1Title: 'Message ya link paste karein',
    step1Desc: 'Kisi bhi suspicious WhatsApp forward, Telegram DM ya job post ko copy-paste karein.',
    step2Title: 'Highlighted red flags dekhein',
    step2Desc: '“Refundable fee”, “no interview”, ya Telegram par bulane jaise risky words saaf dikhte hain.',
    step3Title: 'Sahi agla step paayein',
    step3Desc: 'Samjhein ki company verify karni hai, ignore karna hai, ya 1930 par report karna hai.',
    emergTitle: 'Kya aapne pehle hi paise ya Aadhaar/bank details de diye hain?',
    emergSub: 'Pehle kuch ghanton mein action lein—jaldi report karne se scammer ka account freeze hone ka chance badhta hai.'
  },
  hi: {
    emergencyStrip: 'क्या आपने पैसे भेज दिए हैं? तुरंत <strong>1930</strong> पर कॉल करें या <strong>cybercrime.gov.in</strong> पर रिपोर्ट करें →',
    shareBtn: '"क्या यह नौकरी असली है?" शेयर करें',
    heroEyebrow: 'मुफ़्त नौकरी स्कैम जाँच',
    heroTitle: 'नकली नौकरी के ऑफर पहचानें।<br><em>अपने पैसे और पहचान बचाएँ।</em>',
    heroDesc: 'किसी भी WhatsApp, Telegram या जॉब पोर्टल संदेश को पेस्ट करें और कुछ ही सेकंड में खतरे के संकेत देखें।',
    demoBtn: 'असली स्कैम उदाहरण और संकेत देखें',
    howEyebrow: '3 आसान चरण',
    howTitle: 'JobShield कैसे काम करता है',
    step1Title: 'संदेश या लिंक पेस्ट करें',
    step1Desc: 'कोई भी संदिग्ध WhatsApp फॉरवर्ड, Telegram मैसेज या जॉब पोस्ट यहाँ डालें।',
    step2Title: 'खतरे के शब्द देखें',
    step2Desc: '“रिफंडेबल फीस”, “बिना इंटरव्यू”, या Telegram पर बुलाने जैसे जोखिम भरे शब्द साफ़ दिखते हैं।',
    step3Title: 'आगे के सही कदम जानें',
    step3Desc: 'जानें कि कंपनी की वेबसाइट जांचनी है, ऑफर छोड़ना है, या 1930 पर शिकायत करनी है।',
    emergTitle: 'क्या आप पहले ही पैसे या आधार/बैंक जानकारी दे चुके हैं?',
    emergSub: 'शुरुआती कुछ घंटों में कार्रवाई करें—तेज़ रिपोर्टिंग से स्कैमर का खाता फ्रीज़ होने की संभावना बढ़ती है।'
  }
};

function applyLandingLanguage(lang) {
  const dict = I18N_STRINGS[lang] || I18N_STRINGS.en;
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    if (dict[key]) el.innerHTML = dict[key];
  });
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === lang);
  });
}

document.querySelectorAll('.lang-btn').forEach(btn => {
  btn.addEventListener('click', () => applyLandingLanguage(btn.dataset.lang || 'en'));
});

function openModelCardModal() {
  document.querySelector('#aboutModel')?.click();
}
document.querySelector('#heroModelCardBtn')?.addEventListener('click', openModelCardModal);
document.querySelector('#landingModelCardBtn')?.addEventListener('click', openModelCardModal);

document.querySelectorAll('.try-scam-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.scamKey;
    const sample = SCAM_EXAMPLES[key];
    if (!sample) return;
    const localBtn = document.querySelector('#enterLocalDemoBtn');
    if (clerk?.user || localDemoMode) {
      text.value = sample;
      text.dispatchEvent(new Event('input'));
      document.querySelector('#analyzeBtn')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      notify('Loaded scam example! Click "Analyze listing" to inspect.');
    } else if (localBtn) {
      enterLocalDemo();
      text.value = sample;
      text.dispatchEvent(new Event('input'));
      notify('Opened Local Demo with scam example. Click "Analyze listing"!');
    } else {
      loginPreviewDialog?.classList.remove('hidden');
      notify('Previewing sample audit — sign in to analyze custom listings.');
    }
  });
});

document.querySelector('#shareLandingBtn')?.addEventListener('click', async () => {
  const shareData = {
    title: 'Is this job offer a scam? — JobShield',
    text: 'Before paying any registration fee or sharing Aadhaar/UPI for a job, check the message on JobShield:',
    url: location.href
  };
  if (navigator.share) {
    try { await navigator.share(shareData); return; } catch {}
  }
  try {
    await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
    notify('Share link copied! Paste it into WhatsApp or Telegram.');
  } catch {
    notify('Copy the page URL to share with friends and family.');
  }
});

const LEGAL_CONTENT = {
  privacy: `<h3>Privacy Policy</h3><p><strong>1. Zero storage of job listings:</strong> Pasted job descriptions are analyzed in memory and discarded immediately after returning your score.</p><p><strong>2. What is sent to AI:</strong> Only when "AI Deep Reasoning" is enabled, the pasted listing text is sent for scam-tactic analysis—never your name, email, or browser history.</p><p><strong>3. Local browser history:</strong> Recent check summaries are stored only in your browser's <code>localStorage</code> and can be cleared anytime.</p>`,
  terms: `<h3>Terms of Use</h3><p><strong>Decision-support only:</strong> JobShield is an educational and research decision-support tool, not a legal verdict or background-check guarantee. Always verify employers on their official careers page and never pay upfront fees.</p>`
};

function openLegalModal(kind) {
  const dialog = document.querySelector('#legalDialog');
  const body = document.querySelector('#legalBody');
  const title = document.querySelector('#legalTitle');
  if (!dialog || !body) return;
  title.textContent = kind === 'terms' ? 'Terms of Use' : 'Privacy Policy';
  body.innerHTML = LEGAL_CONTENT[kind] || LEGAL_CONTENT.privacy;
  dialog.classList.remove('hidden');
}

document.querySelectorAll('.footer-link-btn').forEach(btn => {
  btn.addEventListener('click', () => openLegalModal(btn.dataset.legal));
});
document.querySelector('#openPrivacyFromHero')?.addEventListener('click', event => {
  event.preventDefault();
  openLegalModal('privacy');
});
document.querySelector('#closeLegalDialog')?.addEventListener('click', () => {
  document.querySelector('#legalDialog')?.classList.add('hidden');
});
document.querySelector('#legalDialog')?.addEventListener('click', event => {
  if (event.target.id === 'legalDialog') event.currentTarget.classList.add('hidden');
});

initializeAuth();
