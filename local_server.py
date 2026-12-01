#!/usr/bin/env python3
"""
Zero-dependency local development server for JobShield.
Run with: python local_server.py
Serves static files and implements /api/* endpoints using api/model_weights.json
so the app runs locally without Node.js, Vercel CLI, or Clerk keys.
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
import json
import math
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join(ROOT, "api", "model_weights.json")

_MODEL_CACHE = None


def load_model():
    global _MODEL_CACHE
    if _MODEL_CACHE is None and os.path.exists(MODEL_PATH):
        with open(MODEL_PATH, "r", encoding="utf-8") as f:
            _MODEL_CACHE = json.load(f)
    return _MODEL_CACHE or {}


def get_model_info():
    m = load_model()
    return {
        "version": m.get("version", "3.2.0"),
        "updatedAt": m.get("updatedAt", "2026-11-21"),
        "selectedModel": m.get("selectedModel", "Calibrated Linear SVM"),
        "modelSelection": m.get("modelSelection", {}),
        "decisionThreshold": m.get("decisionThreshold", 0.5),
        "thresholdTuning": m.get("thresholdTuning", {}),
        "crossValidation": m.get("crossValidation", {}),
        "modernQualitativeChecks": m.get("modernQualitativeChecks", []),
        "dataset": m.get("dataset", {}),
        "evaluation": m.get("evaluation", {}),
        "models": m.get("models", []),
        "limitations": [
            "Tier-1 Linear SVM is trained on the historical EMSCAD dataset (2012–2014) and may miss newer Indian Telegram, WhatsApp, or UPI task scams on its own.",
            "Tier-2 heuristic/LLM reasoning supplements Tier-1 by flagging off-platform deflection, advance-fee requests, and early Aadhaar/banking harvesting.",
            "Scores are decision-support indicators, not legal verdicts. Always verify the employer on their official careers portal."
        ],
    }


SCAM_RULES = [
    ("fee_trap", r"\b(registration fee|refundable fee|security deposit|training fee|kit fee|activation fee|processing fee|pay\s*₹|₹\s*\d+\s*(deposit|fee))\b", "Advance-Fee / Deposit Request", "CRITICAL", 28, "Requests upfront money or a 'refundable' deposit before onboarding."),
    ("off_platform", r"\b(telegram|whatsapp|wa\.me|t\.me|dm us|message hr on)\b", "Off-Platform Channel Deflection", "HIGH", 22, "Moves candidates off verifiable company email onto Telegram or WhatsApp."),
    ("easy_money", r"(₹\s*[1-9]\d{3,}|rs\.?\s*[1-9]\d{3,}|\$\s*[1-9]\d{3,})\s*/?\s*(day|week|wk|hour|hr)", "Unrealistic Pay Promise", "HIGH", 18, "Promises unusually high daily or weekly payouts for minimal effort."),
    ("no_interview", r"\b(no interview|direct joining|instant joining|no experience required|no qualification)\b", "Zero-Screening Hiring", "MEDIUM", 14, "Skips standard interviews or skill verification."),
    ("task_scam", r"\b(like youtube|liking youtube|subscribe.{0,20}earn|rate hotel|rating task|data entry|captcha|reshipping|re-shipping|crypto task|usdt)\b", "Known Task / Reshipping Pattern", "HIGH", 20, "Matches common task-based, data-entry deposit, or reshipping scam scripts."),
    ("id_harvest", r"\b(aadhaar|aadhar|pan card|bank details|upi id|otp|ssn|routing number)\b", "Early Identity / Banking Request", "HIGH", 18, "Asks for sensitive IDs, Aadhaar, or banking details before a verified offer."),
    ("urgency", r"\b(urgent hiring|limited slots|apply immediately|offer expires|today only|last few)\b", "Artificial Urgency", "MEDIUM", 10, "Pressures applicants to act quickly without verifying the employer."),
]


def analyze_listing_local(text: str, deep_scan: bool = True):
    model = load_model()
    lower = text.lower()

    # Basic Tier-1 scoring using model_weights.json tfidf/svm if available, blended with scam rules
    tfidf = model.get("tfidf", {})
    vocab = tfidf.get("vocabulary", {})
    idf = tfidf.get("idf", [])
    estimators = model.get("estimators", {})
    svm = estimators.get("Calibrated Linear SVM", {})
    coef = svm.get("coef", [])
    intercept = svm.get("intercept", 0.0)

    svm_prob = 0.15
    token_drivers = []
    if vocab and idf and coef:
        tokens = re.findall(r"[a-z0-9]+", lower)
        counts = {}
        for tok in tokens:
            counts[tok] = counts.get(tok, 0) + 1
        # TF-IDF dot product
        vec = {}
        norm_sq = 0.0
        for tok, cnt in counts.items():
            idx = vocab.get(tok)
            if idx is not None and idx < len(idf):
                w = (1.0 + math.log(cnt)) * idf[idx]
                vec[idx] = w
                norm_sq += w * w
        norm = math.sqrt(norm_sq) or 1.0
        margin = float(intercept[0] if isinstance(intercept, list) else intercept)
        contribs = []
        for idx, w in vec.items():
            if idx < len(coef):
                c = (w / norm) * coef[idx]
                margin += c
                # reverse lookup lazily for top tokens
                contribs.append((idx, c))
        svm_prob = 1.0 / (1.0 + math.exp(-max(-15.0, min(15.0, margin))))
        inv_vocab = {v: k for k, v in vocab.items()}
        contribs.sort(key=lambda x: abs(x[1]), reverse=True)
        for idx, c in contribs[:12]:
            word = inv_vocab.get(idx, "")
            if word:
                token_drivers.append({"token": word, "weight": round(c, 4)})

    matched_tactics = []
    rule_boost = 0
    red_flags = []
    for key, pattern, title, sev, pts, desc in SCAM_RULES:
        m = re.search(pattern, lower, re.IGNORECASE)
        if m:
            rule_boost += pts
            red_flags.append(f"{title}: matched '{m.group(0)}'")
            matched_tactics.append({
                "tactic": title,
                "severity": sev,
                "evidence": m.group(0),
                "explanation": desc,
            })

    tier1_score = round(svm_prob * 100, 1)
    combined_score = min(99, max(4, round(tier1_score * 0.45 + rule_boost * 1.15)))
    if not matched_tactics and tier1_score < 40:
        combined_score = min(28, round(tier1_score * 0.6))

    if combined_score >= 65:
        risk_level = "high"
        verdict = "High Risk — Likely Job Scam"
        score_label = "HIGH RISK"
    elif combined_score >= 35:
        risk_level = "medium"
        verdict = "Caution — Unverified Signals"
        score_label = "MODERATE RISK"
    else:
        risk_level = "low"
        verdict = "Low Risk — Looks Legitimate"
        score_label = "LOW RISK"

    positive_signals = []
    if re.search(r"\b(official|careers\.|linkedin\.com/company|benefits|health insurance|401k|pf|gratuity|interview process)\b", lower):
        positive_signals.append("Mentions standard hiring process or company benefits.")
    if not matched_tactics:
        positive_signals.append("No upfront fee, Telegram deflection, or ID harvesting detected.")

    llm_analysis = None
    if deep_scan:
        llm_analysis = {
            "provider": "Local Heuristic Tier-2 Audit",
            "verdict": verdict,
            "confidence": "High" if matched_tactics else "Moderate",
            "summary": (
                f"Detected {len(matched_tactics)} modern scam pattern(s) commonly used in Indian WhatsApp/Telegram job frauds."
                if matched_tactics
                else "No manipulative urgency, advance-fee traps, or off-platform deflection found in local Tier-2 check."
            ),
            "tactics": matched_tactics,
        }

    return {
        "risk": combined_score,
        "riskLevel": risk_level,
        "verdict": verdict,
        "scoreLabel": score_label,
        "redFlags": red_flags,
        "explanations": [t["explanation"] for t in matched_tactics] or ["Tier-1 ML classifier did not find strong fraud indicators."],
        "positiveSignals": positive_signals,
        "tokenAttribution": {
            "topScamDrivers": [t for t in token_drivers if t["weight"] > 0][:8],
            "topLegitDrivers": [t for t in token_drivers if t["weight"] < 0][:6],
        },
        "llmAnalysis": llm_analysis,
        "signals": {
            "tier1Probability": round(svm_prob, 4),
            "matchedRuleCount": len(matched_tactics),
        },
        "model": {
            "name": model.get("selectedModel", "Calibrated Linear SVM"),
            "version": model.get("version", "3.2.0"),
        },
        "comparison": [
            {"name": m.get("name"), "precision": m.get("precision"), "recall": m.get("recall"), "prAuc": m.get("prAuc")}
            for m in model.get("models", [])
        ],
        "evaluation": model.get("evaluation", {}),
        "identity": {
            "contacts": {"emails": re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", text), "emailDomains": [], "domains": []},
            "domainChecks": [],
            "registry": {"status": "local", "detail": "Live registry lookup requires SERPAPI_KEY in .env.", "results": []},
            "careers": {"status": "local", "detail": "Live careers lookup requires SERPAPI_KEY in .env.", "results": []},
            "flags": [],
            "searchConfigured": False,
        },
    }


class JobShieldHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/auth-config":
            pub = os.environ.get("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY") or os.environ.get("CLERK_PUBLISHABLE_KEY")
            sec = os.environ.get("CLERK_SECRET_KEY")
            if pub and sec:
                return self.send_json(200, {"configured": True, "publishableKey": pub, "localDemo": False})
            return self.send_json(200, {"configured": False, "localDemo": True})

        if parsed.path == "/api/analyze":
            return self.send_json(200, get_model_info())

        if parsed.path == "/api/threat-intel":
            return self.send_json(200, {
                "configured": False,
                "stats": {"approved180d": 0, "approved30d": 0, "pending": 0},
                "trends": [],
                "results": [],
                "message": "Local mode: community threat database requires Upstash Redis keys.",
            })

        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        body = self.read_json_body()

        if parsed.path == "/api/analyze":
            text = str(body.get("text") or "").strip()
            if len(text) < 20:
                return self.send_json(400, {"error": "Paste at least 20 characters of the job listing to analyze."})
            deep_scan = body.get("deepScan") in (True, "true", None)
            return self.send_json(200, analyze_listing_local(text, deep_scan=deep_scan))

        if parsed.path == "/api/extract":
            return self.send_json(400, {"error": "URL auto-import is disabled in offline local mode. Paste the job text directly."})

        if parsed.path == "/api/threat-intel":
            return self.send_json(503, {"error": "Community threat submissions require Upstash Redis configuration."})

        return self.send_json(404, {"error": "Unknown API endpoint."})


def main():
    port = int(os.environ.get("PORT", "3000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), JobShieldHandler)
    print(f"JobShield local server running at http://127.0.0.1:{port}/")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
        sys.exit(0)


if __name__ == "__main__":
    main()
