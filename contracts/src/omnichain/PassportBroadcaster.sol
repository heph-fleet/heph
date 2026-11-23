// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {OApp, MessagingFee, MessagingReceipt} from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";
import {Origin} from "@layerzerolabs/oapp-evm/contracts/oapp/OAppReceiver.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IMachineRegistry} from "../interfaces/IMachineRegistry.sol";
import {PassportState} from "./PassportTypes.sol";

/**
 * @title PassportBroadcaster
 * @notice LayerZero V2 OApp on Robinhood Chain that broadcasts HEPH Machine Passport state
 *         to destination chain mirrors (e.g. Arbitrum One, Base).
 * @dev Robinhood Chain is the Single Source of Truth (SSOT). Machine funds, Talos Policy spend limits,
 *      and v4 swap execution remain 100% on Robinhood Chain. Broadcaster only pushes identity & status.
 */
contract PassportBroadcaster is OApp {
    using SafeERC20 for IERC20;
    // --- State Variables ---
    IMachineRegistry public immutable registry;

    /// @notice Monotonically increasing version counter per machine to prevent out-of-order state overwrites
    mapping(bytes32 => uint64) public versionOf;

    /// @notice Timestamp of the most recent cross-chain broadcast for a machine
    mapping(bytes32 => uint64) public lastBroadcastAt;

    // --- Events ---
    event PassportBroadcasted(bytes32 indexed machineId, uint32 indexed dstEid, uint64 version, PassportState state);
    event EtherWithdrawn(address indexed recipient, uint256 amount);
    event TokenWithdrawn(address indexed token, address indexed recipient, uint256 amount);

    // --- Errors ---
    error InvalidMachineId();
    error MachineNotRegistered(bytes32 machineId);
    error InvalidRecipient();
    error WithdrawFailed();

    /**
     * @param _endpoint The LayerZero EndpointV2 address on Robinhood Chain.
     * @param _delegate The delegate capable of configuring the OApp inside EndpointV2 (Safe multisig).
     * @param _registry The HEPH MachineRegistry contract address.
     */
    constructor(address _endpoint, address _delegate, address _registry) OApp(_endpoint, _delegate) Ownable(_delegate) {
        if (_registry == address(0)) revert MachineNotRegistered(bytes32(0));
        registry = IMachineRegistry(_registry);
    }

    /**
     * @notice Broadcast the current Passport state of a machine to a destination chain.
     * @dev Permissionless: keeper or machine operator can trigger and fund cross-chain synchronization.
     * @param machineId The bytes32 machine identifier in MachineRegistry.
     * @param dstEid The destination LayerZero Endpoint ID (e.g. Arbitrum One or Base).
     * @param options Execution options for LayerZero Executor (e.g. gas limit on destination).
     * @return receipt The LayerZero messaging receipt containing guid and nonce.
     */
    function sync(bytes32 machineId, uint32 dstEid, bytes memory options)
        public
        payable
        returns (MessagingReceipt memory receipt)
    {
        if (machineId == bytes32(0)) revert InvalidMachineId();

        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (m.account == address(0)) revert MachineNotRegistered(machineId);

        bool fleetFrozen = registry.fleetFrozenOf(m.operator);
        uint8 tier = uint8(registry.tierOf(machineId));

        uint64 newVersion = versionOf[machineId] + 1;
        versionOf[machineId] = newVersion;
        lastBroadcastAt[machineId] = uint64(block.timestamp);

        PassportState memory state = PassportState({
            machineId: machineId,
            operator: m.operator,
            smartAccount: m.account,
            tier: tier,
            machineFrozen: m.frozen,
            fleetFrozen: fleetFrozen,
            version: newVersion,
            updatedAt: uint64(block.timestamp)
        });

        bytes memory message = abi.encode(state);
        MessagingFee memory fee = MessagingFee(msg.value, 0);

        receipt = _lzSend(dstEid, message, options, fee, payable(msg.sender));

        emit PassportBroadcasted(machineId, dstEid, newVersion, state);
    }

    /**
     * @notice Convenience overload of sync without extra options (uses enforcedOptions configured on Endpoint).
     */
    function sync(bytes32 machineId, uint32 dstEid) external payable returns (MessagingReceipt memory receipt) {
        return sync(machineId, dstEid, "");
    }

    /**
     * @notice Estimate native fee required to broadcast a machine's state.
     */
    function quote(bytes32 machineId, uint32 dstEid, bytes memory options, bool payInLzToken)
        public
        view
        returns (MessagingFee memory fee)
    {
        if (machineId == bytes32(0)) revert InvalidMachineId();

        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (m.account == address(0)) revert MachineNotRegistered(machineId);

        bool fleetFrozen = registry.fleetFrozenOf(m.operator);
        uint8 tier = uint8(registry.tierOf(machineId));

        PassportState memory sampleState = PassportState({
            machineId: machineId,
            operator: m.operator,
            smartAccount: m.account,
            tier: tier,
            machineFrozen: m.frozen,
            fleetFrozen: fleetFrozen,
            version: versionOf[machineId] + 1,
            updatedAt: uint64(block.timestamp)
        });

        bytes memory message = abi.encode(sampleState);
        return _quote(dstEid, message, options, payInLzToken);
    }

    /**
     * @notice Convenience overload of quote with default empty options.
     */
    function quote(bytes32 machineId, uint32 dstEid) external view returns (MessagingFee memory fee) {
        return quote(machineId, dstEid, "", false);
    }

    /**
     * @notice View helper to preview current state snapshot that would be broadcasted.
     */
    function getLatestState(bytes32 machineId) external view returns (PassportState memory) {
        if (machineId == bytes32(0)) revert InvalidMachineId();
        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (m.account == address(0)) revert MachineNotRegistered(machineId);

        return PassportState({
            machineId: machineId,
            operator: m.operator,
            smartAccount: m.account,
            tier: uint8(registry.tierOf(machineId)),
            machineFrozen: m.frozen,
            fleetFrozen: registry.fleetFrozenOf(m.operator),
            version: versionOf[machineId],
            updatedAt: lastBroadcastAt[machineId] > 0 ? lastBroadcastAt[machineId] : uint64(block.timestamp)
        });
    }

    /**
     * @notice Rescue function to withdraw mistakenly delivered native ether.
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
     */
    function withdrawToken(address token, address recipient, uint256 amount) external onlyOwner {
        if (token == address(0) || recipient == address(0)) revert InvalidRecipient();
        IERC20(token).safeTransfer(recipient, amount);
        emit TokenWithdrawn(token, recipient, amount);
    }

    /**
     * @dev Broadcaster is send-only in Phase 1.
     */
    function _lzReceive(
        Origin calldata,
        /*_origin*/
        bytes32,
        /*_guid*/
        bytes calldata,
        /*_message*/
        address,
        /*_executor*/
        bytes calldata /*_extraData*/
    )
        internal
        virtual
        override
    {
        revert("SendOnlyOApp");
    }
}
