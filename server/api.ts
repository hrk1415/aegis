import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { utils } from "ethers";
import { encodeVaultCalldata, type VaultCalldataPayload } from "./onchain";
import {
  AttestorError,
  createPrimusServiceFromEnv,
  PrimusService,
  type AttestOutcome,
} from "./primus";

const DEFAULT_RECIPIENT = "0x00000000000000000000000000000000000000aa";

export const COLLATERAL_TOKENS: Record<string, { id: string; key: string; symbol: string; name: string }> = {
  weth: {
    id: "weth",
    key: "ethereum:0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    symbol: "WETH",
    name: "Wrapped Ether",
  },
  wbtc: {
    id: "wbtc",
    key: "ethereum:0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
    symbol: "WBTC",
    name: "Wrapped Bitcoin",
  },
  usdc: {
    id: "usdc",
    key: "ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    symbol: "USDC",
    name: "USD Coin",
  },
  link: {
    id: "link",
    key: "ethereum:0x514910771AF9Ca656af840dff83E8264EcF986CA",
    symbol: "LINK",
    name: "Chainlink",
  },
};

const KRAKEN_ASSETS: Record<string, { id: string; symbol: string; pairQuery: string; pairResult: string; reserves: number; liabilities: number }> = {
  bitcoin: { id: "bitcoin", symbol: "BTC", pairQuery: "XBTUSD", pairResult: "XXBTZUSD", reserves: 125.0, liabilities: 108.5 },
  ethereum: { id: "ethereum", symbol: "ETH", pairQuery: "ETHUSD", pairResult: "XETHZUSD", reserves: 2400.0, liabilities: 2100.0 },
  solana: { id: "solana", symbol: "SOL", pairQuery: "SOLUSD", pairResult: "SOLUSD", reserves: 42000.0, liabilities: 36500.0 },
};

const FX_CURRENCIES = new Set(["EUR", "GBP", "JPY", "CHF", "CAD"]);

export interface CreditTierResult {
  tier: "Tier A" | "Tier B" | "Tier C";
  creditLimitUsd: number;
  collateralRatioPct: number;
  commitment: string;
}

export function computeInstitutionalTier(symbol: string, priceUsd: number, confidence: number): CreditTierResult {
  let tier: CreditTierResult["tier"] = "Tier C";
  let creditLimitUsd = 100000;
  let collateralRatioPct = 110;
  if (confidence >= 0.98 && priceUsd > 0) {
    tier = "Tier A";
    creditLimitUsd = 2500000;
    collateralRatioPct = 55;
  } else if (confidence >= 0.9 && priceUsd > 0) {
    tier = "Tier B";
    creditLimitUsd = 750000;
    collateralRatioPct = 75;
  }
  const commitment = `0x${createHash("sha256").update(JSON.stringify({ symbol, tier, creditLimitUsd })).digest("hex")}`;
  return { tier, creditLimitUsd, collateralRatioPct, commitment };
}

export interface PrimusApiHandlerOptions {
  primus?: PrimusService;
  llamaUrl?: (tokenKey: string) => string;
  krakenUrl?: (pairQuery: string) => string;
  fxUrl?: (currency: string) => string;
  now?: () => number;
}

export interface PrimusApiHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<void>;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(payload, "utf8")),
    "cache-control": "no-store",
  });
  res.end(payload);
}

function normalizeRecipient(raw: string | null): string {
  if (!raw || !raw.trim()) return DEFAULT_RECIPIENT;
  return utils.getAddress(raw.trim());
}

export function createPrimusApiHandler(options: PrimusApiHandlerOptions = {}): PrimusApiHandler {
  const primus = options.primus ?? createPrimusServiceFromEnv("aegis");
  const now = options.now ?? (() => Date.now());
  const CACHE_TTL_MS = 30_000;
  const responseCache = new Map<string, { expiresAt: number; payload: unknown }>();
  function getCached(key: string): unknown | null {
    const entry = responseCache.get(key);
    if (entry && entry.expiresAt > now()) return entry.payload;
    return null;
  }
  function setCached(key: string, payload: unknown): void {
    responseCache.set(key, { expiresAt: now() + CACHE_TTL_MS, payload });
  }
  const llamaUrl =
    options.llamaUrl ?? ((key: string) => `https://coins.llama.fi/prices/current/${key}`);
  const krakenUrl =
    options.krakenUrl ?? ((pair: string) => `https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pair)}`);
  const fxUrl =
    options.fxUrl ?? ((cur: string) => `https://api.frankfurter.dev/v1/latest?from=USD&to=${encodeURIComponent(cur)}`);

  function presentOutcome(outcome: AttestOutcome, onchain: VaultCalldataPayload) {
    return {
      attestation: outcome.attestation,
      verification: outcome.verification,
      mode: outcome.mode,
      modeLabel: outcome.modeLabel,
      attestorAddress: outcome.attestorAddress,
      fallbackReason: outcome.fallbackReason,
      attestedAt: new Date(now()).toISOString(),
      onchain,
    };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;

    if (pathname === "/api/primus/status") {
      sendJson(res, 200, {
        ...primus.status(),
        suite: "Aegis Institutional Finance",
        modules: ["zkCredit (DeFiLlama)", "ReserveGuard (Kraken)", "ProofEscrow (ECB FX)"],
        clientSdk: "@primuslabs/zktls-js-sdk",
        contractsPackage: "@primuslabs/zktls-contracts",
      });
      return;
    }

    if (pathname === "/api/primus/credit") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const tokenId = (url.searchParams.get("token") ?? "weth").trim().toLowerCase();
      const token = COLLATERAL_TOKENS[tokenId];
      if (!token) {
        sendJson(res, 404, { error: { code: "unknown_token", message: "Supported tokens: weth, wbtc, usdc, link." } });
        return;
      }
      let recipient: string;
      try {
        recipient = normalizeRecipient(url.searchParams.get("recipient"));
      } catch {
        sendJson(res, 400, { error: { code: "invalid_recipient", message: "Invalid EVM recipient address." } });
        return;
      }

      const cacheKey = `credit:${token.id}:${recipient}`;
      const hit = getCached(cacheKey);
      if (hit) {
        sendJson(res, 200, hit);
        return;
      }

      try {
        const outcome = await primus.attest({
          request: {
            url: llamaUrl(token.key),
            method: "GET",
            headers: { accept: "application/json", "user-agent": "AegisPrimus/1.0" },
          },
          resolves: [
            { keyName: "symbol", parseType: "json", parsePath: `$.coins["${token.key}"].symbol` },
            { keyName: "priceUsd", parseType: "json", parsePath: `$.coins["${token.key}"].price` },
            { keyName: "confidence", parseType: "json", parsePath: `$.coins["${token.key}"].confidence` },
          ],
          conditions: [[{ field: "priceUsd", op: ">", value: "0" }]],
          recipient,
          additionParams: { app: "aegis", module: "zkCredit", token: token.id },
        });
        const parsed = JSON.parse(String(outcome.attestation.data ?? "{}")) as Record<string, unknown>;
        const priceUsd = Number(parsed.priceUsd ?? 0);
        const confidence = Number(parsed.confidence ?? 0);
        const credit = computeInstitutionalTier(token.symbol, priceUsd, confidence);
        const onchain = encodeVaultCalldata(outcome.attestation, "verifyCreditTier");

        const body = {
          ok: true,
          module: "zkCredit",
          collateral: { symbol: token.symbol, name: token.name, priceUsd, confidence },
          credit,
          ...presentOutcome(outcome, onchain),
        };
        setCached(cacheKey, body);
        sendJson(res, 200, body);
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not attest institutional collateral.",
          },
        });
      }
      return;
    }

    if (pathname === "/api/primus/solvency") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const assetKey = (url.searchParams.get("asset") ?? "bitcoin").trim().toLowerCase();
      const asset = KRAKEN_ASSETS[assetKey];
      if (!asset) {
        sendJson(res, 404, { error: { code: "unknown_asset", message: "Supported assets: bitcoin, ethereum, solana." } });
        return;
      }
      const cacheKey = `solvency:${asset.id}`;
      const hit = getCached(cacheKey);
      if (hit) {
        sendJson(res, 200, hit);
        return;
      }
      try {
        const outcome = await primus.attest({
          request: {
            url: krakenUrl(asset.pairQuery),
            method: "GET",
            headers: { accept: "application/json", "user-agent": "AegisPrimus/1.0" },
          },
          resolves: [
            { keyName: "usdPrice", parseType: "json", parsePath: `$.result.${asset.pairResult}.c[0]` },
            { keyName: "volume24h", parseType: "json", parsePath: `$.result.${asset.pairResult}.v[1]` },
          ],
          conditions: [[{ field: "usdPrice", op: ">", value: "0" }]],
          recipient: DEFAULT_RECIPIENT,
          additionParams: { app: "aegis", module: "ReserveGuard", asset: asset.id },
        });
        const parsed = JSON.parse(String(outcome.attestation.data ?? "{}")) as Record<string, unknown>;
        const usdPrice = Number(parsed.usdPrice ?? 0);
        const volume24h = Number(parsed.volume24h ?? 0);
        const reserveUsd = asset.reserves * usdPrice;
        const liabilityUsd = asset.liabilities * usdPrice;
        const ratioPct = Math.round((asset.reserves / asset.liabilities) * 1000) / 10;
        const onchain = encodeVaultCalldata(outcome.attestation, "logSolvencyProof");

        const body = {
          ok: true,
          module: "ReserveGuard",
          solvency: {
            asset: asset.symbol,
            exchange: "Kraken Institutional",
            usdPrice,
            volume24h,
            reservesUnits: asset.reserves,
            liabilitiesUnits: asset.liabilities,
            reserveUsd,
            liabilityUsd,
            backingRatioPct: ratioPct,
            status: ratioPct >= 100 ? "SOLVENT" : "UNDERCOLLATERALIZED",
          },
          ...presentOutcome(outcome, onchain),
        };
        setCached(cacheKey, body);
        sendJson(res, 200, body);
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not attest reserve solvency.",
          },
        });
      }
      return;
    }

    if (pathname === "/api/primus/escrow") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const currency = (url.searchParams.get("currency") ?? "EUR").trim().toUpperCase();
      if (!FX_CURRENCIES.has(currency)) {
        sendJson(res, 400, { error: { code: "invalid_currency", message: "Supported FX targets: EUR, GBP, JPY, CHF, CAD." } });
        return;
      }
      let recipient: string;
      try {
        recipient = normalizeRecipient(url.searchParams.get("recipient"));
      } catch {
        sendJson(res, 400, { error: { code: "invalid_recipient", message: "Invalid EVM recipient address." } });
        return;
      }

      const cacheKey = `escrow:${currency}:${recipient}`;
      const hit = getCached(cacheKey);
      if (hit) {
        sendJson(res, 200, hit);
        return;
      }

      try {
        const outcome = await primus.attest({
          request: {
            url: fxUrl(currency),
            method: "GET",
            headers: { accept: "application/json", "user-agent": "AegisPrimus/1.0" },
          },
          resolves: [
            { keyName: "date", parseType: "json", parsePath: "$.date" },
            { keyName: "rate", parseType: "json", parsePath: `$.rates.${currency}` },
          ],
          conditions: [[{ field: "rate", op: ">", value: "0" }]],
          recipient,
          additionParams: { app: "aegis", module: "ProofEscrow", currency },
        });
        const parsed = JSON.parse(String(outcome.attestation.data ?? "{}")) as Record<string, unknown>;
        const rate = Number(parsed.rate ?? 0);
        const onchain = encodeVaultCalldata(outcome.attestation, "releaseMilestoneEscrow");

        const body = {
          ok: true,
          module: "ProofEscrow",
          settlement: {
            pair: `USD/${currency}`,
            rate,
            ecbDate: String(parsed.date ?? ""),
            notionalUsd: 100000,
            settledAmount: Math.round(100000 * rate * 100) / 100,
            eligibleForRelease: rate > 0,
          },
          ...presentOutcome(outcome, onchain),
        };
        setCached(cacheKey, body);
        sendJson(res, 200, body);
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not attest ECB FX settlement.",
          },
        });
      }
      return;
    }

    sendJson(res, 404, { error: { code: "not_found", message: "Unknown Aegis API endpoint." } });
  }

  return Object.assign(handle, {
    close: async () => {
      await primus.close();
    },
  });
}

export function createPrimusServer(options: PrimusApiHandlerOptions = {}): ReturnType<typeof createServer> {
  const handle = createPrimusApiHandler(options);
  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal_error", message: "Internal server error." } }));
      }
    });
  });
}
