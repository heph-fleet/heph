// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

/// @notice What `HireEscrow` reads from the `HireRegistry`.
interface IHireRegistry {
    struct Offer {
        bytes32 providerMachineId;
        bytes32 jobType; // keccak256("data.report"), ...
        uint256 priceUsdg; // 6 decimals
        uint32 maxDurationSec;
        uint8 proofMode; // phase 2.1a: 1 = HASH_MATCH only
        bool active;
    }

    /// @notice Offer data as stored; the provider machine is zero for an offer that does not exist.
    function getOffer(bytes32 offerId) external view returns (Offer memory);

    /// @notice Whether a machine may take part in this phase.
    function allowed(bytes32 machineId) external view returns (bool);

    /// @notice The secp256k1 address whose signature proves a delivery by this provider machine.
    function witnessKeyOf(bytes32 machineId) external view returns (address);

    /// @notice True while the admin has stopped new offers and new hires.
    function paused() external view returns (bool);
}
