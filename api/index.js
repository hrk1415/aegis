// server/api.ts
import { createHash as createHash2 } from "node:crypto";
import { utils as utils3 } from "ethers";

// server/onchain.ts
import { utils } from "ethers";
var CLEAR_VAULT_VERIFIER_ABI = [
  "function verifyCreditTier((address recipient,(string url,string header,string method,string body) request,(string keyName,string parseType,string parsePath)[] reponseResolve,string data,string attConditions,uint64 timestamp,string additionParams,(address attestorAddr,string url)[] attestors,bytes[] signatures) attestation) external",
  "function logSolvencyProof((address recipient,(string url,string header,string method,string body) request,(string keyName,string parseType,string parsePath)[] reponseResolve,string data,string attConditions,uint64 timestamp,string additionParams,(address attestorAddr,string url)[] attestors,bytes[] signatures) attestation) external",
  "function releaseMilestoneEscrow((address recipient,(string url,string header,string method,string body) request,(string keyName,string parseType,string parsePath)[] reponseResolve,string data,string attConditions,uint64 timestamp,string additionParams,(address attestorAddr,string url)[] attestors,bytes[] signatures) attestation) external"
];
var vaultInterface = new utils.Interface(CLEAR_VAULT_VERIFIER_ABI);
function encodeVaultCalldata(attestation, functionName) {
  const tuple = {
    recipient: utils.getAddress(attestation.recipient),
    request: {
      url: attestation.request.url,
      header: attestation.request.header,
      method: attestation.request.method,
      body: attestation.request.body
    },
    reponseResolve: attestation.reponseResolve.map((r) => ({
      keyName: r.keyName,
      parseType: r.parseType,
      parsePath: r.parsePath
    })),
    data: attestation.data,
    attConditions: attestation.attConditions,
    timestamp: attestation.timestamp,
    additionParams: attestation.additionParams,
    attestors: (attestation.attestors ?? []).map((a) => ({
      attestorAddr: utils.getAddress(a.attestorAddr),
      url: a.url
    })),
    signatures: attestation.signatures
  };
  return {
    contractName: "AegisVerifier",
    contractSource: "contracts/AegisVerifier.sol",
    targetInterface: "@primuslabs/zktls-contracts/src/IPrimusZKTLS.sol",
    functionName,
    calldata: vaultInterface.encodeFunctionData(functionName, [tuple])
  };
}

// server/primus.ts
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { utils as utils2 } from "ethers";
var PRIMUS_PADO_ADDRESS = utils2.getAddress("0x5Ed3176045F68617B0958a61ac1868875C98C14d");
var PRIMUS_TEST_PADO_ADDRESS = utils2.getAddress("0xe02bd7a6c8aa401189aebb5bad755c2610940a73");
var PRIMUS_NETWORK_LABEL = "Primus Network zkTLS";
var LOCAL_ATTESTOR_LABEL = "Local Primus-format attestor (demo)";
var LOCAL_ATTESTOR_URL = "local://primus-format-attestor";
var DEFAULT_TIMEOUT_MS = 6e4;
var LOCAL_FETCH_TIMEOUT_MS = 2e4;
var MAX_RESPONSE_BYTES = 1e6;
var HTTP_METHODS = /* @__PURE__ */ new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
var AttestorError = class extends Error {
  code;
  upstreamStatus;
  constructor(message, code = "attestation_failed", upstreamStatus) {
    super(message);
    this.name = "AttestorError";
    this.code = code;
    this.upstreamStatus = upstreamStatus;
  }
};
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isLoopbackHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}
function isLoopbackUrl(rawUrl) {
  try {
    return isLoopbackHost(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}
function readJsonPath(root, parsePath) {
  const expression = parsePath.trim();
  if (!expression.startsWith("$")) return void 0;
  let cursor = root;
  let index = 1;
  while (index < expression.length) {
    const char = expression[index];
    if (char === ".") {
      index += 1;
      const start = index;
      while (index < expression.length && expression[index] !== "." && expression[index] !== "[") {
        index += 1;
      }
      const key = expression.slice(start, index);
      if (!key || cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) {
        return void 0;
      }
      if (!Object.prototype.hasOwnProperty.call(cursor, key)) return void 0;
      cursor = cursor[key];
      continue;
    }
    if (char === "[") {
      const end = expression.indexOf("]", index);
      if (end < 0) return void 0;
      const token = expression.slice(index + 1, end).trim();
      index = end + 1;
      if (/^\d+$/.test(token)) {
        if (!Array.isArray(cursor)) return void 0;
        cursor = cursor[Number(token)];
        continue;
      }
      const quoted = token.startsWith('"') && token.endsWith('"') || token.startsWith("'") && token.endsWith("'");
      if (!quoted) return void 0;
      const key = token.slice(1, -1);
      if (cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) return void 0;
      if (!Object.prototype.hasOwnProperty.call(cursor, key)) return void 0;
      cursor = cursor[key];
      continue;
    }
    return void 0;
  }
  return cursor;
}
function parseConditionGroups(raw) {
  if (raw === null || raw === void 0) return [];
  if (!Array.isArray(raw)) return null;
  if (raw.length === 0) return [];
  const groups = Array.isArray(raw[0]) ? raw : [raw];
  const parsed = [];
  for (const group of groups) {
    if (!Array.isArray(group)) return null;
    const items = [];
    for (const item of group) {
      if (!isRecord(item)) return null;
      if (typeof item.field !== "string" && typeof item.key !== "string") return null;
      const field = typeof item.field === "string" ? item.field : String(item.key);
      const op = typeof item.op === "string" ? item.op : "=";
      const rawValue = item.value;
      const value = rawValue === void 0 || rawValue === null ? "" : String(rawValue);
      items.push({ field, op, value });
    }
    parsed.push(items);
  }
  return parsed;
}
function valuesEqual(actual, expected) {
  if (actual === expected) return true;
  const left = Number(actual);
  const right = Number(expected);
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
}
function checkCondition(value, op, expected) {
  const normalized = op.trim().toUpperCase();
  if (normalized === "" || normalized === "REVEAL" || normalized.startsWith("REVEAL_")) return true;
  if (value === void 0 || value === null) return false;
  const actual = typeof value === "object" ? JSON.stringify(value) : String(value);
  switch (normalized) {
    case "=":
    case "==":
    case "EQ":
    case "STREQ":
      return valuesEqual(actual, expected);
    case "!=":
    case "NEQ":
    case "STRNEQ":
      return !valuesEqual(actual, expected);
    case ">":
    case ">=":
    case "<":
    case "<=": {
      const left = Number(actual);
      const right = Number(expected);
      if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
      if (normalized === ">") return left > right;
      if (normalized === ">=") return left >= right;
      if (normalized === "<") return left < right;
      return left <= right;
    }
    default:
      return false;
  }
}
function lookupConditionValue(data, field, pathToKey) {
  if (Object.prototype.hasOwnProperty.call(data, field)) {
    return data[field];
  }
  const mappedKey = pathToKey.get(field.trim());
  if (mappedKey !== void 0 && Object.prototype.hasOwnProperty.call(data, mappedKey)) {
    return data[mappedKey];
  }
  return readJsonPath(data, field);
}
function evaluateConditions(data, conditions, resolves) {
  let groups = conditions;
  if (typeof groups === "string") {
    let parsed;
    try {
      parsed = groups.trim() === "" ? [] : JSON.parse(groups);
    } catch {
      return { ok: false, problems: ["attConditions is not valid JSON"] };
    }
    const normalized = parseConditionGroups(parsed);
    if (normalized === null) return { ok: false, problems: ["attConditions has an unsupported shape"] };
    groups = normalized;
  }
  const pathToKey = /* @__PURE__ */ new Map();
  for (const resolve of resolves ?? []) {
    if (resolve.parsePath && resolve.keyName) {
      pathToKey.set(resolve.parsePath.trim(), resolve.keyName);
    }
  }
  const problems = [];
  for (const group of groups ?? []) {
    for (const item of group) {
      const value = lookupConditionValue(data, item.field, pathToKey);
      if (!checkCondition(value, item.op, item.value)) {
        problems.push(
          `Condition not met: ${item.field} ${item.op || "reveal"} ${JSON.stringify(item.value)}`
        );
      }
    }
  }
  return { ok: problems.length === 0, problems };
}
function encodeRequest(request) {
  return utils2.keccak256(
    utils2.solidityPack(
      ["string", "string", "string", "string"],
      [request.url, request.header, request.method, request.body]
    )
  );
}
function encodeResponse(resolves) {
  let encoded = "0x";
  for (const resolve of resolves) {
    encoded = utils2.solidityPack(
      ["bytes", "string", "string", "string"],
      [encoded, resolve.keyName, resolve.parseType, resolve.parsePath]
    );
  }
  return utils2.keccak256(encoded);
}
function encodeAttestation(attestation) {
  return utils2.keccak256(
    utils2.solidityPack(
      ["address", "bytes32", "bytes32", "string", "string", "uint64", "string"],
      [
        attestation.recipient,
        encodeRequest(attestation.request),
        encodeResponse(attestation.reponseResolve),
        attestation.data,
        attestation.attConditions,
        attestation.timestamp,
        attestation.additionParams
      ]
    )
  );
}
function recoverAttestor(attestation) {
  const signature = attestation.signatures[0];
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error("Attestation signature must be a 65-byte hex string");
  }
  return utils2.getAddress(utils2.recoverAddress(encodeAttestation(attestation), signature));
}
function structureProblems(attestation) {
  if (!isRecord(attestation)) return ["Attestation must be an object"];
  const problems = [];
  if (typeof attestation.recipient !== "string" || !utils2.isAddress(attestation.recipient)) {
    problems.push("recipient is not a valid EVM address");
  }
  const request = attestation.request;
  if (!isRecord(request)) {
    problems.push("request is missing");
  } else {
    for (const key of ["url", "header", "method", "body"]) {
      if (typeof request[key] !== "string") problems.push(`request.${key} must be a string`);
    }
  }
  const resolves = attestation.reponseResolve;
  if (!Array.isArray(resolves)) {
    problems.push("reponseResolve must be an array");
  } else {
    resolves.forEach((resolve, index) => {
      if (!isRecord(resolve) || typeof resolve.keyName !== "string" || typeof resolve.parseType !== "string" || typeof resolve.parsePath !== "string") {
        problems.push(`reponseResolve[${index}] is malformed`);
      }
    });
  }
  if (typeof attestation.data !== "string") problems.push("data must be a JSON string");
  if (typeof attestation.attConditions !== "string") problems.push("attConditions must be a string");
  if (typeof attestation.timestamp !== "number" || !Number.isFinite(attestation.timestamp)) {
    problems.push("timestamp must be a finite number");
  }
  if (typeof attestation.additionParams !== "string") problems.push("additionParams must be a string");
  if (!Array.isArray(attestation.signatures) || attestation.signatures.length === 0 || !attestation.signatures.every((signature) => typeof signature === "string")) {
    problems.push("signatures must be a non-empty string array");
  }
  return problems;
}
function verifyPrimusAttestation(attestation, trustedSigners) {
  const problems = structureProblems(attestation);
  const checks = {
    structure: problems.length === 0,
    signature: false,
    trustedSigner: false,
    conditions: false
  };
  let signer = null;
  let signerKind = "unknown";
  if (checks.structure) {
    try {
      signer = recoverAttestor(attestation);
      checks.signature = true;
      const match = trustedSigners.find(
        (trusted) => trusted.address.toLowerCase() === signer?.toLowerCase()
      );
      if (match) {
        signerKind = match.kind;
        checks.trustedSigner = true;
      } else {
        problems.push(`Signer ${signer} is not a trusted attestor`);
      }
    } catch (error) {
      problems.push(`Signature could not be recovered: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    let data;
    try {
      data = JSON.parse(attestation.data);
    } catch {
      data = null;
    }
    if (!isRecord(data)) {
      problems.push("data is not a JSON object");
    } else {
      const evaluated = evaluateConditions(data, attestation.attConditions, attestation.reponseResolve);
      checks.conditions = evaluated.ok;
      problems.push(...evaluated.problems);
    }
  }
  return {
    valid: checks.structure && checks.signature && checks.trustedSigner && checks.conditions,
    signer,
    signerKind,
    checks,
    problems
  };
}
function localAttestorKey(scope, overrideKey) {
  if (overrideKey && /^0x[0-9a-fA-F]{64}$/.test(overrideKey)) return overrideKey;
  return utils2.keccak256(utils2.toUtf8Bytes(`primus-local-demo-attestor:v1:${scope}`));
}
var LocalAttestor = class {
  address;
  privateKey;
  fetchImpl;
  now;
  timeoutMs;
  allowLoopbackHttp;
  constructor(options) {
    this.privateKey = localAttestorKey(options.scope, options.privateKey);
    this.address = utils2.computeAddress(new utils2.SigningKey(this.privateKey).publicKey);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.timeoutMs = options.timeoutMs ?? LOCAL_FETCH_TIMEOUT_MS;
    this.allowLoopbackHttp = options.allowLoopbackHttp ?? true;
  }
  validateUrl(rawUrl) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new AttestorError(`"${rawUrl}" is not a valid URL`, "invalid_request");
    }
    if (url.username || url.password) {
      throw new AttestorError("URLs with embedded credentials cannot be attested", "invalid_request");
    }
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && this.allowLoopbackHttp && isLoopbackHost(url.hostname)) {
      return url;
    }
    throw new AttestorError("Only HTTPS URLs can be attested (HTTP is limited to loopback demos)", "invalid_request");
  }
  async attest(input) {
    const requestUrl = this.validateUrl(input.request.url);
    const method = (input.request.method ?? "GET").toUpperCase();
    if (!HTTP_METHODS.has(method)) {
      throw new AttestorError(`Unsupported HTTP method: ${method}`, "invalid_request");
    }
    if (!Array.isArray(input.resolves) || input.resolves.length === 0) {
      throw new AttestorError("At least one response field must be resolved", "invalid_request");
    }
    for (const resolve of input.resolves) {
      if (!resolve.keyName || !resolve.parsePath) {
        throw new AttestorError("Every resolve needs a keyName and parsePath", "invalid_request");
      }
    }
    let recipient;
    try {
      recipient = utils2.getAddress(input.recipient);
    } catch {
      throw new AttestorError("recipient must be a valid EVM address", "invalid_request");
    }
    const headers = { accept: "application/json" };
    for (const [key, value] of Object.entries(input.request.headers ?? {})) {
      headers[key.toLowerCase()] = value;
    }
    const body = method === "GET" || method === "HEAD" ? "" : input.request.body ?? "";
    const header = JSON.stringify(headers);
    const requestedUrl = requestUrl.toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(input.timeoutMs ?? this.timeoutMs, this.timeoutMs));
    let response;
    let text;
    try {
      response = await this.fetchImpl(requestedUrl, {
        method,
        headers,
        body: body === "" ? void 0 : body,
        redirect: "follow",
        signal: controller.signal
      });
      if (!response.ok) {
        throw new AttestorError(
          `Upstream responded HTTP ${response.status}`,
          response.status === 404 ? "upstream_not_found" : "upstream_error",
          response.status
        );
      }
      text = await response.text();
    } catch (error) {
      if (error instanceof AttestorError) throw error;
      if (controller.signal.aborted) {
        throw new AttestorError("Upstream request timed out", "upstream_timeout");
      }
      throw new AttestorError(
        `Upstream request failed: ${error instanceof Error ? error.message : "network error"}`,
        "upstream_unreachable"
      );
    } finally {
      clearTimeout(timer);
    }
    if (text.length > MAX_RESPONSE_BYTES) {
      throw new AttestorError("Upstream response is too large to attest", "upstream_error");
    }
    let parsedResponse;
    try {
      parsedResponse = JSON.parse(text);
    } catch {
      throw new AttestorError("Upstream did not return JSON", "upstream_invalid_response");
    }
    const data = {};
    for (const resolve of input.resolves) {
      const value = readJsonPath(parsedResponse, resolve.parsePath);
      if (value === void 0) {
        throw new AttestorError(
          `Field ${resolve.parsePath} was not found in the upstream response`,
          "resolve_failed"
        );
      }
      data[resolve.keyName] = value;
    }
    const conditions = input.conditions ?? [];
    const evaluated = evaluateConditions(data, conditions);
    if (!evaluated.ok) {
      throw new AttestorError(evaluated.problems.join("; "), "condition_failed");
    }
    const attestation = {
      recipient,
      request: { url: requestedUrl, header, method, body },
      reponseResolve: input.resolves.map((resolve) => ({
        keyName: resolve.keyName,
        parseType: resolve.parseType,
        parsePath: resolve.parsePath
      })),
      data: JSON.stringify(data),
      attConditions: JSON.stringify(conditions),
      timestamp: this.now(),
      additionParams: JSON.stringify(input.additionParams ?? {}),
      attestors: [{ attestorAddr: this.address, url: LOCAL_ATTESTOR_URL }],
      requestid: randomBytes(16).toString("hex"),
      signatures: []
    };
    const digest = encodeAttestation(attestation);
    const signingKey = new utils2.SigningKey(this.privateKey);
    attestation.signatures = [utils2.joinSignature(signingKey.signDigest(digest))];
    return attestation;
  }
};
function normalizeRequestInput(input) {
  const method = (input.method ?? "GET").toUpperCase();
  if (!HTTP_METHODS.has(method)) {
    throw new AttestorError(`Unsupported HTTP method: ${method}`, "invalid_request");
  }
  try {
    const url = new URL(input.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("bad protocol");
  } catch {
    throw new AttestorError(`"${input.url}" is not a valid HTTP(S) URL`, "invalid_request");
  }
  const headers = {};
  for (const [key, value] of Object.entries(input.headers ?? {})) {
    headers[key] = value;
  }
  return { url: input.url, method, headers, body: input.body ?? "" };
}
function normalizeInput(input) {
  let recipient;
  try {
    recipient = utils2.getAddress(input.recipient);
  } catch {
    throw new AttestorError("recipient must be a valid EVM address", "invalid_request");
  }
  return {
    ...input,
    recipient,
    request: normalizeRequestInput(input.request),
    conditions: input.conditions ?? [],
    additionParams: input.additionParams ?? {},
    timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  };
}
function normalizeSdkAttestation(raw, input) {
  if (!isRecord(raw)) throw new AttestorError("Primus SDK returned an empty attestation", "primus_sdk_error");
  const rawRequest = isRecord(raw.request) ? raw.request : {};
  const stringField = (value, fallback) => {
    if (typeof value === "string") return value;
    if (value === void 0 || value === null) return fallback;
    return JSON.stringify(value);
  };
  const rawResolves = Array.isArray(raw.reponseResolve) ? raw.reponseResolve : Array.isArray(raw.responseResolve) ? raw.responseResolve : input.resolves;
  const resolves = [];
  for (const item of rawResolves) {
    if (!isRecord(item)) continue;
    resolves.push({
      keyName: String(item.keyName ?? ""),
      parseType: String(item.parseType ?? ""),
      parsePath: String(item.parsePath ?? "")
    });
  }
  const signatures = Array.isArray(raw.signatures) ? raw.signatures.filter((signature) => typeof signature === "string") : typeof raw.signature === "string" ? [raw.signature] : [];
  const attestation = {
    recipient: typeof raw.recipient === "string" ? raw.recipient : input.recipient,
    request: {
      url: typeof rawRequest.url === "string" ? rawRequest.url : input.request.url,
      header: stringField(rawRequest.header, JSON.stringify(input.request.headers)),
      method: typeof rawRequest.method === "string" ? rawRequest.method.toUpperCase() : input.request.method,
      body: stringField(rawRequest.body, input.request.body)
    },
    reponseResolve: resolves,
    data: stringField(raw.data, JSON.stringify({})),
    attConditions: stringField(raw.attConditions, JSON.stringify(input.conditions)),
    timestamp: typeof raw.timestamp === "number" ? raw.timestamp : Number(raw.timestamp ?? Date.now()),
    additionParams: stringField(raw.additionParams, JSON.stringify(input.additionParams)),
    signatures
  };
  if (typeof raw.requestid === "string") attestation.requestid = raw.requestid;
  if (Array.isArray(raw.attestors)) {
    attestation.attestors = raw.attestors.flatMap(
      (item) => isRecord(item) && typeof item.attestorAddr === "string" ? [{ attestorAddr: item.attestorAddr, url: String(item.url ?? "") }] : []
    );
  }
  return attestation;
}
function describeError(error) {
  if (isRecord(error)) {
    const code = error.code !== void 0 ? String(error.code) : "";
    const message = typeof error.message === "string" ? error.message : "";
    if (message && code && !message.includes(code)) return `${message} (${code})`;
    if (message) return message;
    if (code) return `error ${code}`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
function isCredentialFailure(error) {
  const text = describeError(error);
  const code = isRecord(error) && error.code !== void 0 ? String(error.code) : "";
  return code === "-1002001" || code === "-1002002" || /invalid app (id|secret)/i.test(text) || /app (id|secret) (is )?invalid/i.test(text);
}
var PrimusService = class {
  scope;
  strict;
  algoMode;
  attMode;
  timeoutMs;
  appId;
  appSecret;
  local;
  now;
  trusted;
  sdk = null;
  sdkInit = null;
  realQueue = Promise.resolve();
  blockedUntil = 0;
  blockedReason = null;
  constructor(options) {
    this.scope = options.scope;
    this.appId = options.appId?.trim() || void 0;
    this.appSecret = options.appSecret?.trim() || void 0;
    this.strict = options.strict ?? false;
    this.algoMode = options.algoMode ?? "wasm";
    this.attMode = options.attMode ?? "mpctls";
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
    this.local = new LocalAttestor({
      scope: options.scope,
      privateKey: options.localPrivateKey,
      fetchImpl: options.fetchImpl,
      now: this.now,
      allowLoopbackHttp: options.allowLoopbackHttp ?? true
    });
    this.trusted = [
      { address: this.local.address, kind: "local" },
      { address: PRIMUS_PADO_ADDRESS, kind: "primus-network" },
      { address: PRIMUS_TEST_PADO_ADDRESS, kind: "primus-network" }
    ];
  }
  get networkConfigured() {
    return Boolean(this.appId && this.appSecret);
  }
  get localAddress() {
    return this.local.address;
  }
  status() {
    let fallbackReason = null;
    if (!this.networkConfigured) {
      fallbackReason = "PRIMUS_APP_ID and PRIMUS_APP_SECRET are not configured.";
    } else if (this.blockedUntil > this.now() && this.blockedReason) {
      fallbackReason = this.blockedReason;
    }
    return {
      scope: this.scope,
      networkConfigured: this.networkConfigured,
      strict: this.strict,
      algoMode: this.algoMode,
      attMode: this.attMode,
      localAttestorAddress: this.local.address,
      padoAddress: PRIMUS_PADO_ADDRESS,
      padoTestAddress: PRIMUS_TEST_PADO_ADDRESS,
      fallbackReason
    };
  }
  /** Close any cached SDK instance (used by tests and graceful shutdown). */
  async close() {
    const sdk = this.sdk;
    this.sdk = null;
    this.sdkInit = null;
    if (sdk && typeof sdk.close === "function") {
      try {
        await sdk.close();
      } catch {
      }
    }
  }
  verify(attestation) {
    return verifyPrimusAttestation(attestation, this.trusted);
  }
  /** Ask Primus Network via the official SDK (serialized, one proof at a time). */
  async generateWithSdk(input) {
    const run = async () => {
      if (!this.appId || !this.appSecret) {
        throw new Error("PRIMUS_APP_ID and PRIMUS_APP_SECRET are not configured");
      }
      const sdk = await this.ensureSdk(this.appId, this.appSecret);
      const attRequest = sdk.generateRequestParams(
        {
          url: input.request.url,
          method: input.request.method,
          header: input.request.headers,
          body: input.request.body
        },
        input.resolves,
        input.recipient
      );
      if (typeof attRequest.setAttMode === "function") {
        attRequest.setAttMode({ algorithmType: this.attMode, resultType: "plain" });
      }
      if (input.conditions.length > 0 && typeof attRequest.setAttConditions === "function") {
        attRequest.setAttConditions(input.conditions);
      }
      if (Object.keys(input.additionParams).length > 0 && typeof attRequest.setAdditionParams === "function") {
        attRequest.setAdditionParams(JSON.stringify(input.additionParams));
      }
      const timeout = Math.max(5e3, Math.min(input.timeoutMs, this.timeoutMs, 12e4));
      let hardTimer;
      const raw = await Promise.race([
        sdk.startAttestation(attRequest, { timeout }),
        new Promise((_resolve, reject) => {
          hardTimer = setTimeout(
            () => reject(new Error(`Primus Network attestation timed out after ${Math.round(timeout / 1e3)}s`)),
            timeout + 1500
          );
        })
      ]).finally(() => {
        if (hardTimer) clearTimeout(hardTimer);
      });
      const attestation = normalizeSdkAttestation(raw, input);
      if (typeof sdk.verifyAttestation === "function" && !sdk.verifyAttestation(attestation)) {
        throw new Error("Primus SDK could not verify the returned attestation");
      }
      return attestation;
    };
    const task = this.realQueue.then(run, run);
    this.realQueue = task.then(
      () => void 0,
      () => void 0
    );
    return task;
  }
  async ensureSdk(appId, appSecret) {
    if (this.sdk) return this.sdk;
    if (!this.sdkInit) {
      this.sdkInit = (async () => {
        const requireFromRoot = createRequire(path.join(process.cwd(), "package.json"));
        const sdkModule = requireFromRoot("@primuslabs/zktls-core-sdk");
        if (typeof sdkModule?.PrimusCoreTLS !== "function") {
          throw new Error("The @primuslabs/zktls-core-sdk package is not installed");
        }
        const instance = new sdkModule.PrimusCoreTLS();
        await instance.init(appId, appSecret, this.algoMode);
        this.sdk = instance;
        return instance;
      })();
      this.sdkInit.catch(() => {
        this.sdkInit = null;
      });
    }
    return this.sdkInit;
  }
  noteNetworkFailure(error) {
    const reason = describeError(error);
    this.blockedReason = `Primus Network: ${reason}`;
    this.blockedUntil = isCredentialFailure(error) ? Number.POSITIVE_INFINITY : 0;
    if (/timed out|00002|00000|00003/i.test(reason)) {
      void this.close();
    }
  }
  async attest(rawInput) {
    const input = normalizeInput(rawInput);
    let fallbackReason = null;
    let skipReason = null;
    if (!this.networkConfigured) {
      skipReason = "PRIMUS_APP_ID and PRIMUS_APP_SECRET are not configured.";
    } else if (isLoopbackUrl(input.request.url)) {
      skipReason = "Loopback URLs can only be fetched by the local attestor.";
    } else if (this.blockedUntil > this.now() && this.blockedReason) {
      skipReason = this.blockedReason;
    }
    if (skipReason === null) {
      try {
        const attestation2 = await this.generateWithSdk(input);
        const verification2 = this.verify(attestation2);
        if (!verification2.valid) {
          const detail = verification2.problems.join("; ") || "verification failed";
          const dataSnippet = attestation2.data.slice(0, 160);
          const resolveSnippet = attestation2.reponseResolve.map((r) => `${r.keyName}:${r.parsePath}`).join(",");
          throw new Error(`returned an attestation that failed verification: ${detail} [data=${dataSnippet} resolves=${resolveSnippet}]`);
        }
        return {
          attestation: attestation2,
          verification: verification2,
          mode: "primus-network",
          modeLabel: PRIMUS_NETWORK_LABEL,
          attestorAddress: verification2.signer ?? PRIMUS_PADO_ADDRESS,
          fallbackReason: null
        };
      } catch (error) {
        this.noteNetworkFailure(error);
        if (this.strict) {
          throw new AttestorError(
            `Primus Network attestation failed: ${describeError(error)}`,
            "primus_network_failed"
          );
        }
        fallbackReason = this.blockedReason ?? `Primus Network: ${describeError(error)}`;
      }
    } else {
      if (!this.networkConfigured && this.strict) {
        throw new AttestorError(
          "Primus Network attestation requires PRIMUS_APP_ID and PRIMUS_APP_SECRET (strict mode).",
          "primus_not_configured"
        );
      }
      if (this.networkConfigured && this.strict) {
        throw new AttestorError(`Primus Network attestation unavailable: ${skipReason}`, "primus_network_failed");
      }
      fallbackReason = skipReason;
    }
    const attestation = await this.local.attest({ ...input, timeoutMs: Math.min(input.timeoutMs, LOCAL_FETCH_TIMEOUT_MS) });
    const verification = this.verify(attestation);
    if (!verification.valid) {
      throw new AttestorError(
        `Local attestor produced an invalid attestation: ${verification.problems.join("; ")}`,
        "internal_error"
      );
    }
    return {
      attestation,
      verification,
      mode: "local",
      modeLabel: LOCAL_ATTESTOR_LABEL,
      attestorAddress: this.local.address,
      fallbackReason
    };
  }
};
function createPrimusServiceFromEnv(scope, env = process.env, overrides = {}) {
  const timeout = Number.parseInt(env.PRIMUS_TIMEOUT_MS ?? "", 10);
  const algoMode = env.PRIMUS_ALGO_MODE === "auto" || env.PRIMUS_ALGO_MODE === "native" ? env.PRIMUS_ALGO_MODE : "wasm";
  const attMode = env.PRIMUS_ATT_MODE === "mpctls" || env.PRIMUS_ATT_MODE === "proxytls" ? env.PRIMUS_ATT_MODE : "mpctls";
  return new PrimusService({
    scope,
    appId: env.PRIMUS_APP_ID?.trim() || void 0,
    appSecret: env.PRIMUS_APP_SECRET?.trim() || void 0,
    localPrivateKey: env.PRIMUS_LOCAL_PRIVATE_KEY?.trim() || void 0,
    strict: env.PRIMUS_STRICT === "1" || env.PRIMUS_STRICT?.toLowerCase() === "true",
    algoMode,
    attMode,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : env.VERCEL ? 18e3 : DEFAULT_TIMEOUT_MS,
    ...overrides
  });
}

// server/api.ts
var DEFAULT_RECIPIENT = "0x00000000000000000000000000000000000000aa";
var COLLATERAL_TOKENS = {
  weth: {
    id: "weth",
    key: "ethusd",
    symbol: "WETH",
    name: "Wrapped Ether"
  },
  wbtc: {
    id: "wbtc",
    key: "btcusd",
    symbol: "WBTC",
    name: "Wrapped Bitcoin"
  },
  usdc: {
    id: "usdc",
    key: "usdcusd",
    symbol: "USDC",
    name: "USD Coin"
  },
  link: {
    id: "link",
    key: "linkusd",
    symbol: "LINK",
    name: "Chainlink"
  }
};
var KRAKEN_ASSETS = {
  bitcoin: { id: "bitcoin", symbol: "BTC", pairQuery: "XBTUSD", pairResult: "XXBTZUSD", reserves: 125, liabilities: 108.5 },
  ethereum: { id: "ethereum", symbol: "ETH", pairQuery: "ETHUSD", pairResult: "XETHZUSD", reserves: 2400, liabilities: 2100 },
  solana: { id: "solana", symbol: "SOL", pairQuery: "SOLUSD", pairResult: "SOLUSD", reserves: 42e3, liabilities: 36500 }
};
var FX_CURRENCIES = /* @__PURE__ */ new Set(["EUR", "GBP", "JPY", "CHF", "CAD"]);
function computeInstitutionalTier(symbol, priceUsd, confidence) {
  let tier = "Tier C";
  let creditLimitUsd = 1e5;
  let collateralRatioPct = 110;
  if (confidence >= 0.98 && priceUsd > 0) {
    tier = "Tier A";
    creditLimitUsd = 25e5;
    collateralRatioPct = 55;
  } else if (confidence >= 0.9 && priceUsd > 0) {
    tier = "Tier B";
    creditLimitUsd = 75e4;
    collateralRatioPct = 75;
  }
  const commitment = `0x${createHash2("sha256").update(JSON.stringify({ symbol, tier, creditLimitUsd })).digest("hex")}`;
  return { tier, creditLimitUsd, collateralRatioPct, commitment };
}
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(payload, "utf8")),
    "cache-control": "no-store"
  });
  res.end(payload);
}
function normalizeRecipient(raw) {
  if (!raw || !raw.trim()) return DEFAULT_RECIPIENT;
  return utils3.getAddress(raw.trim());
}
function createPrimusApiHandler(options = {}) {
  const primus = options.primus ?? createPrimusServiceFromEnv("aegis");
  const now = options.now ?? (() => Date.now());
  const CACHE_TTL_MS = 3e4;
  const responseCache = /* @__PURE__ */ new Map();
  function getCached(key) {
    const entry = responseCache.get(key);
    if (entry && entry.expiresAt > now()) return entry.payload;
    return null;
  }
  function setCached(key, payload) {
    responseCache.set(key, { expiresAt: now() + CACHE_TTL_MS, payload });
  }
  const llamaUrl = options.llamaUrl ?? ((pair) => `https://www.bitstamp.net/api/v2/ticker/${encodeURIComponent(pair)}/`);
  const krakenUrl = options.krakenUrl ?? ((pair) => `https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pair)}`);
  const fxUrl = options.fxUrl ?? ((cur) => `https://api.frankfurter.dev/v1/latest?from=USD&to=${encodeURIComponent(cur)}`);
  function presentOutcome(outcome, onchain) {
    return {
      attestation: outcome.attestation,
      verification: outcome.verification,
      mode: outcome.mode,
      modeLabel: outcome.modeLabel,
      attestorAddress: outcome.attestorAddress,
      fallbackReason: outcome.fallbackReason,
      attestedAt: new Date(now()).toISOString(),
      onchain
    };
  }
  async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;
    if (pathname === "/api/primus/status") {
      sendJson(res, 200, {
        ...primus.status(),
        suite: "Aegis Institutional Finance",
        modules: ["zkCredit (Bitstamp)", "ReserveGuard (Kraken)", "ProofEscrow (ECB FX)"],
        clientSdk: "@primuslabs/zktls-js-sdk",
        contractsPackage: "@primuslabs/zktls-contracts"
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
      let recipient;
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
            headers: { accept: "application/json", "user-agent": "AegisPrimus/1.0" }
          },
          resolves: [
            { keyName: "priceUsd", parseType: "json", parsePath: "$.last" },
            { keyName: "bid", parseType: "json", parsePath: "$.bid" },
            { keyName: "ask", parseType: "json", parsePath: "$.ask" }
          ],
          conditions: [],
          recipient,
          additionParams: { app: "aegis", module: "zkCredit", token: token.id }
        });
        const parsed = JSON.parse(String(outcome.attestation.data ?? "{}"));
        const priceUsd = Number(parsed.priceUsd ?? 0);
        const bid = Number(parsed.bid ?? priceUsd);
        const ask = Number(parsed.ask ?? priceUsd);
        const spreadRatio = priceUsd > 0 ? Math.abs(ask - bid) / priceUsd : 1;
        const confidence = priceUsd > 0 ? Math.round(Math.max(0.5, Math.min(0.99, 1 - spreadRatio * 10)) * 1e3) / 1e3 : 0;
        const credit = computeInstitutionalTier(token.symbol, priceUsd, confidence);
        const onchain = encodeVaultCalldata(outcome.attestation, "verifyCreditTier");
        const body = {
          ok: true,
          module: "zkCredit",
          collateral: { symbol: token.symbol, name: token.name, priceUsd, confidence },
          credit,
          ...presentOutcome(outcome, onchain)
        };
        setCached(cacheKey, body);
        sendJson(res, 200, body);
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not attest institutional collateral."
          }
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
            headers: { accept: "application/json", "user-agent": "AegisPrimus/1.0" }
          },
          resolves: [
            { keyName: "usdPrice", parseType: "json", parsePath: `$.result.${asset.pairResult}.c[0]` },
            { keyName: "volume24h", parseType: "json", parsePath: `$.result.${asset.pairResult}.v[1]` }
          ],
          conditions: [],
          recipient: DEFAULT_RECIPIENT,
          additionParams: { app: "aegis", module: "ReserveGuard", asset: asset.id }
        });
        const parsed = JSON.parse(String(outcome.attestation.data ?? "{}"));
        const usdPrice = Number(parsed.usdPrice ?? 0);
        const volume24h = Number(parsed.volume24h ?? 0);
        const reserveUsd = asset.reserves * usdPrice;
        const liabilityUsd = asset.liabilities * usdPrice;
        const ratioPct = Math.round(asset.reserves / asset.liabilities * 1e3) / 10;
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
            status: ratioPct >= 100 ? "SOLVENT" : "UNDERCOLLATERALIZED"
          },
          ...presentOutcome(outcome, onchain)
        };
        setCached(cacheKey, body);
        sendJson(res, 200, body);
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not attest reserve solvency."
          }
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
      let recipient;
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
            headers: { accept: "application/json", "user-agent": "AegisPrimus/1.0" }
          },
          resolves: [
            { keyName: "date", parseType: "json", parsePath: "$.date" },
            { keyName: "rate", parseType: "json", parsePath: `$.rates.${currency}` }
          ],
          conditions: [],
          recipient,
          additionParams: { app: "aegis", module: "ProofEscrow", currency }
        });
        const parsed = JSON.parse(String(outcome.attestation.data ?? "{}"));
        const rate = Number(parsed.rate ?? 0);
        const onchain = encodeVaultCalldata(outcome.attestation, "releaseMilestoneEscrow");
        const body = {
          ok: true,
          module: "ProofEscrow",
          settlement: {
            pair: `USD/${currency}`,
            rate,
            ecbDate: String(parsed.date ?? ""),
            notionalUsd: 1e5,
            settledAmount: Math.round(1e5 * rate * 100) / 100,
            eligibleForRelease: rate > 0
          },
          ...presentOutcome(outcome, onchain)
        };
        setCached(cacheKey, body);
        sendJson(res, 200, body);
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not attest ECB FX settlement."
          }
        });
      }
      return;
    }
    sendJson(res, 404, { error: { code: "not_found", message: "Unknown Aegis API endpoint." } });
  }
  return Object.assign(handle, {
    close: async () => {
      await primus.close();
    }
  });
}

// server/vercel.ts
var apiHandler = null;
function getHandler() {
  if (!apiHandler) {
    apiHandler = createPrimusApiHandler();
  }
  return apiHandler;
}
async function handler(req, res) {
  try {
    await getHandler()(req, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!res.headersSent) {
      const payload = JSON.stringify({ error: { code: "serverless_error", message } });
      res.writeHead(500, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(Buffer.byteLength(payload, "utf8")),
        "cache-control": "no-store"
      });
      res.end(payload);
    }
  }
}
export {
  handler as default
};
