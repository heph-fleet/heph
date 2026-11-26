// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title IAnamnesisAnchor
 * @notice Minimal, append-only anchoring interface for HEPH v1.6 "Anamnesis".
 */
interface IAnamnesisAnchor {
    struct Epoch {
        bytes32 root;
        bytes32 prevRoot;
        uint64 anchoredAt;
        uint32 machineCount;
        uint32 recordCount;
    }

    event EpochAnchored(
        uint64 indexed epoch, bytes32 root, bytes32 prevRoot, uint32 machineCount, uint32 recordCount, bool urgent
    );
    event AnchorerSet(address indexed anchorer, bool allowed);

    function anchor(uint64 epoch, bytes32 root, bytes32 prevRoot, uint32 machineCount, uint32 recordCount, bool urgent)
        external;

    function setAnchorer(address anchorer, bool allowed) external;

    function epochs(uint64 epoch) external view returns (Epoch memory);

    function latestEpoch() external view returns (uint64);

    function verifyMachineLeaf(uint64 epoch, bytes32 machineLeaf, bytes32[] calldata proof) external view returns (bool);
}
