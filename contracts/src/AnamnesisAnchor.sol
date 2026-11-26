// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {IAnamnesisAnchor} from "./interfaces/IAnamnesisAnchor.sol";

/**
 * @title AnamnesisAnchor
 * @notice Non-upgradeable, append-only epoch Merkle root anchor for HEPH v1.6 ("Anamnesis").
 *         Stores tamper-evident history commitments on Robinhood Chain.
 *         Guarantees strictly append-only semantics: no edit, delete, pause, or fund custody functions.
 */
contract AnamnesisAnchor is IAnamnesisAnchor {
    address public immutable owner;
    mapping(address => bool) public isAnchorer;
    mapping(uint64 => Epoch) private _epochs;
    uint64 public override latestEpoch;

    error ZeroAddress();
    error NotOwner();
    error NotAnchorer();
    error ZeroRoot();
    error ZeroCounts();
    error EpochExists(uint64 epoch);
    error EpochNotIncreasing(uint64 latest, uint64 requested);
    error BadPrevRoot(bytes32 expected, bytes32 actual);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAnchorer() {
        if (!isAnchorer[msg.sender]) revert NotAnchorer();
        _;
    }

    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
    }

    /**
     * @notice Authorizes or revokes an anchorer signer address. Callable only by owner (Safe Multisig).
     */
    function setAnchorer(address anchorer, bool allowed) external override onlyOwner {
        if (anchorer == address(0)) revert ZeroAddress();
        isAnchorer[anchorer] = allowed;
        emit AnchorerSet(anchorer, allowed);
    }

    /**
     * @notice Commits a monotonically increasing epoch Merkle root linked to the previous epoch root.
     * @dev Empty epochs can be skipped, existing epochs cannot be overwritten, and `prevRoot` must match.
     */
    function anchor(uint64 epoch, bytes32 root, bytes32 prevRoot, uint32 machineCount, uint32 recordCount, bool urgent)
        external
        override
        onlyAnchorer
    {
        if (root == bytes32(0)) revert ZeroRoot();
        if (machineCount == 0 || recordCount == 0) revert ZeroCounts();
        if (_epochs[epoch].root != bytes32(0)) revert EpochExists(epoch);
        if (epoch == 0) revert EpochNotIncreasing(latestEpoch, epoch);

        uint64 currentLatest = latestEpoch;
        if (currentLatest == 0) {
            if (prevRoot != bytes32(0)) revert BadPrevRoot(bytes32(0), prevRoot);
        } else {
            if (epoch <= currentLatest) revert EpochNotIncreasing(currentLatest, epoch);
            bytes32 expectedPrev = _epochs[currentLatest].root;
            if (prevRoot != expectedPrev) revert BadPrevRoot(expectedPrev, prevRoot);
        }

        _epochs[epoch] = Epoch({
            root: root,
            prevRoot: prevRoot,
            // forge-lint: disable-next-line(unsafe-typecast)
            anchoredAt: uint64(block.timestamp),
            machineCount: machineCount,
            recordCount: recordCount
        });

        latestEpoch = epoch;
        emit EpochAnchored(epoch, root, prevRoot, machineCount, recordCount, urgent);
    }

    /**
     * @notice Returns the stored Epoch metadata struct for a given epoch index.
     */
    function epochs(uint64 epoch) external view override returns (Epoch memory) {
        return _epochs[epoch];
    }

    /**
     * @notice Verifies a per-machine leaf against the anchored epoch Merkle root.
     */
    function verifyMachineLeaf(uint64 epoch, bytes32 machineLeaf, bytes32[] calldata proof)
        external
        view
        override
        returns (bool)
    {
        bytes32 epochRoot = _epochs[epoch].root;
        if (epochRoot == bytes32(0)) return false;
        return MerkleProof.verify(proof, epochRoot, machineLeaf);
    }
}
