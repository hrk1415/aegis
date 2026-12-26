// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { IPrimusZKTLS, Attestation } from "@primuslabs/zktls-contracts/src/IPrimusZKTLS.sol";

/**
 * @title AegisVerifier
 * @notice Unified on-chain verifier for zkCredit tiers, Proof of Solvency, and Milestone Escrow.
 */
contract AegisVerifier {
    IPrimusZKTLS public immutable primus;

    event CreditTierVerified(address indexed borrower, uint64 timestamp, string attestedData);
    event SolvencyLogged(address indexed auditor, uint64 timestamp, string reserveData);
    event MilestoneReleased(address indexed recipient, uint64 timestamp, string milestoneData);

    constructor(address primusAddress) {
        primus = IPrimusZKTLS(primusAddress);
    }

    function verifyCreditTier(Attestation calldata attestation) external {
        primus.verifyAttestation(attestation);
        emit CreditTierVerified(attestation.recipient, attestation.timestamp, attestation.data);
    }

    function logSolvencyProof(Attestation calldata attestation) external {
        primus.verifyAttestation(attestation);
        emit SolvencyLogged(msg.sender, attestation.timestamp, attestation.data);
    }

    function releaseMilestoneEscrow(Attestation calldata attestation) external {
        primus.verifyAttestation(attestation);
        emit MilestoneReleased(attestation.recipient, attestation.timestamp, attestation.data);
    }
}
