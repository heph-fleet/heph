// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IBurnVault} from "./interfaces/IBurnVault.sol";

/**
 * @title BurnVault
 * @notice Canonical burn vault for the $HEPH token.
 *         Receives $HEPH directly or the pair asset (USDG) from creator fees & protocol fees,
 *         then facilitates a permanent buyback & burn to the Dead Address.
 *         Every burn emits the event `Forged(uint256 amount)`.
 */
contract BurnVault is IBurnVault, Ownable {
    using SafeERC20 for IERC20;

    address public constant DEAD_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    IERC20 public immutable hephToken;
    uint256 public override totalForged;

    constructor(address _hephToken, address initialOwner) Ownable(initialOwner) {
        if (_hephToken == address(0) || initialOwner == address(0)) revert ZeroAddress();
        hephToken = IERC20(_hephToken);
    }

    /**
     * @notice Burns a given amount of $HEPH held in the vault.
     * @param amount Amount of $HEPH to burn.
     */
    function burn(uint256 amount) external override {
        if (amount == 0) revert ZeroAmount();

        totalForged += amount;
        hephToken.safeTransfer(DEAD_ADDRESS, amount);

        emit Forged(amount);
    }

    /**
     * @notice Burns the entire $HEPH balance sitting in the vault.
     */
    function burnAll() external override {
        uint256 balance = hephToken.balanceOf(address(this));
        if (balance == 0) revert ZeroAmount();

        totalForged += balance;
        hephToken.safeTransfer(DEAD_ADDRESS, balance);

        emit Forged(balance);
    }

    /**
     * @notice Executes a $HEPH buyback using fee assets (such as USDG)
     *         and permanently burns it right away in a single transaction without holding funds.
     * @param swapRouter Address of the swap router/pool (e.g. Uniswap v4 / Pons V2).
     * @param tokenIn Address of the asset token used for the buyback (e.g. USDG).
     * @param amountIn Amount of input token used.
     * @param minHephOut Minimum amount of $HEPH that must be obtained (slippage protection).
     * @param swapData Swap transaction calldata.
     * @return hephBurned Amount of $HEPH successfully bought and burned.
     */
    function buybackAndBurn(
        address swapRouter,
        address tokenIn,
        uint256 amountIn,
        uint256 minHephOut,
        bytes calldata swapData
    ) external override onlyOwner returns (uint256 hephBurned) {
        if (swapRouter == address(0) || tokenIn == address(0)) revert ZeroAddress();
        if (amountIn == 0) revert ZeroAmount();

        uint256 balance = IERC20(tokenIn).balanceOf(address(this));
        if (balance < amountIn) revert InsufficientBalance();

        uint256 hephBefore = hephToken.balanceOf(address(this));

        // Grant allowance to the swap router
        IERC20(tokenIn).forceApprove(swapRouter, amountIn);

        // Execute the swap
        (bool success,) = swapRouter.call(swapData);
        if (!success) revert SwapFailed();

        uint256 hephAfter = hephToken.balanceOf(address(this));
        if (hephAfter <= hephBefore) revert ZeroHephBought();

        hephBurned = hephAfter - hephBefore;
        if (hephBurned < minHephOut) revert SlippageExceeded();

        totalForged += hephBurned;
        hephToken.safeTransfer(DEAD_ADDRESS, hephBurned);

        emit Forged(hephBurned);
    }
}
