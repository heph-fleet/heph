// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {BurnVault} from "../src/BurnVault.sol";
import {IBurnVault} from "../src/interfaces/IBurnVault.sol";
import {MockERC20} from "./utils/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract MockSwapRouter {
    address public hephToken;

    constructor(address _hephToken) {
        hephToken = _hephToken;
    }

    function swapTokens(address tokenIn, uint256 amountIn, uint256 amountOut) external {
        IERC20(tokenIn).transferFrom(msg.sender, address(this), amountIn);
        IERC20(hephToken).transfer(msg.sender, amountOut);
    }
}

contract BurnVaultTest is Test {
    BurnVault public vault;
    MockERC20 public hephToken;
    MockERC20 public usdgToken;
    MockSwapRouter public swapRouter;

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address public alice = address(0xA11CE);

    event Forged(uint256 amount);

    function setUp() public {
        hephToken = new MockERC20("HEPH Token", "HEPH", 18);
        usdgToken = new MockERC20("USDG Token", "USDG", 6);
        vault = new BurnVault(address(hephToken), address(this));
        swapRouter = new MockSwapRouter(address(hephToken));
    }

    function test_Constructor_ZeroTokenReverts() public {
        vm.expectRevert(IBurnVault.ZeroAddress.selector);
        new BurnVault(address(0), address(this));
    }

    // Ownable runs first, so a zero owner never reaches the ZeroAddress check.
    function test_Constructor_ZeroOwnerReverts() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new BurnVault(address(hephToken), address(0));
    }

    function test_Burn_Success() public {
        hephToken.mint(address(vault), 1000e18);

        vm.expectEmit(false, false, false, true);
        emit Forged(400e18);

        vault.burn(400e18);

        assertEq(hephToken.balanceOf(DEAD), 400e18);
        assertEq(hephToken.balanceOf(address(vault)), 600e18);
        assertEq(vault.totalForged(), 400e18);
    }

    function test_Burn_RevertIf_ZeroAmount() public {
        vm.expectRevert(IBurnVault.ZeroAmount.selector);
        vault.burn(0);
    }

    function test_BurnAll_Success() public {
        hephToken.mint(address(vault), 1500e18);

        vm.expectEmit(false, false, false, true);
        emit Forged(1500e18);

        vault.burnAll();

        assertEq(hephToken.balanceOf(DEAD), 1500e18);
        assertEq(hephToken.balanceOf(address(vault)), 0);
        assertEq(vault.totalForged(), 1500e18);
    }

    function test_BurnAll_RevertIf_ZeroBalance() public {
        vm.expectRevert(IBurnVault.ZeroAmount.selector);
        vault.burnAll();
    }

    function test_BuybackAndBurn_Success() public {
        // Mint 1,000 USDG to vault
        usdgToken.mint(address(vault), 1000e6);
        // Mint 5,000 HEPH to swapRouter so it can fulfill the swap
        hephToken.mint(address(swapRouter), 5000e18);

        bytes memory swapData =
            abi.encodeWithSelector(MockSwapRouter.swapTokens.selector, address(usdgToken), 1000e6, 5000e18);

        vm.expectEmit(false, false, false, true);
        emit Forged(5000e18);

        uint256 burned = vault.buybackAndBurn(address(swapRouter), address(usdgToken), 1000e6, 5000e18, swapData);

        assertEq(burned, 5000e18);
        assertEq(hephToken.balanceOf(DEAD), 5000e18);
        assertEq(usdgToken.balanceOf(address(vault)), 0);
        assertEq(vault.totalForged(), 5000e18);
    }

    function test_BuybackAndBurn_RevertIfNotOwner() public {
        vm.prank(alice);
        vm.expectRevert();
        vault.buybackAndBurn(address(swapRouter), address(usdgToken), 100e6, 500e18, "");
    }

    function test_BuybackAndBurn_RevertIfSlippage() public {
        usdgToken.mint(address(vault), 1000e6);
        hephToken.mint(address(swapRouter), 4000e18);

        bytes memory swapData =
            abi.encodeWithSelector(MockSwapRouter.swapTokens.selector, address(usdgToken), 1000e6, 4000e18);

        // Expect minHephOut = 5000e18 but receives only 4000e18
        vm.expectRevert(IBurnVault.SlippageExceeded.selector);
        vault.buybackAndBurn(address(swapRouter), address(usdgToken), 1000e6, 5000e18, swapData);
    }
}
