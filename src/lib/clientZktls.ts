import { PrimusZKTLS } from "@primuslabs/zktls-js-sdk";

export interface ClearVaultClientConfig {
  appId: string;
  templateId: string;
  userAddress: string;
  signRequest?: (requestJson: string) => Promise<string>;
}

/**
 * Browser-side Primus zkTLS helper using `@primuslabs/zktls-js-sdk` in MPC-TLS mode.
 * Lets users attest private exchange balances, Stripe revenue, or GitHub sessions
 * directly from their browser without sending credentials to ClearVault's server.
 */
export async function startPrivateClientAttestation(config: ClearVaultClientConfig): Promise<unknown> {
  const primus = new PrimusZKTLS();
  await primus.init(config.appId);
  const request = primus.generateRequestParams(config.templateId, config.userAddress);
  if (typeof request.setAttMode === "function") {
    request.setAttMode({
      algorithmType: "mpctls",
      resultType: "plain",
    });
  }
  const requestJson = request.toJsonString();
  const signedRequest = config.signRequest ? await config.signRequest(requestJson) : requestJson;
  return primus.startAttestation(signedRequest);
}
