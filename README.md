# Aegis

**Zero Knowledge Solvency & Credit Shield powered by Primus zkTLS.**

Aegis brings verifiable offchain institutional finance onto EVM smart contracts by combining **Primus MPC TLS (`@primuslabs/zktls-core-sdk`)**, **browser zkTLS (`@primuslabs/zktls-js-sdk`)**, and **onchain Solidity verification (`@primuslabs/zktls-contracts`)**.

---

## Core Modules

1. **zkCredit Underwriting (`GET /api/primus/credit?token=weth`)**
   - Attests live collateral prices and bid/ask liquidity confidence (`WETH`, `WBTC`, `USDC`, `LINK`) from **Bitstamp Institutional Spot API** (`www.bitstamp.net`).
   - Computes deterministic institutional underwriting tiers (`Tier A` / `Tier B` / `Tier C`), collateral ratios, and a privacy-preserving SHA-256 blinded commitment.
   - Encodes EVM calldata for `AegisVerifier.verifyCreditTier(Attestation)`.

2. **ReserveGuard — Kraken Proof of Solvency (`GET /api/primus/solvency?asset=bitcoin`)**
   - Attests live `BTC`, `ETH`, and `SOL` spot prices and 24h volume from **Kraken Institutional Public API** (`api.kraken.com`).
   - Verifies treasury reserve-to-liability backing ratios (`SOLVENT` / `UNDERCOLLATERALIZED`).
   - Encodes EVM calldata for `AegisVerifier.logSolvencyProof(Attestation)`.

3. **ProofEscrow — ECB FX Settlement (`GET /api/primus/escrow?currency=EUR`)**
   - Attests official **European Central Bank (ECB)** FX rates (`USD/EUR`, `GBP`, `JPY`, `CHF`, `CAD`) via `api.frankfurter.dev`.
   - Computes settled cross-border notional payouts and encodes EVM calldata for `AegisVerifier.releaseMilestoneEscrow(Attestation)`.

---

## Primus Labs Tech Stack

- **`@primuslabs/zktls-core-sdk`**: Server-side `PrimusCoreTLS` configured in high-security `mpctls` mode (`server/primus.ts`), with automatic local Primus-format demo fallback when credentials are omitted.
- **`@primuslabs/zktls-js-sdk`**: Browser extension `PrimusZKTLS` helper (`src/lib/clientZktls.ts`) for client-initiated private attestations.
- **`@primuslabs/zktls-contracts`**: `contracts/AegisVerifier.sol` importing `IPrimusZKTLS` and verifying attestations onchain before emitting `CreditTierVerified`, `SolvencyLogged`, and `MilestoneReleased`.

---

## API Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/primus/status` | Attestor configuration, `attMode` (`mpctls`), `algoMode`, and PADO addresses |
| `GET /api/primus/credit?token=weth` | Attested Bitstamp collateral tier, commitment, and `verifyCreditTier` calldata |
| `GET /api/primus/solvency?asset=bitcoin` | Attested Kraken spot reserve valuation and `logSolvencyProof` calldata |
| `GET /api/primus/escrow?currency=EUR` | Attested ECB FX settlement rate and `releaseMilestoneEscrow` calldata |

---

## Run Locally

```bash
npm install
npm run dev       # Starts Vite + API on http://localhost:5191
npm test          # Runs Vitest suite
npm run build     # Type-checks and builds production bundle
npm start         # Serves dist/ + /api on 0.0.0.0 (PORT env or 5191)
```

### Environment Variables (Optional)

| Variable | Description |
| --- | --- |
| `PRIMUS_APP_ID` | Primus Backend Application ID (`For Backend`) |
| `PRIMUS_APP_SECRET` | Primus Backend Secret Key (never commit to Git) |
| `PRIMUS_STRICT` | Set `1` to disable local demo fallback |
| `PRIMUS_ATT_MODE` | `mpctls` (default) or `proxytls` |
| `PRIMUS_ALGO_MODE` | `wasm` (default), `native`, or `auto` |
| `PORT` | HTTP server port (default `5191`) |

---

## Links

- **X:** [@hasinur1995](https://x.com/hasinur1995)
- **GitHub:** [https://github.com/hrk1415/aegis](https://github.com/hrk1415/aegis)
