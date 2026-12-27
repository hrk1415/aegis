import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Landmark,
  Lock,
  RefreshCw,
  ShieldCheck,
  WalletCards,
} from "lucide-react";

type TabId = "credit" | "solvency" | "escrow";
type InspectorTab = "payload" | "calldata";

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

const CREDIT_OPTIONS = [
  { id: "weth", symbol: "WETH", name: "Wrapped Ether", source: "DeFiLlama" },
  { id: "wbtc", symbol: "WBTC", name: "Wrapped Bitcoin", source: "DeFiLlama" },
  { id: "usdc", symbol: "USDC", name: "USD Coin", source: "DeFiLlama" },
  { id: "link", symbol: "LINK", name: "Chainlink", source: "DeFiLlama" },
] as const;

const SOLVENCY_OPTIONS = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin Treasury", source: "Kraken" },
  { id: "ethereum", symbol: "ETH", name: "Ethereum Treasury", source: "Kraken" },
  { id: "solana", symbol: "SOL", name: "Solana Treasury", source: "Kraken" },
] as const;

const FX_OPTIONS = [
  { id: "EUR", symbol: "EUR", name: "Eurozone Settlement", source: "ECB" },
  { id: "GBP", symbol: "GBP", name: "British Pound", source: "ECB" },
  { id: "JPY", symbol: "JPY", name: "Japanese Yen", source: "ECB" },
  { id: "CHF", symbol: "CHF", name: "Swiss Franc", source: "ECB" },
  { id: "CAD", symbol: "CAD", name: "Canadian Dollar", source: "ECB" },
] as const;

function shortHex(v: string): string {
  if (v.length <= 16) return v;
  return `${v.slice(0, 8)}...${v.slice(-6)}`;
}

function formatUsd(n: number, decimals = 0): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function AegisLogo() {
  return (
    <svg width="32" height="32" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#131110" />
      <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="9.25" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
      <path
        d="M20 6.5L31 11.2V19.6C31 26.4 26.3 31.8 20 34C13.7 31.8 9 26.4 9 19.6V11.2L20 6.5Z"
        stroke="#FD4C00"
        strokeWidth="1.9"
        strokeLinejoin="round"
        fill="rgba(253, 76, 0, 0.14)"
      />
      <path
        d="M20 12L25.5 23.5H14.5L20 12Z"
        stroke="#EFE4D2"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <circle cx="20" cy="20.5" r="2.1" fill="#FD4C00" />
    </svg>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabId>("credit");
  const [token, setToken] = useState("weth");
  const [asset, setAsset] = useState("bitcoin");
  const [currency, setCurrency] = useState("EUR");
  const [collateralUsdInput, setCollateralUsdInput] = useState("1000000");
  const [notionalInput, setNotionalInput] = useState("100000");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("payload");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCalldata, setCopiedCalldata] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const [creditData, setCreditData] = useState<CreditResponse | null>(null);
  const [solvencyData, setSolvencyData] = useState<SolvencyResponse | null>(null);
  const [escrowData, setEscrowData] = useState<EscrowResponse | null>(null);

  async function runQuery(activeTab: TabId, overrideVal?: string) {
    setLoading(true);
    setError(null);
    setCopiedCalldata(false);
    setCopiedJson(false);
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
      let json: unknown;
      try {
        json = JSON.parse(rawText);
      } catch {
        throw new Error(`HTTP ${res.status}: ${rawText.slice(0, 140)}`);
      }
      if (!res.ok) {
        const errBody = json as { error?: { message?: string } };
        throw new Error(errBody?.error?.message ?? `HTTP ${res.status}`);
      }
      if (activeTab === "credit") setCreditData(json as CreditResponse);
      else if (activeTab === "solvency") setSolvencyData(json as SolvencyResponse);
      else setEscrowData(json as EscrowResponse);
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

  const isLiveNetwork = activeProof?.mode === "primus-network";

  async function copyText(value: string, target: "calldata" | "json") {
    await navigator.clipboard.writeText(value);
    if (target === "calldata") {
      setCopiedCalldata(true);
      setTimeout(() => setCopiedCalldata(false), 1800);
    } else {
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    }
  }

  const parsedCollateralUsd = Math.max(0, Number(collateralUsdInput) || 0);
  const parsedNotionalUsd = Math.max(0, Number(notionalInput) || 0);

  const formattedPayload = activeProof
    ? JSON.stringify(JSON.parse(activeProof.attestation.data), null, 2)
    : "";

  const activeSourceLabel =
    tab === "credit" ? "coins.llama.fi" : tab === "solvency" ? "api.kraken.com" : "api.frankfurter.dev";

  const activeContractFn =
    tab === "credit"
      ? "verifyCreditTier"
      : tab === "solvency"
        ? "logSolvencyProof"
        : "releaseMilestoneEscrow";

  return (
    <div className="app-shell">
      <header className="header">
        <div className="header-inner">
          <div className="brand">
            <AegisLogo />
            <span className="brand-word">Aegis</span>
            <span className="brand-badge">Institutional</span>
          </div>

          <nav className="nav-segment" aria-label="Aegis Modules">
            <button
              type="button"
              className={`nav-btn ${tab === "credit" ? "is-active" : ""}`}
              onClick={() => setTab("credit")}
            >
              <WalletCards size={14} />
              zkCredit
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "solvency" ? "is-active" : ""}`}
              onClick={() => setTab("solvency")}
            >
              <Landmark size={14} />
              Solvency
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "escrow" ? "is-active" : ""}`}
              onClick={() => setTab("escrow")}
            >
              <ArrowLeftRight size={14} />
              FX Escrow
            </button>
          </nav>

          <div className="status-pill" title={activeProof?.fallbackReason ?? activeProof?.modeLabel}>
            <span className={`status-dot ${isLiveNetwork ? "is-live" : ""}`} aria-hidden="true" />
            {isLiveNetwork ? "Primus Network" : "Local Demo"}
          </div>
        </div>
      </header>

      <main className="container">
        <section className="exec-bar">
          <div>
            <div className="exec-kicker">
              <Lock size={12} />
              Primus zkTLS Verification Terminal
            </div>
            <h1 className="exec-title">Institutional finance, verified onchain.</h1>
            <p className="exec-sub">
              Attest live collateral confidence, exchange reserve solvency, and central bank FX
              settlement rates with EVM calldata ready for IPrimusZKTLS.
            </p>
          </div>

          <div className="exec-stats">
            <div className="exec-stat">
              <div className="exec-stat-label">Protocol</div>
              <div className="exec-stat-value">MPC TLS</div>
            </div>
            <div className="exec-stat">
              <div className="exec-stat-label">Verifier</div>
              <div className="exec-stat-value">AegisVerifier.sol</div>
            </div>
            <div className="exec-stat">
              <div className="exec-stat-label">Active Feed</div>
              <div className="exec-stat-value">{activeSourceLabel}</div>
            </div>
          </div>
        </section>

        <div className="workspace">
          {/* Left Rail */}
          <aside className="panel">
            <div className="panel-head">
              <h2 className="panel-title">
                {tab === "credit"
                  ? "Select Collateral"
                  : tab === "solvency"
                    ? "Select Reserve Asset"
                    : "Select FX Pair"}
              </h2>
            </div>

            <div className="panel-body">
              <div className="asset-list">
                {tab === "credit" &&
                  CREDIT_OPTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`asset-row ${token === item.id ? "is-active" : ""}`}
                      disabled={loading}
                      onClick={() => {
                        setToken(item.id);
                        void runQuery("credit", item.id);
                      }}
                    >
                      <span className="asset-row-left">
                        <span className="asset-avatar">{item.symbol.slice(0, 4)}</span>
                        <span>
                          <span className="asset-symbol">{item.symbol}</span>
                          <br />
                          <span className="asset-name">{item.name}</span>
                        </span>
                      </span>
                      <span className="asset-meta">{item.source}</span>
                    </button>
                  ))}

                {tab === "solvency" &&
                  SOLVENCY_OPTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`asset-row ${asset === item.id ? "is-active" : ""}`}
                      disabled={loading}
                      onClick={() => {
                        setAsset(item.id);
                        void runQuery("solvency", item.id);
                      }}
                    >
                      <span className="asset-row-left">
                        <span className="asset-avatar">{item.symbol}</span>
                        <span>
                          <span className="asset-symbol">{item.symbol}</span>
                          <br />
                          <span className="asset-name">{item.name}</span>
                        </span>
                      </span>
                      <span className="asset-meta">{item.source}</span>
                    </button>
                  ))}

                {tab === "escrow" &&
                  FX_OPTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`asset-row ${currency === item.id ? "is-active" : ""}`}
                      disabled={loading}
                      onClick={() => {
                        setCurrency(item.id);
                        void runQuery("escrow", item.id);
                      }}
                    >
                      <span className="asset-row-left">
                        <span className="asset-avatar">{item.symbol}</span>
                        <span>
                          <span className="asset-symbol">USD/{item.symbol}</span>
                          <br />
                          <span className="asset-name">{item.name}</span>
                        </span>
                      </span>
                      <span className="asset-meta">{item.source}</span>
                    </button>
                  ))}
              </div>

              {tab === "credit" && (
                <div className="field">
                  <label className="field-label" htmlFor="collateral-input">
                    Simulated Collateral Deposit (USD)
                  </label>
                  <div className="input-wrap">
                    <span className="input-prefix">$</span>
                    <input
                      id="collateral-input"
                      type="number"
                      min="0"
                      step="10000"
                      className="input"
                      value={collateralUsdInput}
                      onChange={(e) => setCollateralUsdInput(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {tab === "escrow" && (
                <div className="field">
                  <label className="field-label" htmlFor="notional-input">
                    Settlement Notional (USD)
                  </label>
                  <div className="input-wrap">
                    <span className="input-prefix">$</span>
                    <input
                      id="notional-input"
                      type="number"
                      min="0"
                      step="5000"
                      className="input"
                      value={notionalInput}
                      onChange={(e) => setNotionalInput(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                className="btn-primary"
                disabled={loading}
                onClick={() => void runQuery(tab)}
              >
                <RefreshCw size={14} className={loading ? "spin" : ""} />
                {loading ? "Attesting..." : "Attest & Refresh Proof"}
              </button>

              <div className="rail-meta">
                <div className="rail-meta-row">
                  <span className="rail-meta-key">Source API</span>
                  <span className="rail-meta-val">{activeSourceLabel}</span>
                </div>
                <div className="rail-meta-row">
                  <span className="rail-meta-key">Contract Method</span>
                  <span className="rail-meta-val">{activeContractFn}()</span>
                </div>
                <div className="rail-meta-row">
                  <span className="rail-meta-key">Attestation Mode</span>
                  <span className="rail-meta-val">mpctls</span>
                </div>
              </div>
            </div>
          </aside>

          {/* Right Main Desk */}
          <div className="desk-stack">
            {error && (
              <div className="error-box" role="alert">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <AlertCircle size={16} />
                  {error}
                </span>
                <button type="button" className="btn-secondary" onClick={() => void runQuery(tab)}>
                  Retry
                </button>
              </div>
            )}

            {loading && !activeProof && (
              <div className="panel loading-state">
                <RefreshCw size={22} className="spin" color="#fd4c00" />
                <span>Generating Primus zkTLS attestation...</span>
              </div>
            )}

            {/* Module 1: zkCredit */}
            {tab === "credit" && creditData && (
              <>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Underwriting Tier</span>
                      <span className="kpi-tag">{creditData.credit.tier}</span>
                    </div>
                    <div className="kpi-value">{formatUsd(creditData.collateral.priceUsd, 2)}</div>
                    <div className="kpi-sub">
                      {creditData.collateral.symbol} spot price · Conf{" "}
                      {(creditData.collateral.confidence * 100).toFixed(0)}%
                    </div>
                  </div>

                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Max Credit Line</span>
                      <span className="kpi-tag is-orange">
                        {creditData.credit.collateralRatioPct}% Ratio
                      </span>
                    </div>
                    <div className="kpi-value">
                      {formatUsd(
                        Math.min(
                          creditData.credit.creditLimitUsd,
                          Math.round(parsedCollateralUsd / (creditData.credit.collateralRatioPct / 100)),
                        ),
                      )}
                    </div>
                    <div className="kpi-sub">
                      Cap {formatUsd(creditData.credit.creditLimitUsd)} institutional limit
                    </div>
                  </div>

                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Blinded Commitment</span>
                      <span className="kpi-tag">SHA256</span>
                    </div>
                    <div className="kpi-value is-sm">{shortHex(creditData.credit.commitment)}</div>
                    <div className="kpi-sub">Zero raw account exposure</div>
                  </div>
                </div>

                <div className="gauge-panel">
                  <div className="gauge-head">
                    <h3 className="gauge-title">DeFiLlama Oracle Confidence Score</h3>
                    <span className="gauge-readout">
                      {(creditData.collateral.confidence * 100).toFixed(1)}% / 100%
                    </span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${Math.min(100, creditData.collateral.confidence * 100)}%` }}
                    />
                  </div>
                  <div className="bar-legend">
                    <span>Tier C (&lt;90%)</span>
                    <span>Tier B (90%+)</span>
                    <span>Tier A Prime (98%+)</span>
                  </div>
                </div>
              </>
            )}

            {/* Module 2: Solvency */}
            {tab === "solvency" && solvencyData && (
              <>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Audit Status</span>
                      <span className="kpi-tag">{solvencyData.solvency.status}</span>
                    </div>
                    <div className="kpi-value">{solvencyData.solvency.backingRatioPct}%</div>
                    <div className="kpi-sub">Reserve backing ratio</div>
                  </div>

                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Verified Reserves</span>
                      <span className="kpi-tag is-orange">{solvencyData.solvency.asset}</span>
                    </div>
                    <div className="kpi-value">{formatUsd(solvencyData.solvency.reserveUsd)}</div>
                    <div className="kpi-sub">
                      {solvencyData.solvency.reservesUnits.toLocaleString()} {solvencyData.solvency.asset} held
                    </div>
                  </div>

                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Total Liabilities</span>
                    </div>
                    <div className="kpi-value">{formatUsd(solvencyData.solvency.liabilityUsd)}</div>
                    <div className="kpi-sub">
                      Excess buffer:{" "}
                      {formatUsd(solvencyData.solvency.reserveUsd - solvencyData.solvency.liabilityUsd)}
                    </div>
                  </div>
                </div>

                <div className="gauge-panel">
                  <div className="gauge-head">
                    <h3 className="gauge-title">Reserves vs. Liabilities Coverage (Kraken Spot)</h3>
                    <span className="gauge-readout">
                      {formatUsd(solvencyData.solvency.usdPrice, 2)} / {solvencyData.solvency.asset}
                    </span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill is-green"
                      style={{ width: `${Math.min(100, solvencyData.solvency.backingRatioPct / 1.3)}%` }}
                    />
                  </div>
                  <div className="bar-legend">
                    <span>0%</span>
                    <span>100% Full Backing Threshold</span>
                    <span>{solvencyData.solvency.backingRatioPct}% Verified</span>
                  </div>
                </div>
              </>
            )}

            {/* Module 3: FX Escrow */}
            {tab === "escrow" && escrowData && (
              <>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">ECB Spot Rate</span>
                      <span className="kpi-tag">{escrowData.settlement.pair}</span>
                    </div>
                    <div className="kpi-value">{escrowData.settlement.rate}</div>
                    <div className="kpi-sub">Value date {escrowData.settlement.ecbDate}</div>
                  </div>

                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Estimated Payout</span>
                      <span className="kpi-tag is-orange">{currency}</span>
                    </div>
                    <div className="kpi-value">
                      {(Math.round(parsedNotionalUsd * escrowData.settlement.rate * 100) / 100).toLocaleString(
                        "en-US",
                      )}
                    </div>
                    <div className="kpi-sub">From {formatUsd(parsedNotionalUsd)} notional</div>
                  </div>

                  <div className="kpi-card">
                    <div className="kpi-top">
                      <span className="kpi-label">Escrow State</span>
                    </div>
                    <div className="kpi-value is-sm">
                      {escrowData.settlement.eligibleForRelease ? "READY TO SETTLE" : "PENDING"}
                    </div>
                    <div className="kpi-sub">Release via IPrimusZKTLS</div>
                  </div>
                </div>

                <div className="gauge-panel">
                  <div className="gauge-head">
                    <h3 className="gauge-title">Settlement Ledger Summary</h3>
                    <span className="gauge-readout">European Central Bank Reference</span>
                  </div>
                  <div className="ledger-rows">
                    <div className="ledger-row">
                      <span className="ledger-key">Deposit Notional (USD)</span>
                      <span className="ledger-val">{formatUsd(parsedNotionalUsd, 2)}</span>
                    </div>
                    <div className="ledger-row">
                      <span className="ledger-key">Attested FX Rate ({escrowData.settlement.pair})</span>
                      <span className="ledger-val">{escrowData.settlement.rate}</span>
                    </div>
                    <div className="ledger-row">
                      <span className="ledger-key">Onchain Release Amount ({currency})</span>
                      <span className="ledger-val">
                        {(Math.round(parsedNotionalUsd * escrowData.settlement.rate * 100) / 100).toLocaleString(
                          "en-US",
                        )}{" "}
                        {currency}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Cryptographic Proof Vault */}
            {activeProof && (
              <section className="panel">
                <div className="panel-head">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <CheckCircle2 size={16} color={activeProof.verification.valid ? "#22c55e" : "#fd4c00"} />
                    <strong style={{ fontSize: "0.86rem" }}>
                      {activeProof.verification.valid ? "Cryptographic Proof Verified" : "Verification Failed"}
                    </strong>
                  </span>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void copyText(formattedPayload, "json")}
                    >
                      {copiedJson ? <Check size={13} /> : <Copy size={13} />}
                      {copiedJson ? "Copied JSON" : "Copy JSON"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void copyText(activeProof.onchain.calldata, "calldata")}
                    >
                      {copiedCalldata ? <Check size={13} /> : <FileCode2 size={13} />}
                      {copiedCalldata ? "Copied Calldata" : "Copy EVM Calldata"}
                    </button>
                  </div>
                </div>

                <div className="panel-body">
                  {activeProof.fallbackReason && (
                    <div className="notice-bar">
                      <ShieldCheck size={15} />
                      <span>
                        Running local Primus format fallback: {activeProof.fallbackReason}
                      </span>
                    </div>
                  )}

                  <div className="proof-meta-grid">
                    <div className="proof-cell">
                      <div className="proof-cell-label">Attestor</div>
                      <div className="proof-cell-val" title={activeProof.attestorAddress}>
                        {shortHex(activeProof.attestorAddress)}
                      </div>
                    </div>
                    <div className="proof-cell">
                      <div className="proof-cell-label">Contract Call</div>
                      <div className="proof-cell-val">{activeProof.onchain.functionName}()</div>
                    </div>
                    <div className="proof-cell">
                      <div className="proof-cell-label">Signer Mode</div>
                      <div className="proof-cell-val">
                        {isLiveNetwork ? "Primus Network" : "Local Demo"}
                      </div>
                    </div>
                    <div className="proof-cell">
                      <div className="proof-cell-label">Attested At</div>
                      <div className="proof-cell-val">{formatTime(activeProof.attestedAt)}</div>
                    </div>
                  </div>

                  <div className="inspector-tabs">
                    <button
                      type="button"
                      className={`inspector-tab ${inspectorTab === "payload" ? "is-active" : ""}`}
                      onClick={() => setInspectorTab("payload")}
                    >
                      Attested Payload (JSON)
                    </button>
                    <button
                      type="button"
                      className={`inspector-tab ${inspectorTab === "calldata" ? "is-active" : ""}`}
                      onClick={() => setInspectorTab("calldata")}
                    >
                      Solidity Calldata (Hex)
                    </button>
                  </div>

                  <pre className="code-block">
                    {inspectorTab === "payload" ? formattedPayload : activeProof.onchain.calldata}
                  </pre>
                </div>
              </section>
            )}
          </div>
        </div>

        <section className="pipeline" aria-label="Verification Architecture">
          <div className="pipe-step">
            <span className="pipe-num">01</span>
            <div>
              <h3 className="pipe-title">Live Institutional Source</h3>
              <p className="pipe-desc">Fetches real data from DeFiLlama, Kraken, and European Central Bank APIs.</p>
            </div>
          </div>
          <div className="pipe-step">
            <span className="pipe-num">02</span>
            <div>
              <h3 className="pipe-title">Primus MPC TLS Attestation</h3>
              <p className="pipe-desc">Extracts JSONPath fields and signs the exact Primus EVM attestation digest.</p>
            </div>
          </div>
          <div className="pipe-step">
            <span className="pipe-num">03</span>
            <div>
              <h3 className="pipe-title">Onchain Solidity Settlement</h3>
              <p className="pipe-desc">Encodes calldata ready for AegisVerifier.sol via IPrimusZKTLS.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span>Aegis · Institutional Onchain Finance powered by Primus zkTLS</span>
          <span>
            X:{" "}
            <a href="https://x.com/hasinur1995" target="_blank" rel="noreferrer noopener">
              @hasinur1995
            </a>{" "}
            · GitHub:{" "}
            <a href="https://github.com/hrk1415/aegis" target="_blank" rel="noreferrer noopener">
              github.com/hrk1415/aegis
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
