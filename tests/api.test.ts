import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { COLLATERAL_TOKENS, computeInstitutionalTier, createPrimusServer } from "../server/api";
import { encodeAttestation, evaluateConditions, PrimusService, verifyPrimusAttestation } from "../server/primus";
import { utils } from "ethers";

const FIXED_NOW = 1_767_268_800_000;
let fixture: Server;
let fixtureUrl: string;
let primus: PrimusService;
let api: Server;
let apiUrl: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function shutdown(server: Server): Promise<void> {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

beforeAll(async () => {
  fixture = createServer((req, res) => {
    const url = req.url ?? "/";
    res.writeHead(200, { "content-type": "application/json" });
    if (url.startsWith("/llama/")) {
      res.end(
        JSON.stringify({
          coins: {
            [COLLATERAL_TOKENS.weth.key]: { symbol: "WETH", price: 1580, confidence: 0.99 },
          },
        }),
      );
      return;
    }
    if (url.startsWith("/kraken/")) {
      res.end(JSON.stringify({ result: { XXBTZUSD: { c: ["50000.0"], v: ["100", "1200.5"] } } }));
      return;
    }
    res.end(JSON.stringify({ amount: 1, base: "USD", date: "2026-12-24", rates: { EUR: 0.935 } }));
  });
  fixtureUrl = await listen(fixture);
  primus = new PrimusService({ scope: "aegis-test", now: () => FIXED_NOW });
  api = createPrimusServer({
    primus,
    llamaUrl: (k) => `${fixtureUrl}/llama/${encodeURIComponent(k)}`,
    krakenUrl: (p) => `${fixtureUrl}/kraken/${encodeURIComponent(p)}`,
    fxUrl: (c) => `${fixtureUrl}/fx/${encodeURIComponent(c)}`,
    now: () => FIXED_NOW,
  });
  apiUrl = await listen(api);
});

afterAll(async () => {
  await shutdown(api);
  await shutdown(fixture);
  await primus.close();
});

describe("Aegis institutional API", () => {
  it("computes institutional underwriting tiers deterministically", () => {
    expect(computeInstitutionalTier("WETH", 1580, 0.99).tier).toBe("Tier A");
    expect(computeInstitutionalTier("WETH", 1580, 0.92).tier).toBe("Tier B");
    expect(computeInstitutionalTier("WETH", 1580, 0.7).tier).toBe("Tier C");
  });

  it("attests DeFiLlama collateral and encodes verifyCreditTier calldata", async () => {
    const res = await fetch(`${apiUrl}/api/primus/credit?token=weth`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      credit: { tier: string };
      verification: { valid: boolean };
      onchain: { functionName: string; calldata: string };
    };
    expect(body.ok).toBe(true);
    expect(body.credit.tier).toBe("Tier A");
    expect(body.verification.valid).toBe(true);
    expect(body.onchain.functionName).toBe("verifyCreditTier");
    expect(body.onchain.calldata.startsWith("0x")).toBe(true);
  });

  it("attests Kraken solvency and encodes logSolvencyProof calldata", async () => {
    const res = await fetch(`${apiUrl}/api/primus/solvency?asset=bitcoin`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      solvency: { status: string; reserveUsd: number };
      onchain: { functionName: string };
    };
    expect(body.ok).toBe(true);
    expect(body.solvency.status).toBe("SOLVENT");
    expect(body.solvency.reserveUsd).toBe(6250000);
    expect(body.onchain.functionName).toBe("logSolvencyProof");
  });

  it("attests ECB FX rate and encodes releaseMilestoneEscrow calldata", async () => {
    const res = await fetch(`${apiUrl}/api/primus/escrow?currency=EUR`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      settlement: { eligibleForRelease: boolean; settledAmount: number };
      onchain: { functionName: string };
    };
    expect(body.ok).toBe(true);
    expect(body.settlement.eligibleForRelease).toBe(true);
    expect(body.settlement.settledAmount).toBe(93500);
    expect(body.onchain.functionName).toBe("releaseMilestoneEscrow");
  });

  it("verifies Primus Network style REVEAL_STRING and JSONPath condition fields", () => {
    const signingKey = new utils.SigningKey(utils.keccak256(utils.toUtf8Bytes("primus-network-shape-test")));
    const signer = utils.computeAddress(signingKey.publicKey);
    const attestation = {
      recipient: "0x00000000000000000000000000000000000000aa",
      request: {
        url: "https://api.frankfurter.dev/v1/latest?from=USD&to=EUR",
        header: "{}",
        method: "GET",
        body: "",
      },
      reponseResolve: [
        { keyName: "date", parseType: "json", parsePath: "$.date" },
        { keyName: "rate", parseType: "json", parsePath: "$.rates.EUR" },
      ],
      data: JSON.stringify({ date: "2026-12-24", rate: "0.935" }),
      attConditions: JSON.stringify([
        [
          { field: "$.date", op: "REVEAL_STRING", value: "" },
          { field: "$.rates.EUR", op: ">", value: "0" },
        ],
      ]),
      timestamp: FIXED_NOW,
      additionParams: JSON.stringify({ app: "aegis" }),
      signatures: [] as string[],
    };
    attestation.signatures = [utils.joinSignature(signingKey.signDigest(encodeAttestation(attestation)))];

    const result = verifyPrimusAttestation(attestation, [{ address: signer, kind: "primus-network" }]);
    expect(result.valid).toBe(true);
    expect(result.signerKind).toBe("primus-network");
    expect(result.problems).toEqual([]);

    const bad = evaluateConditions(
      { date: "2026-12-24", rate: "0" },
      attestation.attConditions,
      attestation.reponseResolve,
    );
    expect(bad.ok).toBe(false);
    expect(bad.problems).toContain('Condition not met: $.rates.EUR > "0"');
  });
});
