// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {IAccount} from "./interfaces/erc4337/IAccount.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";
import {PackedUserOperation} from "./interfaces/erc4337/PackedUserOperation.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @notice The parts of the Machine Registry the account reads.
interface IMachineStatusV3 {
    function machineIdOf(address account) external view returns (bytes32);
    function isFrozen(bytes32 machineId) external view returns (bool);
    function getMachine(bytes32 machineId) external view returns (IMachineRegistry.Machine memory);
}

/**
 * @title HephAccountV3
 * @notice ERC-4337 (EntryPoint v0.7) machine account that can pay several vendors, each within its
 *         own limits.
 *
 *         The owner (operator) has full control. The session key held by the machine can do one
 *         thing only: `pay` USDG to an address of a vendor the owner enabled, up to that vendor's
 *         per-payment and daily limits and the account's daily limit, through the paymaster, while
 *         the machine is registered and not frozen. It cannot call anything else, approve a
 *         spender, or sign messages for the account. The gas its operations may be charged is
 *         limited by a budget the owner sets.
 *
 *         The recipient and the per-payment limit are refused already at validation. The daily
 *         limits and the freeze are refused at execution, because validation may not read the
 *         registry or the clock.
 *
 *         Everything starts closed: no vendor and zero limits.
 */
contract HephAccountV3 is IAccount, IERC1271, EIP712 {
    using SafeERC20 for IERC20;

    struct VendorLimits {
        uint256 perPayment;
        uint256 daily;
    }

    uint256 public constant MAX_SESSION_DURATION = 30 days;
    /// @dev A signature for ERC-1271 covers the message hash wrapped for this account.
    bytes32 public constant MESSAGE_TYPEHASH = keccak256("HephMessage(bytes32 hash)");

    uint256 private constant SIG_VALIDATION_FAILED = 1;
    bytes4 private constant ERC1271_INVALID = 0xffffffff;
    /// @dev Selector plus two words.
    uint256 private constant PAY_CALLDATA_LENGTH = 68;
    /// @dev Paymaster address, verification gas limit, and post-operation gas limit.
    uint256 private constant PAYMASTER_DATA_LENGTH = 52;

    address public immutable entryPoint;
    IMachineStatusV3 public immutable registry;
    IERC20 public immutable usdg;
    /// @notice Session-key operations must use this paymaster, which also refuses frozen machines.
    address public immutable paymaster;

    address public owner;

    address public sessionKey;
    uint48 public sessionKeyValidUntil;
    uint48 public sessionKeyValidAfter;

    /// @notice The most `pay` may move per UTC day, over all vendors together.
    uint256 public dailyLimit;
    /// @notice The sum of all vendors' daily limits. It never exceeds `dailyLimit`.
    uint256 public allocatedDaily;
    /**
     * @notice Wei of gas that session-key operations may still be charged. Each operation takes
     *         its largest possible cost (all gas limits at `maxFeePerGas`), whatever it ends up
     *         using, so a stolen session key cannot cost more than what is left here.
     */
    uint256 public sessionGasBudget;
    mapping(bytes32 vendorId => VendorLimits) public vendorLimits;
    /// @notice The vendor a recipient address belongs to; zero when it may not be paid.
    mapping(address recipient => bytes32 vendorId) public vendorOf;
    /// @notice USDG paid with `pay` per UTC day (`block.timestamp / 1 days`).
    mapping(uint256 day => uint256 amount) public paidOnDay;
    mapping(bytes32 vendorId => mapping(uint256 day => uint256 amount)) public vendorPaidOnDay;

    event SessionKeyUpdated(address indexed oldKey, address indexed newKey, uint48 validUntil, uint48 validAfter);
    event SessionKeyRevoked(address indexed revokedKey);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event DailyLimitUpdated(uint256 daily);
    event VendorUpdated(bytes32 indexed vendorId, uint256 perPayment, uint256 daily);
    event VendorRecipientUpdated(bytes32 indexed vendorId, address indexed recipient, bool allowed);
    event SessionGasBudgetUpdated(uint256 amount);
    event Paid(address indexed recipient, uint256 amount, uint256 indexed day, uint256 paidToday);
    event VendorPaid(
        bytes32 indexed vendorId, address indexed recipient, uint256 amount, uint256 indexed day, uint256 vendorToday
    );
    event Executed(address indexed dest, uint256 value, bytes data);

    error NotEntryPoint();
    error NotOwner();
    error NotAuthorized();
    error ZeroAddress();
    error ArrayLengthMismatch();
    error InvalidSessionKey();
    error InvalidSessionPeriod();
    error InvalidVendor();
    error InvalidRecipient();
    error InvalidLimits();
    error RecipientTaken(address recipient, bytes32 vendorId);
    error AllocationExceedsDailyLimit(uint256 allocated, uint256 daily);
    error SessionKeyCanOnlyPay();
    error PaymasterRequired();
    error GasBudgetExceeded(uint256 cost, uint256 budget);
    error RecipientNotAllowed(address recipient);
    error AmountOutsideLimit(uint256 amount, uint256 limit);
    error DailyLimitExceeded(uint256 paidToday, uint256 amount, uint256 limit);
    error VendorDailyLimitExceeded(bytes32 vendorId, uint256 paidToday, uint256 amount, uint256 limit);
    error MachineNotRegistered();
    error RegisteredByAnother(address operator);
    error MachineFrozen();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyEntryPoint() {
        if (msg.sender != entryPoint) revert NotEntryPoint();
        _;
    }

    modifier onlyEntryPointOrOwner() {
        if (msg.sender != entryPoint && msg.sender != owner) revert NotAuthorized();
        _;
    }

    constructor(
        address _entryPoint,
        address _registry,
        address _usdg,
        address _paymaster,
        address _owner,
        address _sessionKey,
        uint48 _validUntil,
        uint48 _validAfter
    ) EIP712("HephAccount", "3") {
        if (
            _entryPoint == address(0) || _registry == address(0) || _usdg == address(0) || _paymaster == address(0)
                || _owner == address(0)
        ) revert ZeroAddress();
        entryPoint = _entryPoint;
        registry = IMachineStatusV3(_registry);
        usdg = IERC20(_usdg);
        paymaster = _paymaster;
        owner = _owner;
        if (_sessionKey != address(0)) _setSessionKey(_sessionKey, _validUntil, _validAfter);
    }

    receive() external payable {}

    // --- Machine payments ---

    /**
     * @notice Pays USDG within the limits. The only function the session key can reach.
     * @dev Only the EntryPoint may call it, after `validateUserOp`. The checks repeat here
     *      because the owner may have changed the settings in an earlier operation of the bundle.
     */
    function pay(address recipient, uint256 amount) external onlyEntryPoint {
        bytes32 vendorId = _checkPayment(recipient, amount);

        bytes32 machineId = registry.machineIdOf(address(this));
        if (machineId == bytes32(0)) revert MachineNotRegistered();
        // Anyone can register any address, so only the owner's own registration counts.
        address operator = registry.getMachine(machineId).operator;
        if (operator != owner) revert RegisteredByAnother(operator);
        if (registry.isFrozen(machineId)) revert MachineFrozen();

        // forge-lint: disable-next-line(block-timestamp)
        uint256 day = block.timestamp / 1 days;
        uint256 paidToday = paidOnDay[day] + amount;
        if (paidToday > dailyLimit) revert DailyLimitExceeded(paidToday - amount, amount, dailyLimit);
        uint256 vendorToday = vendorPaidOnDay[vendorId][day] + amount;
        uint256 vendorDaily = vendorLimits[vendorId].daily;
        if (vendorToday > vendorDaily) {
            revert VendorDailyLimitExceeded(vendorId, vendorToday - amount, amount, vendorDaily);
        }
        paidOnDay[day] = paidToday;
        vendorPaidOnDay[vendorId][day] = vendorToday;

        emit Paid(recipient, amount, day, paidToday);
        emit VendorPaid(vendorId, recipient, amount, day, vendorToday);
        usdg.safeTransfer(recipient, amount);
    }

    // --- ERC-4337 validation ---

    /**
     * @notice The owner may sign any operation. The session key may sign only a `pay` to an
     *         enabled vendor within its per-payment limit that uses the paymaster.
     * @dev The EntryPoint executes exactly the call data validated here, so a call other than
     *      `pay` that reaches this account through the EntryPoint was signed by the owner.
     */
    function validateUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 missingAccountFunds)
        external
        override
        onlyEntryPoint
        returns (uint256 validationData)
    {
        (address signer, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(MessageHashUtils.toEthSignedMessageHash(userOpHash), userOp.signature);
        if (err != ECDSA.RecoverError.NoError) return SIG_VALIDATION_FAILED;

        if (signer != owner) {
            if (sessionKey == address(0) || signer != sessionKey) return SIG_VALIDATION_FAILED;
            _checkSessionOperation(userOp);
            _reserveGas(userOp);
            validationData = (uint256(sessionKeyValidUntil) << 160) | (uint256(sessionKeyValidAfter) << 208);
        }

        // Session operations use the paymaster, so nothing is ever missing for them.
        if (missingAccountFunds > 0) {
            (bool success,) = payable(entryPoint).call{value: missingAccountFunds}("");
            (success); // The EntryPoint verifies the deposit itself.
        }
    }

    // --- ERC-1271 ---

    /**
     * @notice Lets the owner sign in somewhere as this account. The session key cannot.
     * @dev The owner signs EIP-712 `HephMessage(hash)` with this account as the verifying
     *      contract, so a signature cannot be replayed on another account of the same owner and a
     *      plain wallet signature (such as a token permit) is never accepted.
     */
    function isValidSignature(bytes32 hash, bytes calldata signature) external view override returns (bytes4) {
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(messageDigest(hash), signature);
        return
            err == ECDSA.RecoverError.NoError && signer == owner ? IERC1271.isValidSignature.selector : ERC1271_INVALID;
    }

    /// @notice The digest the owner signs so that `isValidSignature(hash, …)` accepts it.
    function messageDigest(bytes32 hash) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(MESSAGE_TYPEHASH, hash)));
    }

    // --- Owner ---

    /// @notice Full control for the owner, directly or through an owner-signed operation.
    function execute(address dest, uint256 value, bytes calldata data)
        external
        onlyEntryPointOrOwner
        returns (bytes memory)
    {
        return _call(dest, value, data);
    }

    function executeBatch(address[] calldata dests, uint256[] calldata values, bytes[] calldata datas)
        external
        onlyEntryPointOrOwner
    {
        if (dests.length != values.length || dests.length != datas.length) revert ArrayLengthMismatch();
        for (uint256 i = 0; i < dests.length; i++) {
            // forge-lint: disable-next-line(calls-loop)
            _call(dests[i], values[i], datas[i]);
        }
    }

    /// @notice Sets the account's daily total. It cannot go below what vendors are allocated.
    function setDailyLimit(uint256 daily) external onlyOwner {
        if (daily < allocatedDaily) revert AllocationExceedsDailyLimit(allocatedDaily, daily);
        dailyLimit = daily;
        emit DailyLimitUpdated(daily);
    }

    /**
     * @notice Sets a vendor's limits. Zero for both disables the vendor; its addresses stay
     *         listed and what it was paid today still counts when it is enabled again.
     */
    function setVendor(bytes32 vendorId, uint256 perPayment, uint256 daily) external onlyOwner {
        if (vendorId == bytes32(0)) revert InvalidVendor();
        if (perPayment > daily || (perPayment == 0) != (daily == 0)) revert InvalidLimits();
        uint256 allocated = allocatedDaily - vendorLimits[vendorId].daily + daily;
        if (allocated > dailyLimit) revert AllocationExceedsDailyLimit(allocated, dailyLimit);
        allocatedDaily = allocated;
        vendorLimits[vendorId] = VendorLimits(perPayment, daily);
        emit VendorUpdated(vendorId, perPayment, daily);
    }

    /// @notice Adds or removes an address of a vendor. An address belongs to one vendor only.
    function setVendorRecipient(bytes32 vendorId, address recipient, bool allowed) external onlyOwner {
        if (vendorId == bytes32(0)) revert InvalidVendor();
        if (recipient == address(0) || recipient == address(this) || recipient == address(usdg)) {
            revert InvalidRecipient();
        }
        bytes32 current = vendorOf[recipient];
        if (current != bytes32(0) && current != vendorId) revert RecipientTaken(recipient, current);
        // Removing an address that is not listed would only record a change that did not happen.
        if (!allowed && current == bytes32(0)) revert InvalidRecipient();
        vendorOf[recipient] = allowed ? vendorId : bytes32(0);
        emit VendorRecipientUpdated(vendorId, recipient, allowed);
    }

    /// @notice Sets what is left for session-key gas, in wei. Zero stops the session key.
    function setSessionGasBudget(uint256 amount) external onlyOwner {
        sessionGasBudget = amount;
        emit SessionGasBudgetUpdated(amount);
    }

    function setSessionKey(address newKey, uint48 validUntil, uint48 validAfter) external onlyOwner {
        if (newKey == address(0)) revert ZeroAddress();
        _setSessionKey(newKey, validUntil, validAfter);
    }

    function revokeSessionKey() external onlyOwner {
        _revokeSessionKey();
    }

    /// @notice Hands the account to a new owner. The session key stops working.
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        _revokeSessionKey();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // --- Internal ---

    function _checkSessionOperation(PackedUserOperation calldata userOp) private view {
        bytes calldata callData = userOp.callData;
        if (callData.length != PAY_CALLDATA_LENGTH || bytes4(callData[:4]) != this.pay.selector) {
            revert SessionKeyCanOnlyPay();
        }
        if (
            userOp.paymasterAndData.length < PAYMASTER_DATA_LENGTH
                || address(bytes20(userOp.paymasterAndData[:20])) != paymaster
        ) {
            revert PaymasterRequired();
        }
        (address recipient, uint256 amount) = abi.decode(callData[4:], (address, uint256));
        _checkPayment(recipient, amount);
    }

    /**
     * @dev Takes the operation's largest possible cost from the budget, computed as the
     *      EntryPoint v0.7 does. It stays taken when the payment later fails, because the gas is
     *      charged then too. Only the account's own storage is used, as validation requires.
     */
    function _reserveGas(PackedUserOperation calldata userOp) private {
        bytes calldata sponsor = userOp.paymasterAndData;
        uint256 gas = uint256(uint128(bytes16(userOp.accountGasLimits)))
            + uint256(uint128(uint256(userOp.accountGasLimits))) + uint256(uint128(bytes16(sponsor[20:36])))
            + uint256(uint128(bytes16(sponsor[36:52]))) + userOp.preVerificationGas;
        uint256 cost = gas * uint256(uint128(uint256(userOp.gasFees)));
        if (cost > sessionGasBudget) revert GasBudgetExceeded(cost, sessionGasBudget);
        sessionGasBudget -= cost;
    }

    /// @dev A disabled vendor has a zero limit, so every amount is outside it.
    function _checkPayment(address recipient, uint256 amount) private view returns (bytes32 vendorId) {
        vendorId = vendorOf[recipient];
        if (vendorId == bytes32(0)) revert RecipientNotAllowed(recipient);
        uint256 limit = vendorLimits[vendorId].perPayment;
        if (amount == 0 || amount > limit) revert AmountOutsideLimit(amount, limit);
    }

    function _setSessionKey(address newKey, uint48 validUntil, uint48 validAfter) private {
        if (newKey == owner) revert InvalidSessionKey();
        // forge-lint: disable-next-line(block-timestamp)
        if (validUntil <= block.timestamp || validUntil > block.timestamp + MAX_SESSION_DURATION) {
            revert InvalidSessionPeriod();
        }
        if (validAfter >= validUntil) revert InvalidSessionPeriod();
        emit SessionKeyUpdated(sessionKey, newKey, validUntil, validAfter);
        sessionKey = newKey;
        sessionKeyValidUntil = validUntil;
        sessionKeyValidAfter = validAfter;
    }

    function _revokeSessionKey() private {
        emit SessionKeyRevoked(sessionKey);
        sessionKey = address(0);
        sessionKeyValidUntil = 0;
        sessionKeyValidAfter = 0;
        sessionGasBudget = 0;
        emit SessionGasBudgetUpdated(0);
    }

    function _call(address dest, uint256 value, bytes calldata data) private returns (bytes memory result) {
        if (dest == address(0)) revert ZeroAddress();
        bool success;
        (success, result) = dest.call{value: value}(data);
        if (!success) {
            // The reason of the failed call is passed on.
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
        // forge-lint: disable-next-line(reentrancy-events)
        emit Executed(dest, value, data);
    }
}
