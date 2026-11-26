// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";

/**
 * @title SentinelGuardianModule
 * @notice Autonomous watchdog kill-switch module for the HEPH ecosystem.
 *         Operates as an authorized guardian on MachineRegistry.
 *         Guarantees strictly freeze-only behavior: Sentinel keys cannot unfreeze machines,
 *         cannot alter spend policies, cannot change session keys/signers, and have zero fund custody.
 */
contract SentinelGuardianModule is Ownable {
    // --- State Variables ---
    IMachineRegistry public immutable registry;

    /// @notice Authorized Sentinel trigger addresses
    mapping(address => bool) public isSentinel;

    /// @notice Per-machine Sentinel guarding toggle (configured by machine operator)
    mapping(bytes32 => bool) public isSentinelGuarded;

    /// @notice Fleet-wide Sentinel guarding toggle (configured by operator)
    mapping(address => bool) public isFleetGuarded;

    // --- Events ---
    event SentinelAuthorized(address indexed sentinel, bool authorized);
    event SentinelGuardedUpdated(bytes32 indexed machineId, address indexed operator, bool enabled);
    event SentinelFleetGuardedUpdated(address indexed operator, bool enabled);
    event SentinelMachineFrozen(
        bytes32 indexed machineId, address indexed triggeredBy, bytes32 indexed reasonCode, uint64 timestamp
    );
    event SentinelFleetFrozen(
        address indexed operator, address indexed triggeredBy, bytes32 indexed reasonCode, uint64 timestamp
    );

    // --- Custom Errors ---
    error ZeroAddress();
    error NotSentinel();
    error NotMachineOperator();
    error SentinelNotGuarded(bytes32 machineId);
    error SentinelNotGuardedForFleet(address operator);
    error MachineNotFound();
    error NotAuthorizedOnRegistry(address operator);

    // --- Modifiers ---
    modifier onlySentinel() {
        if (!isSentinel[msg.sender] && msg.sender != owner()) revert NotSentinel();
        _;
    }

    constructor(address _registry, address _initialOwner, address _initialSentinel) Ownable(_initialOwner) {
        if (_registry == address(0) || _initialOwner == address(0)) revert ZeroAddress();
        registry = IMachineRegistry(_registry);
        if (_initialSentinel != address(0)) {
            isSentinel[_initialSentinel] = true;
            emit SentinelAuthorized(_initialSentinel, true);
        }
    }

    // --- Admin Configuration ---

    function setSentinel(address sentinel, bool authorized) external onlyOwner {
        if (sentinel == address(0)) revert ZeroAddress();
        isSentinel[sentinel] = authorized;
        emit SentinelAuthorized(sentinel, authorized);
    }

    // --- Operator Opt-In / Configuration ---

    function setMachineGuarded(bytes32 machineId, bool enabled) external {
        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (m.account == address(0)) revert MachineNotFound();
        if (m.operator != msg.sender) revert NotMachineOperator();

        isSentinelGuarded[machineId] = enabled;
        emit SentinelGuardedUpdated(machineId, msg.sender, enabled);
    }

    function setFleetGuarded(bool enabled) external {
        isFleetGuarded[msg.sender] = enabled;
        emit SentinelFleetGuardedUpdated(msg.sender, enabled);
    }

    // --- Sentinel Trigger Operations (Freeze-Only) ---

    /**
     * @notice Freezes a machine upon detecting suspicious activity.
     * @dev Idempotent: will not revert if the machine is already frozen on the registry.
     * @param machineId The unique identifier of the machine to freeze.
     * @param reasonCode The deterministic rule violation code (e.g. bytes32("RATE_SPIKE")).
     */
    function freezeMachine(bytes32 machineId, bytes32 reasonCode) external onlySentinel {
        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (m.account == address(0)) revert MachineNotFound();

        bool guarded = isSentinelGuarded[machineId] || isFleetGuarded[m.operator];
        if (!guarded) revert SentinelNotGuarded(machineId);

        if (registry.guardianOf(m.operator) != address(this)) {
            revert NotAuthorizedOnRegistry(m.operator);
        }

        if (!registry.isFrozen(machineId)) {
            registry.freezeMachine(machineId);
        }

        // forge-lint: disable-next-line(unsafe-typecast)
        emit SentinelMachineFrozen(machineId, msg.sender, reasonCode, uint64(block.timestamp));
    }

    /**
     * @notice Freezes an entire operator fleet upon detecting systemic risk.
     * @param operator The fleet operator whose machines should be frozen.
     * @param reasonCode The violation code triggering the fleet freeze.
     */
    function freezeFleet(address operator, bytes32 reasonCode) external onlySentinel {
        if (operator == address(0)) revert ZeroAddress();
        if (!isFleetGuarded[operator]) revert SentinelNotGuardedForFleet(operator);

        if (registry.guardianOf(operator) != address(this)) {
            revert NotAuthorizedOnRegistry(operator);
        }

        if (!registry.fleetFrozenOf(operator)) {
            registry.freezeFleet(operator);
        }

        // forge-lint: disable-next-line(unsafe-typecast)
        emit SentinelFleetFrozen(operator, msg.sender, reasonCode, uint64(block.timestamp));
    }

    /**
     * @notice Batch freeze multiple machines in a single transaction.
     * @dev Fault-tolerant: errors on individual unlinked or invalid machines will not revert the entire batch.
     * @param machineIds Array of machine IDs to freeze.
     * @param reasonCode Reason code applicable to the batch.
     */
    function freezeBatch(bytes32[] calldata machineIds, bytes32 reasonCode) external onlySentinel {
        uint256 len = machineIds.length;
        for (uint256 i = 0; i < len; ++i) {
            bytes32 machineId = machineIds[i];
            try registry.getMachine(machineId) returns (IMachineRegistry.Machine memory m) {
                if (m.account != address(0) && (isSentinelGuarded[machineId] || isFleetGuarded[m.operator])) {
                    if (!registry.isFrozen(machineId)) {
                        try registry.freezeMachine(machineId) {
                            // forge-lint: disable-next-line(unsafe-typecast)
                            emit SentinelMachineFrozen(machineId, msg.sender, reasonCode, uint64(block.timestamp));
                        } catch {
                            // Skip if registry rejects this specific machine (e.g. guardian not configured)
                        }
                    }
                }
            } catch {
                // Skip if machine not found or lookup reverts
                continue;
            }
        }
    }
}
