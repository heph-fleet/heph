// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {OApp, Origin} from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {PassportState} from "./PassportTypes.sol";

/**
 * @title PassportMirror
 * @notice LayerZero V2 OApp on destination chain (e.g. Arbitrum One, Base) that stores a read-only
 *         mirror of HEPH Machine Passports for local verification by external dApps and merchants.
 * @dev Read-only state. Does not hold custody or enforce fund limits.
 */
contract PassportMirror is OApp {
    using SafeERC20 for IERC20;

    // --- State Variables ---
    mapping(bytes32 => PassportState) private _passports;

    /// @notice Timestamp when a machine's state was last updated on this chain
    mapping(bytes32 => uint64) public lastSyncedAt;

    /// @notice Maximum allowed age of passport data before isActive() returns false (fail-closed)
    uint64 public stalenessLimit;

    // --- Events ---
    event PassportSynced(
        bytes32 indexed machineId,
        uint32 indexed srcEid,
        bytes32 indexed peer,
        uint64 version,
        bool isActive,
        PassportState state
    );
    event StalenessLimitUpdated(uint64 oldLimit, uint64 newLimit);
    event EtherWithdrawn(address indexed recipient, uint256 amount);
    event TokenWithdrawn(address indexed token, address indexed recipient, uint256 amount);

    // --- Errors ---
    error InvalidMachineId();
    error StaleVersion(uint64 incomingVersion, uint64 currentVersion);
    error InvalidRecipient();
    error WithdrawFailed();
    error LimitOutOfRange();

    /**
     * @param _endpoint The local LayerZero EndpointV2 address on destination chain.
     * @param _delegate The delegate capable of configuring the OApp inside EndpointV2 (Safe multisig).
     * @param _stalenessLimit Maximum allowable age of synced passport data (default: 24 hours = 86400s).
     */
    constructor(address _endpoint, address _delegate, uint64 _stalenessLimit)
        OApp(_endpoint, _delegate)
        Ownable(_delegate)
    {
        stalenessLimit = (_stalenessLimit >= 1 hours && _stalenessLimit <= 30 days) ? _stalenessLimit : 24 hours;
    }

    /**
     * @notice Admin function to adjust staleness window if network requirements change.
     */
    function setStalenessLimit(uint64 newLimit) external onlyOwner {
        if (newLimit < 1 hours || newLimit > 30 days) revert LimitOutOfRange();
        uint64 oldLimit = stalenessLimit;
        stalenessLimit = newLimit;
        emit StalenessLimitUpdated(oldLimit, newLimit);
    }

    /**
     * @notice Rescue function to withdraw mistakenly delivered native ether.
     * @param recipient Destination address for withdrawn ether.
     * @param amount Amount in wei to withdraw.
     */
    function withdraw(address payable recipient, uint256 amount) external onlyOwner {
        if (recipient == address(0)) revert InvalidRecipient();
        if (amount > address(this).balance) revert WithdrawFailed();
        (bool success,) = recipient.call{value: amount}("");
        if (!success) revert WithdrawFailed();
        emit EtherWithdrawn(recipient, amount);
    }

    /**
     * @notice Rescue function to recover any accidentally delivered ERC-20 tokens.
     * @param token Address of the ERC-20 token contract.
     * @param recipient Destination address for rescued tokens.
     * @param amount Token amount to withdraw.
     */
    function withdrawToken(address token, address recipient, uint256 amount) external onlyOwner {
        if (token == address(0) || recipient == address(0)) revert InvalidRecipient();
        IERC20(token).safeTransfer(recipient, amount);
        emit TokenWithdrawn(token, recipient, amount);
    }

    /**
     * @dev Accept native ether refunds or deposits.
     */
    receive() external payable {}

    /**
     * @notice Primary read function for external dApps / merchants:
     *         Checks if a machine is registered, not frozen, and whose status is fresh.
     * @param machineId The bytes32 machine identifier.
     * @return bool True if registered, not frozen (machine & fleet), and block.timestamp <= updatedAt + stalenessLimit.
     */
    function isActive(bytes32 machineId) external view returns (bool) {
        return _computeIsActive(_passports[machineId]);
    }

    /**
     * @notice Retrieves the full stored PassportState for a machine.
     */
    function getPassport(bytes32 machineId) external view returns (PassportState memory) {
        return _passports[machineId];
    }

    /**
     * @dev Internal receive handler called by EndpointV2 after peer verification.
     */
    function _lzReceive(
        Origin calldata _origin,
        bytes32,
        /*_guid*/
        bytes calldata _message,
        address,
        /*_executor*/
        bytes calldata /*_extraData*/
    )
        internal
        virtual
        override
    {
        PassportState memory payload = abi.decode(_message, (PassportState));
        bytes32 machineId = payload.machineId;
        if (machineId == bytes32(0)) revert InvalidMachineId();

        PassportState storage current = _passports[machineId];

        // Replay and out-of-order protection: incoming version must strictly exceed current stored version
        if (payload.version <= current.version) {
            revert StaleVersion(payload.version, current.version);
        }

        _passports[machineId] = payload;
        lastSyncedAt[machineId] = uint64(block.timestamp);

        bool active = _computeIsActive(payload);
        emit PassportSynced(machineId, _origin.srcEid, _origin.sender, payload.version, active, payload);
    }

    /**
     * @dev Computes whether a given passport state is active (registered, not frozen, not stale).
     */
    function _computeIsActive(PassportState memory p) internal view returns (bool) {
        if (p.machineId == bytes32(0) || p.operator == address(0) || p.smartAccount == address(0)) {
            return false;
        }
        if (p.machineFrozen || p.fleetFrozen) {
            return false;
        }
        // Fail-closed if data is stale
        if (block.timestamp > p.updatedAt + stalenessLimit) {
            return false;
        }
        return true;
    }
}
