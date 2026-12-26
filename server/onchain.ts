import { utils } from "ethers";
import type { AttestOutcome } from "./primus";

type PrimusAttestation = AttestOutcome["attestation"];

export const CLEAR_VAULT_VERIFIER_ABI = [
  "function verifyCreditTier((address recipient,(string url,string header,string method,string body) request,(string keyName,string parseType,string parsePath)[] reponseResolve,string data,string attConditions,uint64 timestamp,string additionParams,(address attestorAddr,string url)[] attestors,bytes[] signatures) attestation) external",
  "function logSolvencyProof((address recipient,(string url,string header,string method,string body) request,(string keyName,string parseType,string parsePath)[] reponseResolve,string data,string attConditions,uint64 timestamp,string additionParams,(address attestorAddr,string url)[] attestors,bytes[] signatures) attestation) external",
  "function releaseMilestoneEscrow((address recipient,(string url,string header,string method,string body) request,(string keyName,string parseType,string parsePath)[] reponseResolve,string data,string attConditions,uint64 timestamp,string additionParams,(address attestorAddr,string url)[] attestors,bytes[] signatures) attestation) external",
];

const vaultInterface = new utils.Interface(CLEAR_VAULT_VERIFIER_ABI);

export type VaultFunction = "verifyCreditTier" | "logSolvencyProof" | "releaseMilestoneEscrow";

export interface VaultCalldataPayload {
  contractName: string;
  contractSource: string;
  targetInterface: string;
  functionName: VaultFunction;
  calldata: string;
}

export function encodeVaultCalldata(
  attestation: PrimusAttestation,
  functionName: VaultFunction,
): VaultCalldataPayload {
  const tuple = {
    recipient: utils.getAddress(attestation.recipient),
    request: {
      url: attestation.request.url,
      header: attestation.request.header,
      method: attestation.request.method,
      body: attestation.request.body,
    },
    reponseResolve: attestation.reponseResolve.map((r) => ({
      keyName: r.keyName,
      parseType: r.parseType,
      parsePath: r.parsePath,
    })),
    data: attestation.data,
    attConditions: attestation.attConditions,
    timestamp: attestation.timestamp,
    additionParams: attestation.additionParams,
    attestors: (attestation.attestors ?? []).map((a) => ({
      attestorAddr: utils.getAddress(a.attestorAddr),
      url: a.url,
    })),
    signatures: attestation.signatures,
  };

  return {
    contractName: "AegisVerifier",
    contractSource: "contracts/AegisVerifier.sol",
    targetInterface: "@primuslabs/zktls-contracts/src/IPrimusZKTLS.sol",
    functionName,
    calldata: vaultInterface.encodeFunctionData(functionName, [tuple]),
  };
}
