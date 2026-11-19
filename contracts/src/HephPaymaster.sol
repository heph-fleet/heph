// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPaymaster, PostOpMode} from "./interfaces/erc4337/IPaymaster.sol";
import {IEntryPoint} from "./interfaces/erc4337/IEntryPoint.sol";
import {PackedUserOperation} from "./interfaces/erc4337/PackedUserOperation.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";
import {IPriceFeed} from "./interfaces/IPriceFeed.sol";

/**
 * @title HephPaymaster
 * @notice ERC-4337 v0.7 Paymaster for the HEPH ecosystem.
 *         Pays machine ETH gas on Robinhood Chain and charges prepaid quota in USDG.
 *         Machines do not need to hold native ETH.
 */
contract HephPaymaster is IPaymaster, Ownable {
    using SafeERC20 for IERC20;

    // --- State Variables ---

    IEntryPoint public immutable entryPoint;
    IMachineRegistry public immutable registry;
    IERC20 public immutable usdg;
    uint8 public immutable usdgDecimals;

    address public treasury;
    IPriceFeed public priceFeed;

    uint256 public fixedEthUsdPrice; // Fallback if priceFeed == address(0), 8-decimal basis (e.g. 3000e8 = $3000)
    uint256 public maxCostUsdgPerUserOp; // Upper bound of the USDG gas cost per UserOp (e.g. 0.50 USDG)
    uint256 public maxPriceStaleness; // Oracle staleness tolerance (default: 3600 seconds)

    struct PendingWithdrawal {
        uint256 amount;
        uint256 unlockTimestamp;
    }

    uint256 public constant WITHDRAWAL_COOLDOWN = 15 minutes;

    mapping(address => uint256) public creditOf;
    mapping(address => PendingWithdrawal) public pendingWithdrawals;
    uint256 public totalCollectedUsdg;

    // --- Events ---

    event CreditDeposited(address indexed account, address indexed depositor, uint256 amountUsdg, uint256 newBalance);
    event CreditWithdrawn(address indexed account, address indexed to, uint256 amountUsdg, uint256 newBalance);
    event CreditWithdrawRequested(address indexed account, uint256 amount, uint256 unlockTimestamp);
    event CreditWithdrawCancelled(address indexed account, uint256 amount);
    event GasCharged(address indexed account, uint256 usdgCharged, uint256 actualGasCostWei, PostOpMode mode);
    event TreasuryWithdrawn(address indexed treasury, uint256 amount);
    event PriceFeedUpdated(address indexed oldFeed, address indexed newFeed);
    event FixedPriceUpdated(uint256 oldPrice, uint256 newPrice);
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event MaxCostPerUserOpUpdated(uint256 oldMax, uint256 newMax);
    event MaxPriceStalenessUpdated(uint256 oldStaleness, uint256 newStaleness);

    // --- Custom Errors ---

    error NotEntryPoint();
    error NotAuthorized();
    error ZeroAddress();
    error MachineNotRegistered();
    error MachineFrozen();
    error InsufficientCredit();
    error UserOpCostExceedsCap();
    error AmountExceedsCollected();
    error StalePrice();
    error InvalidPrice();
    error TimelockRequired();
    error WithdrawalCooldownActive();
    error NoPendingWithdrawal();
    error InvalidToken();

    modifier onlyEntryPoint() {
        if (msg.sender != address(entryPoint)) revert NotEntryPoint();
        _;
    }

    constructor(address _entryPoint, address _registry, address _usdg, address _treasury, address _initialOwner)
        Ownable(_initialOwner)
    {
        if (
            _entryPoint == address(0) || _registry == address(0) || _usdg == address(0) || _treasury == address(0)
                || _initialOwner == address(0)
        ) {
            revert ZeroAddress();
        }

        entryPoint = IEntryPoint(_entryPoint);
        registry = IMachineRegistry(_registry);
        usdg = IERC20(_usdg);
        treasury = _treasury;

        if (_usdg.code.length == 0) revert InvalidToken();

        uint8 dec;
        try IERC20Metadata(_usdg).decimals() returns (uint8 d) {
            dec = d;
        } catch {
            revert InvalidToken();
        }
        usdgDecimals = dec;

        // Default parameter
        fixedEthUsdPrice = 3000e8; // Default fallback $3,000 / ETH
        maxCostUsdgPerUserOp = 50 * (10 ** (dec > 2 ? dec - 2 : 0)); // Equivalent to $0.50 USDG
        maxPriceStaleness = 3600; // 1 hour
    }

    receive() external payable {}

    // --- Prepaid Credit Management ---

    /**
     * @notice Deposits USDG credit for a Machine Account.
     * @param account Address of the target Machine Account receiving the credit.
     * @param amountUsdg Amount of USDG tokens deposited.
     */
    function depositCredit(address account, uint256 amountUsdg) external {
        if (account == address(0)) revert ZeroAddress();
        if (amountUsdg == 0) return;

        usdg.safeTransferFrom(msg.sender, address(this), amountUsdg);
        creditOf[account] += amountUsdg;

        emit CreditDeposited(account, msg.sender, amountUsdg, creditOf[account]);
    }

    /**
     * @notice Withdraws the remaining USDG credit of a machine account directly (protocol Owner/Admin only).
     *         Machine operators must use requestWithdrawCredit & executeWithdrawCredit
     *         to prevent mempool front-running of owed gas costs (AUDIT-CTR-03).
     * @param account Machine Account address.
     * @param amountUsdg Amount of USDG credit withdrawn.
     * @param to Destination address receiving the token transfer.
     */
    function withdrawCredit(address account, uint256 amountUsdg, address to) external {
        if (to == address(0)) revert ZeroAddress();
        bytes32 machineId = registry.machineIdOf(account);
        if (machineId == bytes32(0)) revert MachineNotRegistered();

        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (msg.sender == m.operator && msg.sender != owner()) {
            revert TimelockRequired();
        }
        if (msg.sender != owner()) revert NotAuthorized();

        if (creditOf[account] < amountUsdg) revert InsufficientCredit();
        creditOf[account] -= amountUsdg;

        usdg.safeTransfer(to, amountUsdg);
        emit CreditWithdrawn(account, to, amountUsdg, creditOf[account]);
    }

    /**
     * @notice Starts a USDG credit withdrawal request by the operator with an anti-frontrunning delay (AUDIT-CTR-03).
     * @param account Machine Account address.
     * @param amountUsdg Amount of credit to withdraw.
     */
    function requestWithdrawCredit(address account, uint256 amountUsdg) external {
        if (amountUsdg == 0) return;
        bytes32 machineId = registry.machineIdOf(account);
        if (machineId == bytes32(0)) revert MachineNotRegistered();

        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (msg.sender != m.operator && msg.sender != owner()) revert NotAuthorized();

        if (creditOf[account] < amountUsdg) revert InsufficientCredit();
        creditOf[account] -= amountUsdg;

        PendingWithdrawal storage pending = pendingWithdrawals[account];
        pending.amount += amountUsdg;
        // forge-lint: disable-next-line(block-timestamp)
        pending.unlockTimestamp = block.timestamp + WITHDRAWAL_COOLDOWN;

        emit CreditWithdrawRequested(account, amountUsdg, pending.unlockTimestamp);
    }

    /**
     * @notice Executes a credit withdrawal that has passed the timelock delay (AUDIT-CTR-03).
     * @param account Machine Account address.
     * @param to Destination address of the USDG transfer.
     */
    function executeWithdrawCredit(address account, address to) external {
        if (to == address(0)) revert ZeroAddress();
        bytes32 machineId = registry.machineIdOf(account);
        if (machineId == bytes32(0)) revert MachineNotRegistered();

        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (msg.sender != m.operator && msg.sender != owner()) revert NotAuthorized();

        PendingWithdrawal storage pending = pendingWithdrawals[account];
        uint256 amount = pending.amount;
        if (amount == 0) revert NoPendingWithdrawal();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < pending.unlockTimestamp) revert WithdrawalCooldownActive();

        delete pendingWithdrawals[account];
        usdg.safeTransfer(to, amount);

        emit CreditWithdrawn(account, to, amount, creditOf[account]);
    }

    /**
     * @notice Cancels the withdrawal request and returns the funds to the active credit balance (AUDIT-CTR-03).
     * @param account Machine Account address.
     */
    function cancelWithdrawCredit(address account) external {
        bytes32 machineId = registry.machineIdOf(account);
        if (machineId == bytes32(0)) revert MachineNotRegistered();

        IMachineRegistry.Machine memory m = registry.getMachine(machineId);
        if (msg.sender != m.operator && msg.sender != owner()) revert NotAuthorized();

        PendingWithdrawal storage pending = pendingWithdrawals[account];
        uint256 amount = pending.amount;
        if (amount == 0) revert NoPendingWithdrawal();

        delete pendingWithdrawals[account];
        creditOf[account] += amount;

        emit CreditWithdrawCancelled(account, amount);
    }

    // --- EntryPoint Gas Deposit Management ---

    /**
     * @notice Deposits native ETH into the Paymaster deposit at the EntryPoint.
     */
    function depositGasToEntryPoint() external payable {
        entryPoint.depositTo{value: msg.value}(address(this));
    }

    /**
     * @notice Withdraws native ETH back from the EntryPoint to the specified destination.
     */
    function withdrawGasFromEntryPoint(address payable to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        entryPoint.withdrawTo(to, amount);
    }

    // --- ERC-4337 IPaymaster Interface ---

    /**
     * @notice Validates the Paymaster's willingness to sponsor this UserOperation.
     */
    function validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, uint256 maxCost)
        external
        view
        override
        onlyEntryPoint
        returns (bytes memory context, uint256 validationData)
    {
        bytes32 machineId = registry.machineIdOf(userOp.sender);
        if (machineId == bytes32(0)) revert MachineNotRegistered();
        if (registry.isFrozen(machineId)) revert MachineFrozen();

        uint256 estimatedUsdgCost = _weiToUsdg(maxCost);
        if (maxCostUsdgPerUserOp > 0 && estimatedUsdgCost > maxCostUsdgPerUserOp) {
            revert UserOpCostExceedsCap();
        }

        if (creditOf[userOp.sender] < estimatedUsdgCost) {
            revert InsufficientCredit();
        }

        context = abi.encode(userOp.sender, estimatedUsdgCost);
        // Bind oracle price conversion validity to 5 minutes (300 seconds) to prevent stale price replay in mempool
        // forge-lint: disable-next-line(block-timestamp)
        validationData = _packValidationData(false, uint48(block.timestamp + 300), 0);
        return (context, validationData);
    }

    /**
     * @notice Charges the gas cost used in USDG after the UserOp is executed.
     */
    function postOp(PostOpMode mode, bytes calldata context, uint256 actualGasCost, uint256)
        external
        override
        onlyEntryPoint
    {
        (address account, uint256 maxEstimatedUsdg) = abi.decode(context, (address, uint256));

        uint256 actualUsdgCost = _weiToUsdg(actualGasCost);
        if (actualUsdgCost > maxEstimatedUsdg) {
            actualUsdgCost = maxEstimatedUsdg;
        }

        if (creditOf[account] < actualUsdgCost) {
            actualUsdgCost = creditOf[account];
        }

        creditOf[account] -= actualUsdgCost;
        totalCollectedUsdg += actualUsdgCost;

        emit GasCharged(account, actualUsdgCost, actualGasCost, mode);
    }

    // --- Treasury & Administration ---

    /**
     * @notice Withdraws the accumulated USDG gas fees to the treasury address.
     */
    function withdrawUsdgToTreasury(uint256 amount) external onlyOwner {
        if (amount > totalCollectedUsdg) revert AmountExceedsCollected();
        totalCollectedUsdg -= amount;

        usdg.safeTransfer(treasury, amount);
        emit TreasuryWithdrawn(treasury, amount);
    }

    function setPriceFeed(address newFeed) external onlyOwner {
        address oldFeed = address(priceFeed);
        priceFeed = IPriceFeed(newFeed);
        emit PriceFeedUpdated(oldFeed, newFeed);
    }

    function setFixedEthUsdPrice(uint256 newPrice) external onlyOwner {
        if (newPrice == 0) revert InvalidPrice();
        uint256 oldPrice = fixedEthUsdPrice;
        fixedEthUsdPrice = newPrice;
        emit FixedPriceUpdated(oldPrice, newPrice);
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        address oldTreasury = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(oldTreasury, newTreasury);
    }

    function setMaxCostUsdgPerUserOp(uint256 newMax) external onlyOwner {
        uint256 oldMax = maxCostUsdgPerUserOp;
        maxCostUsdgPerUserOp = newMax;
        emit MaxCostPerUserOpUpdated(oldMax, newMax);
    }

    function setMaxPriceStaleness(uint256 newStaleness) external onlyOwner {
        uint256 oldStaleness = maxPriceStaleness;
        maxPriceStaleness = newStaleness;
        emit MaxPriceStalenessUpdated(oldStaleness, newStaleness);
    }

    // --- Internal Price Conversion ---

    function _weiToUsdg(uint256 weiAmount) internal view returns (uint256) {
        if (weiAmount == 0) return 0;

        uint256 ethPrice;
        uint8 oracleDecimals;

        if (address(priceFeed) != address(0)) {
            // forge-lint: disable-next-line(unused-return)
            (, int256 answer,, uint256 updatedAt,) = priceFeed.latestRoundData();

            if (answer <= 0) revert InvalidPrice();
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp - updatedAt > maxPriceStaleness) revert StalePrice();

            // forge-lint: disable-next-line(unsafe-typecast)
            ethPrice = uint256(answer);
            oracleDecimals = priceFeed.decimals();
        } else {
            ethPrice = fixedEthUsdPrice;
            oracleDecimals = 8;
        }

        if (usdgDecimals >= oracleDecimals) {
            return (weiAmount * ethPrice * (10 ** (usdgDecimals - oracleDecimals))) / 1e18;
        } else {
            return (weiAmount * ethPrice) / (1e18 * (10 ** (oracleDecimals - usdgDecimals)));
        }
    }

    function _packValidationData(bool sigFailed, uint48 validUntil, uint48 validAfter) internal pure returns (uint256) {
        return (sigFailed ? 1 : 0) | (uint256(validUntil) << 160) | (uint256(validAfter) << (160 + 48));
    }
}
