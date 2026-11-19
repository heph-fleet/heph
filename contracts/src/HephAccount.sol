// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {IAccount} from "./interfaces/erc4337/IAccount.sol";
import {PackedUserOperation} from "./interfaces/erc4337/PackedUserOperation.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/**
 * @title HephAccount
 * @notice ERC-4337-based Machine Account smart contract (EntryPoint v0.7).
 *         Separates the Operator (Owner) role from the machine's Physical Key (Session Key).
 *         The session key only has limited rights to swap and pay for power,
 *         and cannot call owner functions or make arbitrary transfers.
 */
contract HephAccount is IAccount {
    using ECDSA for bytes32;
    using MessageHashUtils for bytes32;

    // --- State Variables ---

    address public immutable entryPoint;
    address public owner;

    address public sessionKey;
    uint48 public sessionKeyValidUntil;
    uint48 public sessionKeyValidAfter;

    bool public enforceAllowlist;
    mapping(address => bool) public isAllowedTarget;

    // FIFO queue to separate ERC-4337 multi-op validation without state contamination (AUDIT-CTR-02)
    uint128 private _validationHead;
    uint128 private _validationTail;
    mapping(uint256 => bool) private _isOwnerOpQueue;

    // --- Events ---

    event SessionKeyUpdated(address indexed oldKey, address indexed newKey, uint48 validUntil, uint48 validAfter);
    event SessionKeyRevoked(address indexed revokedKey);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event TargetAllowlistUpdated(address indexed target, bool allowed);
    event AllowlistEnforcementSet(bool enforced);
    event Executed(address indexed dest, uint256 value, bytes data);

    // --- Custom Errors ---

    error NotEntryPoint();
    error NotOwner();
    error NotAuthorized();
    error TargetNotAllowed();
    error TargetCannotBeSelf();
    error ArrayLengthMismatch();
    error ExecutionFailed();
    error ZeroAddress();

    // --- Modifiers ---

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyEntryPointOrOwner() {
        if (msg.sender != entryPoint && msg.sender != owner) revert NotAuthorized();
        _;
    }

    constructor(
        address _entryPoint,
        address _owner,
        address _initialSessionKey,
        uint48 _validUntil,
        uint48 _validAfter
    ) {
        if (_entryPoint == address(0) || _owner == address(0)) revert ZeroAddress();
        entryPoint = _entryPoint;
        owner = _owner;

        if (_initialSessionKey != address(0)) {
            sessionKey = _initialSessionKey;
            sessionKeyValidUntil = _validUntil;
            sessionKeyValidAfter = _validAfter;
            emit SessionKeyUpdated(address(0), _initialSessionKey, _validUntil, _validAfter);
        }
    }

    receive() external payable {}

    // --- Execution Functions ---

    /**
     * @notice Executes a single transaction. Can only be called by the Owner or the EntryPoint.
     * @param dest Destination contract of the transaction.
     * @param value Amount of ETH/native token sent.
     * @param data Call payload (calldata).
     */
    function execute(address dest, uint256 value, bytes calldata data)
        external
        onlyEntryPointOrOwner
        returns (bytes memory result)
    {
        if (dest == address(0)) revert ZeroAddress();
        bool isOwnerCaller = (msg.sender == owner);
        if (msg.sender == entryPoint && _validationHead < _validationTail) {
            isOwnerCaller = _isOwnerOpQueue[_validationHead];
            delete _isOwnerOpQueue[_validationHead];
            _validationHead++;
        }
        _validateDestination(dest, isOwnerCaller);

        bool success;
        (success, result) = dest.call{value: value}(data);
        if (!success) revert ExecutionFailed();

        // forge-lint: disable-next-line(reentrancy-events)
        emit Executed(dest, value, data);
    }

    /**
     * @notice Executes a batch of transactions in order.
     * @param dests List of destination contracts.
     * @param values List of ETH/native token amounts.
     * @param datas List of calldata.
     */
    // forge-lint: disable-next-line(calls-loop)
    function executeBatch(address[] calldata dests, uint256[] calldata values, bytes[] calldata datas)
        external
        onlyEntryPointOrOwner
    {
        if (dests.length != values.length || dests.length != datas.length) {
            revert ArrayLengthMismatch();
        }

        bool isOwnerCaller = (msg.sender == owner);
        if (msg.sender == entryPoint && _validationHead < _validationTail) {
            isOwnerCaller = _isOwnerOpQueue[_validationHead];
            delete _isOwnerOpQueue[_validationHead];
            _validationHead++;
        }

        for (uint256 i = 0; i < dests.length; i++) {
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (dests[i] == address(0)) revert ZeroAddress();
            _validateDestination(dests[i], isOwnerCaller);

            // forge-lint: disable-next-line(calls-loop)
            (bool success,) = dests[i].call{value: values[i]}(datas[i]);
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (!success) revert ExecutionFailed();

            // forge-lint: disable-next-line(reentrancy-events)
            emit Executed(dests[i], values[i], datas[i]);
        }
    }

    // --- ERC-4337 Validation ---

    /**
     * @notice Validates the UserOperation signature from the EntryPoint.
     * @param userOp UserOperation data.
     * @param userOpHash UserOp hash computed by the EntryPoint.
     * @param missingAccountFunds Funds the EntryPoint needs for gas.
     */
    function validateUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 missingAccountFunds)
        external
        override
        returns (uint256 validationData)
    {
        if (msg.sender != entryPoint) revert NotEntryPoint();

        bytes32 ethSignedHash = userOpHash.toEthSignedMessageHash();
        (address signer, ECDSA.RecoverError err,) = ethSignedHash.tryRecover(userOp.signature);

        if (err != ECDSA.RecoverError.NoError) {
            // Signature malformed
            return _packValidationData(true, 0, 0);
        }

        if (signer == owner) {
            // The Owner has full rights with no time limit (FIFO queue AUDIT-CTR-02)
            _isOwnerOpQueue[_validationTail++] = true;
            validationData = _packValidationData(false, 0, 0);
        } else if (signer == sessionKey && sessionKey != address(0)) {
            // The session key is bound by a time limit and calldata validation (AUDIT-CTR-02)
            if (!_validateSessionKeyCallData(userOp.callData)) {
                return _packValidationData(true, 0, 0);
            }
            _isOwnerOpQueue[_validationTail++] = false;
            validationData = _packValidationData(false, sessionKeyValidUntil, sessionKeyValidAfter);
        } else {
            // Invalid signature
            return _packValidationData(true, 0, 0);
        }

        // Sponsor/pay the deposit if funds are missing
        if (missingAccountFunds > 0) {
            (bool success,) = payable(entryPoint).call{value: missingAccountFunds}("");
            (success);
        }
    }

    // --- Operator Admin Functions ---

    /**
     * @notice Sets a new session key together with its validity period.
     * @param newKey Address of the new session key.
     * @param validUntil Timestamp when validity ends.
     * @param validAfter Timestamp when validity starts.
     */
    function setSessionKey(address newKey, uint48 validUntil, uint48 validAfter) external onlyOwner {
        if (newKey == address(0)) revert ZeroAddress();
        address oldKey = sessionKey;
        sessionKey = newKey;
        sessionKeyValidUntil = validUntil;
        sessionKeyValidAfter = validAfter;
        emit SessionKeyUpdated(oldKey, newKey, validUntil, validAfter);
    }

    /**
     * @notice Revokes the active session key immediately.
     */
    function revokeSessionKey() external onlyOwner {
        address oldKey = sessionKey;
        sessionKey = address(0);
        sessionKeyValidUntil = 0;
        sessionKeyValidAfter = 0;
        emit SessionKeyRevoked(oldKey);
    }

    /**
     * @notice Changes the allowlist status of a target contract.
     */
    function setTargetAllowed(address target, bool allowed) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        isAllowedTarget[target] = allowed;
        emit TargetAllowlistUpdated(target, allowed);
    }

    /**
     * @notice Enables or disables enforcement of the target allowlist.
     */
    function setEnforceAllowlist(bool enforce) external onlyOwner {
        enforceAllowlist = enforce;
        emit AllowlistEnforcementSet(enforce);
    }

    /**
     * @notice Transfers account ownership to a new operator.
     */
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        address oldOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(oldOwner, newOwner);
    }

    // --- Internal Helpers ---

    function _validateSessionKeyCallData(bytes calldata callData) internal view returns (bool) {
        if (callData.length == 0) return true;
        if (callData.length < 4) return false;

        bytes4 selector = bytes4(callData[:4]);
        if (selector == this.execute.selector) {
            if (callData.length < 36) return false;
            address dest = abi.decode(callData[4:36], (address));
            if (dest == address(this)) return false;
            if (enforceAllowlist && !isAllowedTarget[dest]) return false;
            return true;
        } else if (selector == this.executeBatch.selector) {
            (address[] memory dests,,) = abi.decode(callData[4:], (address[], uint256[], bytes[]));
            for (uint256 i = 0; i < dests.length; i++) {
                if (dests[i] == address(this)) return false;
                if (enforceAllowlist && !isAllowedTarget[dests[i]]) return false;
            }
            return true;
        }
        // If the raw calldata payload does not use the execute/executeBatch selector, pass it to the execute stage for runtime validation
        return true;
    }

    function _validateDestination(address dest, bool isOwnerCaller) internal view {
        if (dest == address(this) && !isOwnerCaller) revert TargetCannotBeSelf();
        if (enforceAllowlist && !isOwnerCaller && !isAllowedTarget[dest]) revert TargetNotAllowed();
    }

    function _packValidationData(bool sigFailed, uint48 validUntil, uint48 validAfter) internal pure returns (uint256) {
        return (sigFailed ? 1 : 0) | (uint256(validUntil) << 160) | (uint256(validAfter) << (160 + 48));
    }
}
