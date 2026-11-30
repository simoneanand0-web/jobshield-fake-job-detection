"use strict";

/**
 * JobShield Hybrid Ensemble: Tier-2 LLM & Cognitive Manipulation Reasoning
 * 
 * Works in tandem with the Tier-1 Calibrated Linear SVM.
 * When a listing is borderline (risk 30%-75%) or heuristic red flags trigger,
 * this module examines cognitive exploitation patterns:
 * - Artificial Urgency & Scarcity
 * - Low Barrier, Disproportionate Reward Bait
 * - Off-Platform Channel Deflection (Telegram/WhatsApp)
 * - Premature Financial or Identity Harvesting
 * - Task Scams & Mule Patterns
 * 
 * When GEMINI_API_KEY is configured, it calls Google Gemini 1.5 Flash.
 * If unconfigured or offline, it seamlessly falls back to a deterministic cognitive analyzer.
 */

const PSYCHOLOGICAL_VECTORS = [
  {
    id: "urgency_scarcity",
    name: "Artificial Urgency & Scarcity",
    pattern: /(?:urgently?\s+hiring|immediate\s+(?:start|hiring|joining)|limited\s+(?:slots?|positions?|openings?)|act\s+fast|apply\s+(?:today|immediately|now)|within\s+\d+\s+hours?|hurry|last\s+chance)/i,
    severity: "Medium",
    psychologicalEffect: "Induces FOMO and cognitive rush to bypass the victim's critical due-diligence filters.",
    advice: "Legitimate enterprise hiring moves with structured interview schedules, not 24-hour ultimatums."
  },
  {
    id: "low_barrier_high_reward",
    name: "Disproportionate Reward Cognitive Bait",
    pattern: /(?:no\s+experience\s+(?:needed|required)|no\s+(?:qualifications?|skills?)\s+needed|anyone\s+can\s+do|earn\s+\$?\d[\d,]*(?:\s*(?:per|\/)\s*(?:day|week|hr|hour))?|guaranteed\s+(?:income|payout|salary)|easy\s+work\s+from\s+home)/i,
    severity: "High",
    psychologicalEffect: "Exploits economic vulnerability by promising outsized income for negligible effort or qualifications.",
    advice: "Compare the advertised salary with industry medians. High pay with zero requirement is a classic recruitment trap."
  },
  {
    id: "platform_deflection",
    name: "Off-Platform Channel Deflection",
    pattern: /(?:whats\s?app|telegram|signal|viber|google\s+hangouts?|skype).{0,35}(?:contact|interview|message|chat|apply)|(?:contact|interview|message|chat|apply).{0,35}(?:whats\s?app|telegram|signal)/i,
    severity: "High",
    psychologicalEffect: "Lures the applicant away from job board oversight and enterprise email traceability into unmoderated encrypted channels.",
    advice: "Insist on verified business email (@company.com) or ATS communication before sharing any information."
  },
  {
    id: "financial_identity_harvesting",
    name: "Premature Financial / Identity Harvesting",
    pattern: /(?:registration|starter|training|equipment|laptop|verification|document)\s+(?:fee|charge|deposit|cost)|pay\s+\$?\d+|send\s+(?:passport|aadhaar|ssn|social\s+security|bank\s+(?:account|statement|details))/i,
    severity: "Critical",
    psychologicalEffect: "Monetizes the victim upfront or captures PII for synthetic identity theft and unauthorized banking.",
    advice: "Never transfer money or share identity documents before signing an official, verified contract."
  },
  {
    id: "task_mule_scam",
    name: "Task / Money Mule Re-Shipping Pattern",
    pattern: /(?:like\s+(?:youtube\s+)?videos?|telegram\s+tasks?|cashier\s+check|receive\s+and\s+(?:reship|forward)\s+packages?|crypto(?:currency)?|wire\s+transfer|vendor\s+account)/i,
    severity: "Critical",
    psychologicalEffect: "Coerces the applicant into money laundering or freight forwarding fraud disguised as remote tasks.",
    advice: "Handling physical packages or forwarding bank/crypto payments from home is almost exclusively illegal fraud."
  }
];

function shouldInvokeLlm(baseResult, deepScan) {
  if (deepScan === true) return true;
  if (baseResult.risk >= 25 && baseResult.risk <= 75) return true;
  if (baseResult.redFlags && baseResult.redFlags.length > 0) return true;
  return false;
}

function runLocalCognitiveAnalysis(text, baseResult) {
  const detectedTactics = [];
  for (const vector of PSYCHOLOGICAL_VECTORS) {
    const match = text.match(vector.pattern);
    if (match) {
      detectedTactics.push({
        id: vector.id,
        name: vector.name,
        severity: vector.severity,
        evidence: match[0].trim().slice(0, 100),
        psychologicalEffect: vector.psychologicalEffect,
        advice: vector.advice
      });
    }
  }

  let scamCategory = "Standard Employment Listing";
  if (detectedTactics.some(t => t.id === "task_mule_scam")) {
    scamCategory = "Task / Freight Reshipping / Mule Scheme";
  } else if (detectedTactics.some(t => t.id === "financial_identity_harvesting")) {
    scamCategory = "Advance-Fee or Identity Harvesting Fraud";
  } else if (detectedTactics.some(t => t.id === "platform_deflection")) {
    scamCategory = "Off-Platform Impersonation Scheme";
  } else if (baseResult.risk >= 65) {
    scamCategory = "High-Risk Deceptive Recruitment";
  } else if (detectedTactics.length > 0) {
    scamCategory = "Suspicious Recruitment Tactics Detected";
  }

  const checklist = [
    "Never pay money, security deposits, or background check fees to a prospective employer.",
    "Verify the job listing directly on the company's verified careers portal (e.g. workday, greenhouse, lever).",
    "Check that recruiter email headers match the company domain, not free webmail (@gmail.com / @yahoo.com)."
  ];

  if (detectedTactics.some(t => t.id === "platform_deflection")) {
    checklist.unshift("Do not conduct interviews exclusively via WhatsApp or Telegram chat.");
  }

  return {
    enabled: true,
    provider: "JobShield Hybrid Engine (Cognitive Pattern Heuristic)",
    tier: "Tier-2 Deep Reasoning",
    scamCategory,
    tactics: detectedTactics,
    tacticsCount: detectedTactics.length,
    synthesis: detectedTactics.length > 0
      ? `The listing displays ${detectedTactics.length} cognitive manipulation technique(s), including ${detectedTactics.map(t => t.name).join(", ")}. These patterns are engineered to overcome skepticism and hasten compliance.`
      : "No overt psychological manipulation hooks or urgency triggers were identified in the evaluated text.",
    checklist
  };
}

async function runGeminiAnalysis(text, baseResult, apiKey) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
  
  const systemPrompt = `You are JobShield's Chief Cyber-Fraud Analyst. Evaluate this job posting for psychological manipulation and fraud patterns.
Return a clean, valid JSON object with EXACTLY this structure:
{
  "scamCategory": "Short label (e.g. Task Scam, Advance Fee, Identity Harvesting, Legitimate Role)",
  "tactics": [
    {
      "name": "Tactic name (e.g. Artificial Urgency, Disproportionate Pay Bait, Off-Platform Deflection)",
      "severity": "Critical" | "High" | "Medium" | "Low",
      "evidence": "Quote from text (max 80 chars)",
      "psychologicalEffect": "Why scammers use this mental hook",
      "advice": "What candidate should verify"
    }
  ],
  "synthesis": "2-sentence summary of the psychological manipulation tactics detected.",
  "checklist": ["3 actionable safety verification tips for this specific listing"]
}`;

  const userContent = `Job Listing Text:\n"""\n${text.slice(0, 4000)}\n"""\n\nTier-1 SVM Risk Score: ${baseResult.risk}/100\nTier-1 Matched Flags: ${JSON.stringify(baseResult.redFlags || [])}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        contents: [
          {role: "user", parts: [{text: `${systemPrompt}\n\n${userContent}`}]}
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.1
        }
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`Gemini API returned status ${response.status}`);
    }

    const data = await response.json();
    const candidateText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) throw new Error("Empty response from Gemini");

    const parsed = JSON.parse(candidateText);
    return {
      enabled: true,
      provider: "Google Gemini 1.5 Flash (Hybrid Tier-2)",
      tier: "Tier-2 Deep Reasoning",
      scamCategory: parsed.scamCategory || "Deceptive Job Pattern",
      tactics: Array.isArray(parsed.tactics) ? parsed.tactics : [],
      tacticsCount: Array.isArray(parsed.tactics) ? parsed.tactics.length : 0,
      synthesis: parsed.synthesis || "Analyzed with multi-layered psychological scam detection.",
      checklist: Array.isArray(parsed.checklist) ? parsed.checklist : []
    };
  } catch (err) {
    clearTimeout(timeoutId);
    // Graceful fallback to local cognitive analyzer on API error or timeout
    const fallback = runLocalCognitiveAnalysis(text, baseResult);
    fallback.fallbackNotice = `Live LLM API unavailable (${err.message}). Evaluated using JobShield Cognitive Pattern Engine.`;
    return fallback;
  }
}

async function analyzeWithLlm(text, baseResult, apiKey) {
  if (apiKey && typeof apiKey === "string" && apiKey.trim().length > 10) {
    return await runGeminiAnalysis(text, baseResult, apiKey.trim());
  }
  return runLocalCognitiveAnalysis(text, baseResult);
}

module.exports = {
  shouldInvokeLlm,
  analyzeWithLlm,
  runLocalCognitiveAnalysis,
  PSYCHOLOGICAL_VECTORS
};
