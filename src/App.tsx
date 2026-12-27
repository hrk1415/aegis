import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  FileCode2,
  Landmark,
  RefreshCw,
  WalletCards,
} from "lucide-react";

type TabId = "credit" | "solvency" | "escrow";

interface CommonProof {
  mode: "primus-network" | "local";
  modeLabel: string;
  fallbackReason?: string | null;
  attestorAddress: string;
  attestedAt: string;
  verification: { valid: boolean; signer: string | null };
  attestation: { data: string; timestamp: number; request: { url: string } };
  onchain: {
    contractName: string;
    contractSource: string;
    functionName: string;
    calldata: string;
  };
}

interface CreditResponse extends CommonProof {
  collateral: { symbol: string; name: string; priceUsd: number; confidence: number };
  credit: {
    tier: string;
    creditLimitUsd: number;
    collateralRatioPct: number;
    commitment: string;
  };
}

interface SolvencyResponse extends CommonProof {
  solvency: {
    asset: string;
    exchange: string;
    usdPrice: number;
    volume24h: number;
    reservesUnits: number;
    liabilitiesUnits: number;
    reserveUsd: number;
    liabilityUsd: number;
    backingRatioPct: number;
    status: string;
  };
}

interface EscrowResponse extends CommonProof {
  settlement: {
    pair: string;
    rate: number;
    ecbDate: string;
    notionalUsd: number;
    settledAmount: number;
    eligibleForRelease: boolean;
  };
}

function shortHex(v: string): string {
  if (v.length <= 16) return v;
  return `${v.slice(0, 8)}...${v.slice(-6)}`;
}

function formatUsd(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function AegisLogo() {
  return (
    <svg width="38" height="38" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#190800" />
      <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="9.25" stroke="#341609" strokeWidth="1.5" />
      <path
        d="M20 6.5L31 11.2V19.6C31 26.4 26.3 31.8 20 34C13.7 31.8 9 26.4 9 19.6V11.2L20 6.5Z"
        stroke="#FD4C00"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="rgba(253, 76, 0, 0.14)"
      />
      <path
        d="M20 12L25.5 23.5H14.5L20 12Z"
        stroke="#EFE4D2"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="20" cy="20.5" r="2" fill="#FD4C00" />
    </svg>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabId>("credit");
  const [token, setToken] = useState("weth");
  const [asset, setAsset] = useState("bitcoin");
  const [currency, setCurrency] = useState("EUR");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [creditData, setCreditData] = useState<CreditResponse | null>(null);
  const [solvencyData, setSolvencyData] = useState<SolvencyResponse | null>(null);
  const [escrowData, setEscrowData] = useState<EscrowResponse | null>(null);

  async function runQuery(activeTab: TabId, overrideVal?: string) {
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const t = activeTab === "credit" ? (overrideVal ?? token) : token;
      const a = activeTab === "solvency" ? (overrideVal ?? asset) : asset;
      const c = activeTab === "escrow" ? (overrideVal ?? currency) : currency;
      const endpoint =
        activeTab === "credit"
          ? `/api/primus/credit?token=${encodeURIComponent(t)}`
          : activeTab === "solvency"
            ? `/api/primus/solvency?asset=${encodeURIComponent(a)}`
            : `/api/primus/escrow?currency=${encodeURIComponent(c)}`;
      const res = await fetch(endpoint);
      const rawText = await res.text();
      let json: any;
      try {
        json = JSON.parse(rawText);
      } catch {
        throw new Error(`HTTP ${res.status}: ${rawText.slice(0, 140)}`);
      }
      if (!res.ok) {
        throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
      }
      if (activeTab === "credit") setCreditData(json);
      else if (activeTab === "solvency") setSolvencyData(json);
      else setEscrowData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Attestation failed.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (tab === "credit" && !creditData) void runQuery("credit");
    if (tab === "solvency" && !solvencyData) void runQuery("solvency");
    if (tab === "escrow" && !escrowData) void runQuery("escrow");
  }, [tab]);

  const activeProof: CommonProof | null =
    tab === "credit" ? creditData : tab === "solvency" ? solvencyData : escrowData;

  async function copyCalldata() {
    if (!activeProof) return;
    await navigator.clipboard.writeText(activeProof.onchain.calldata);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <AegisLogo />
          </div>
          <div>
            <div className="brand-name">Aegis</div>
            <div className="brand-sub">Zero Knowledge Solvency &amp; Credit Shield</div>
          </div>
        </div>
        <span className="pill">
          <span className="pill-dot" aria-hidden="true" />
          {activeProof?.mode === "primus-network" ? "Primus Network (MPC TLS)" : "MPC TLS · Local Demo Attestor"}
        </span>
      </header>

      <section className="hero">
        <div className="eyebrow">DeFiLlama Underwriting · Kraken Solvency · ECB FX Settlement</div>
        <h1>
          Confidential finance, <em>verified onchain.</em>
        </h1>
        <p>
          Aegis pairs Primus MPC TLS, browser zkTLS helpers, and Solidity onchain verifiers
          (IPrimusZKTLS) into one quiet institutional desk.
        </p>
      </section>

      <nav className="tabs" aria-label="Aegis Modules">
        <button
          type="button"
          className={`tab ${tab === "credit" ? "is-active" : ""}`}
          onClick={() => setTab("credit")}
        >
          <WalletCards size={15} />
          1. zkCredit Underwriting
        </button>
        <button
          type="button"
          className={`tab ${tab === "solvency" ? "is-active" : ""}`}
          onClick={() => setTab("solvency")}
        >
          <Landmark size={15} />
          2. Kraken Solvency
        </button>
        <button
          type="button"
          className={`tab ${tab === "escrow" ? "is-active" : ""}`}
          onClick={() => setTab("escrow")}
        >
          <ArrowLeftRight size={15} />
          3. ECB FX Settlement
        </button>
      </nav>

      <main className="card">
        {tab === "credit" && (
          <div className="form-row">
            <div className="chip-group">
              {(["weth", "wbtc", "usdc", "link"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`btn ${token === t ? "" : "btn-ghost"}`}
                  onClick={() => {
                    setToken(t);
                    void runQuery("credit", t);
                  }}
                  disabled={loading}
                >
                  {t.toUpperCase()}
                </button>
              ))}
            </div>
            <button className="btn btn-ghost" type="button" onClick={() => void runQuery("credit")} disabled={loading}>
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              Refresh Collateral
            </button>
          </div>
        )}

        {tab === "solvency" && (
          <div className="form-row">
            <div className="chip-group">
              {(["bitcoin", "ethereum", "solana"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  className={`btn ${asset === a ? "" : "btn-ghost"}`}
                  onClick={() => {
                    setAsset(a);
                    void runQuery("solvency", a);
                  }}
                  disabled={loading}
                >
                  {a.toUpperCase()} Reserve
                </button>
              ))}
            </div>
            <button className="btn btn-ghost" type="button" onClick={() => void runQuery("solvency")} disabled={loading}>
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              Refresh Solvency
            </button>
          </div>
        )}

        {tab === "escrow" && (
          <div className="form-row">
            <div className="chip-group">
              {(["EUR", "GBP", "JPY", "CHF", "CAD"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn ${currency === c ? "" : "btn-ghost"}`}
                  onClick={() => {
                    setCurrency(c);
                    void runQuery("escrow", c);
                  }}
                  disabled={loading}
                >
                  USD/{c}
                </button>
              ))}
            </div>
            <button className="btn btn-ghost" type="button" onClick={() => void runQuery("escrow")} disabled={loading}>
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              Attest FX Settlement
            </button>
          </div>
        )}

        {error && <div className="error-box">{error}</div>}

        {tab === "credit" && creditData && (
          <div className="metrics">
            <div className="metric">
              <div className="metric-label">Underwriting Tier</div>
              <div className="metric-value">{creditData.credit.tier}</div>
              <div className="metric-sub">
                {creditData.collateral.symbol} · Conf {(creditData.collateral.confidence * 100).toFixed(0)}%
              </div>
            </div>
            <div className="metric">
              <div className="metric-label">Credit Line</div>
              <div className="metric-value">{formatUsd(creditData.credit.creditLimitUsd)}</div>
              <div className="metric-sub">{creditData.credit.collateralRatioPct}% collateral ratio</div>
            </div>
            <div className="metric">
              <div className="metric-label">Blinded Commitment</div>
              <div className="metric-value metric-value-compact">{shortHex(creditData.credit.commitment)}</div>
              <div className="metric-sub">DeFiLlama Confidence Proof</div>
            </div>
          </div>
        )}

        {tab === "solvency" && solvencyData && (
          <div className="metrics">
            <div className="metric">
              <div className="metric-label">Solvency Status</div>
              <div className="metric-value">{solvencyData.solvency.status}</div>
              <div className="metric-sub">{solvencyData.solvency.backingRatioPct}% backed · Kraken</div>
            </div>
            <div className="metric">
              <div className="metric-label">Verified Reserves</div>
              <div className="metric-value">{formatUsd(solvencyData.solvency.reserveUsd)}</div>
              <div className="metric-sub">
                {solvencyData.solvency.reservesUnits} {solvencyData.solvency.asset}
              </div>
            </div>
            <div className="metric">
              <div className="metric-label">Liabilities</div>
              <div className="metric-value">{formatUsd(solvencyData.solvency.liabilityUsd)}</div>
              <div className="metric-sub">
                {solvencyData.solvency.liabilitiesUnits} {solvencyData.solvency.asset}
              </div>
            </div>
          </div>
        )}

        {tab === "escrow" && escrowData && (
          <div className="metrics">
            <div className="metric">
              <div className="metric-label">ECB FX Rate</div>
              <div className="metric-value">{escrowData.settlement.rate}</div>
              <div className="metric-sub">{escrowData.settlement.pair} · {escrowData.settlement.ecbDate}</div>
            </div>
            <div className="metric">
              <div className="metric-label">Settled Payout</div>
              <div className="metric-value">
                {escrowData.settlement.settledAmount.toLocaleString("en-US")} {currency}
              </div>
              <div className="metric-sub">From {formatUsd(escrowData.settlement.notionalUsd)}</div>
            </div>
            <div className="metric">
              <div className="metric-label">Escrow Status</div>
              <div className="metric-value">
                {escrowData.settlement.eligibleForRelease ? "READY TO SETTLE" : "PENDING"}
              </div>
              <div className="metric-sub">Sealed by Primus zkTLS</div>
            </div>
          </div>
        )}

        {activeProof && (
          <section className="proof-box">
            <div className="proof-head">
              <span className="verified-tag">
                <CheckCircle2 size={15} />
                {activeProof.verification.valid ? "Verified by Primus zkTLS" : "Verification failed"}
              </span>
              <button type="button" className="btn btn-ghost" onClick={() => void copyCalldata()}>
                <Copy size={14} />
                {copied ? "Copied Calldata!" : "Copy EVM Calldata"}
              </button>
            </div>

            <dl className="proof-grid">
              <div>
                <dt>Attestor</dt>
                <dd>{shortHex(activeProof.attestorAddress)}</dd>
              </div>
              <div>
                <dt>Contract Call</dt>
                <dd>
                  <FileCode2 size={12} style={{ display: "inline", marginRight: 4 }} />
                  {activeProof.onchain.functionName}()
                </dd>
              </div>
              <div>
                <dt>Mode</dt>
                <dd title={activeProof.fallbackReason ?? activeProof.modeLabel}>
                  {activeProof.mode === "primus-network" ? "Primus Network" : "Local Demo"}
                </dd>
              </div>
            </dl>

            <details>
              <summary>Inspect Attested JSON &amp; Solidity Calldata</summary>
              <pre>{JSON.stringify(JSON.parse(activeProof.attestation.data), null, 2)}</pre>
              <pre>{activeProof.onchain.calldata}</pre>
            </details>
          </section>
        )}
      </main>

      <footer className="footnote">
        <span>Aegis · Built on Primus zkTLS (MPC TLS + zkTLS JS SDK + zkTLS Contracts).</span>
        <span>
          X: <a href="https://x.com/hasinur1995" target="_blank" rel="noreferrer noopener">@hasinur1995</a> ·
          GitHub: <a href="https://github.com/hrk1415" target="_blank" rel="noreferrer noopener">github.com/hrk1415</a>
        </span>
      </footer>
    </div>
  );
}
