// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";

contract MockUSDGTest is Test {
    MockUSDG public usdg;
    address public deployer = address(0xDE910);
    address public alice = address(0xA11CE);
    address public bob = address(0xB0B);

    event FaucetClaimed(address indexed recipient, uint256 amount);

    function setUp() public {
        vm.prank(deployer);
        usdg = new MockUSDG();
    }

    function test_InitialSupplyAndDecimals() public view {
        assertEq(usdg.name(), "USDG Testnet");
        assertEq(usdg.symbol(), "USDG");
        assertEq(usdg.decimals(), 6);
        assertEq(usdg.balanceOf(deployer), 1_000_000 * 1e6);
        assertEq(usdg.totalSupply(), 1_000_000 * 1e6);
    }

    function test_FaucetClaimsTokens() public {
        assertEq(usdg.balanceOf(alice), 0);

        vm.expectEmit(true, false, false, true);
        emit FaucetClaimed(alice, 100 * 1e6);

        vm.prank(alice);
        usdg.faucet();

        assertEq(usdg.balanceOf(alice), 100 * 1e6);
        assertEq(usdg.totalSupply(), 1_000_100 * 1e6);

        // Multiple faucet claims allowed for repeated test cycles
        vm.prank(alice);
        usdg.faucet();
        assertEq(usdg.balanceOf(alice), 200 * 1e6);
    }

    function test_MintAndBurn() public {
        vm.prank(deployer);
        usdg.mint(bob, 50 * 1e6);
        assertEq(usdg.balanceOf(bob), 50 * 1e6);

        vm.prank(bob);
        usdg.burn(bob, 20 * 1e6);
        assertEq(usdg.balanceOf(bob), 30 * 1e6);
    }

    function testFuzz_MintAnyAmount(address recipient, uint128 amount) public {
        vm.assume(recipient != address(0));
        uint256 beforeBal = usdg.balanceOf(recipient);
        usdg.mint(recipient, amount);
        assertEq(usdg.balanceOf(recipient), beforeBal + amount);
    }
}
