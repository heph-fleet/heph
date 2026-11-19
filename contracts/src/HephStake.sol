// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IHephStake} from "./interfaces/IHephStake.sol";

/**
 * @title HephStake
 * @notice $HEPH staking management by fleet operators to:
 *         1. Unlock the Gold fee tier (0.05% swap fee) in the Uniswap v4 Hook.
 *         2. Back the fleet's reputation with a slashing mechanism in case of serious violations.
 *         3. Slashed tokens are sent directly to BurnVault to be destroyed.
 *         4. A 7-day unbonding period to prevent front-running when slashing occurs.
 */
contract HephStake is IHephStake, Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable hephToken;
    address public immutable burnVault;

    // Stake threshold for the Gold Tier (10,000 $HEPH standard 18 decimals)
    uint256 public constant MIN_STAKE_GOLD = 10_000 * 1e18;

    // Unbonding period before the stake can be withdrawn (7 days)
    uint256 public constant UNBONDING_PERIOD = 7 days;

    address public slashingAuthority;
    mapping(address => uint256) private _stakes;
    mapping(address => UnbondRequest) private _unbondRequests;

    event SlashingAuthorityUpdated(address indexed oldAuthority, address indexed newAuthority);

    constructor(address _hephToken, address _burnVault, address _slashingAuthority, address _owner) Ownable(_owner) {
        if (
            _hephToken == address(0) || _burnVault == address(0) || _slashingAuthority == address(0)
                || _owner == address(0)
        ) {
            revert ZeroAddress();
        }

        if (_hephToken.code.length > 0) {
            try IERC20Metadata(_hephToken).decimals() returns (uint8 dec) {
                if (dec != 18) revert InvalidToken();
            } catch {
                revert InvalidToken();
            }
        }

        hephToken = IERC20(_hephToken);
        burnVault = _burnVault;
        slashingAuthority = _slashingAuthority;
    }

    function setSlashingAuthority(address newAuthority) external onlyOwner {
        if (newAuthority == address(0)) revert ZeroAddress();
        address oldAuthority = slashingAuthority;
        slashingAuthority = newAuthority;
        emit SlashingAuthorityUpdated(oldAuthority, newAuthority);
    }

    /**
     * @notice Deposits $HEPH tokens for the fleet operator's stake.
     */
    function stake(uint256 amount) external override {
        if (amount == 0) revert ZeroAmount();

        _stakes[msg.sender] += amount;
        hephToken.safeTransferFrom(msg.sender, address(this), amount);

        emit Staked(msg.sender, amount);
    }

    /**
     * @notice Starts the unbonding process for withdrawing a $HEPH stake.
     *         A stake that is unbonding immediately loses Gold Tier rights,
     *         but can still be slashed until the timelock period ends.
     */
    function requestUnstake(uint256 amount) external override {
        if (amount == 0) revert ZeroAmount();
        if (_stakes[msg.sender] < amount) revert InsufficientStake();

        _stakes[msg.sender] -= amount;

        UnbondRequest storage req = _unbondRequests[msg.sender];
        req.amount += amount;
        // forge-lint: disable-next-line(block-timestamp)
        req.unlockTime = uint64(block.timestamp + UNBONDING_PERIOD);

        emit UnstakeRequested(msg.sender, amount, req.unlockTime);
    }

    /**
     * @notice Cancels the unbonding request and returns the balance to the active stake.
     */
    function cancelUnstake() external override {
        UnbondRequest storage req = _unbondRequests[msg.sender];
        uint256 amount = req.amount;
        if (amount == 0) revert NoActiveUnbond();

        delete _unbondRequests[msg.sender];
        _stakes[msg.sender] += amount;

        emit UnstakeCancelled(msg.sender, amount);
    }

    /**
     * @notice Withdraws $HEPH tokens after the unbonding period (7 days) is over.
     */
    function withdrawUnstaked() external override {
        UnbondRequest storage req = _unbondRequests[msg.sender];
        uint256 amount = req.amount;
        if (amount == 0) revert NoActiveUnbond();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < req.unlockTime) revert UnbondingNotMatured();

        delete _unbondRequests[msg.sender];
        hephToken.safeTransfer(msg.sender, amount);

        emit Withdrawn(msg.sender, amount);
    }

    /**
     * @notice Punishes an operator who violates physical attestation by cutting the stake
     *         and sending it directly to BurnVault to be burned permanently.
     *         Can cut from the active stake as well as funds that are unbonding.
     */
    function slash(address operator, uint256 amount, bytes32 evidenceHash) external override {
        if (msg.sender != slashingAuthority) revert NotSlashingAuthority();
        if (amount == 0) revert ZeroAmount();

        uint256 activeStake = _stakes[operator];
        uint256 unbondingAmount = _unbondRequests[operator].amount;
        uint256 totalStake = activeStake + unbondingAmount;

        if (totalStake < amount) revert InsufficientStake();

        if (activeStake >= amount) {
            _stakes[operator] = activeStake - amount;
        } else {
            _stakes[operator] = 0;
            uint256 remainingToSlash = amount - activeStake;
            _unbondRequests[operator].amount = unbondingAmount - remainingToSlash;
            if (_unbondRequests[operator].amount == 0) {
                delete _unbondRequests[operator];
            }
        }

        hephToken.safeTransfer(burnVault, amount);

        emit Slashed(operator, amount, evidenceHash);
    }

    /**
     * @notice Returns the amount of $HEPH actively staked by the operator.
     */
    function stakeOf(address operator) external view override returns (uint256) {
        return _stakes[operator];
    }

    /**
     * @notice Returns the operator's unbonding request information (amount and due time).
     */
    function unbondRequestOf(address operator) external view override returns (uint256 amount, uint64 unlockTime) {
        UnbondRequest memory req = _unbondRequests[operator];
        return (req.amount, req.unlockTime);
    }

    /**
     * @notice Determines whether the operator has enough active stake for the Gold Tier in MachineRegistry.
     */
    function hasMinStakeGold(address operator) external view override returns (bool) {
        return _stakes[operator] >= MIN_STAKE_GOLD;
    }
}
