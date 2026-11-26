// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {AnamnesisAnchor} from "../src/AnamnesisAnchor.sol";
import {IAnamnesisAnchor} from "../src/interfaces/IAnamnesisAnchor.sol";

contract AnamnesisAnchorTest is Test {
    AnamnesisAnchor internal anchorContract;

    address internal safeOwner = address(0x883A333986124fBF2A66D9a2780a8B185a370D00);
    address internal anchorer = makeAddr("anchorer");
    address internal stranger = makeAddr("stranger");

    function setUp() public {
        anchorContract = new AnamnesisAnchor(safeOwner);
        vm.prank(safeOwner);
        anchorContract.setAnchorer(anchorer, true);
    }

    function test_ConstructorRevertsOnZeroOwner() public {
        vm.expectRevert(AnamnesisAnchor.ZeroAddress.selector);
        new AnamnesisAnchor(address(0));
    }

    function test_SetAnchorerOnlyOwnerAndNonZero() public {
        vm.prank(stranger);
        vm.expectRevert(AnamnesisAnchor.NotOwner.selector);
        anchorContract.setAnchorer(stranger, true);

        vm.prank(safeOwner);
        vm.expectRevert(AnamnesisAnchor.ZeroAddress.selector);
        anchorContract.setAnchorer(address(0), true);

        address secondAnchorer = makeAddr("secondAnchorer");
        vm.prank(safeOwner);
        vm.expectEmit(true, false, false, true);
        emit IAnamnesisAnchor.AnchorerSet(secondAnchorer, true);
        anchorContract.setAnchorer(secondAnchorer, true);
        assertTrue(anchorContract.isAnchorer(secondAnchorer));

        vm.prank(safeOwner);
        anchorContract.setAnchorer(secondAnchorer, false);
        assertFalse(anchorContract.isAnchorer(secondAnchorer));
    }

    function test_AnchorSequentialAndSkippedEpochs() public {
        bytes32 root1 = keccak256("epoch1");
        bytes32 root3 = keccak256("epoch3");

        vm.warp(1_764_000_000);
        vm.prank(anchorer);
        vm.expectEmit(true, false, false, true);
        emit IAnamnesisAnchor.EpochAnchored(1, root1, bytes32(0), 2, 14, false);
        anchorContract.anchor(1, root1, bytes32(0), 2, 14, false);

        assertEq(anchorContract.latestEpoch(), 1);
        IAnamnesisAnchor.Epoch memory e1 = anchorContract.epochs(1);
        assertEq(e1.root, root1);
        assertEq(e1.prevRoot, bytes32(0));
        assertEq(e1.anchoredAt, 1_764_000_000);
        assertEq(e1.machineCount, 2);
        assertEq(e1.recordCount, 14);

        // Skipping epoch 2 is valid as long as epoch monotonically increases and prevRoot matches epoch 1
        vm.warp(1_764_003_600);
        vm.prank(anchorer);
        vm.expectEmit(true, false, false, true);
        emit IAnamnesisAnchor.EpochAnchored(3, root3, root1, 1, 1, true);
        anchorContract.anchor(3, root3, root1, 1, 1, true);

        assertEq(anchorContract.latestEpoch(), 3);
        assertEq(anchorContract.epochs(3).prevRoot, root1);
        assertEq(anchorContract.epochs(2).root, bytes32(0));
    }

    /// @notice Scenario A10: Calling anchor for an existing epoch must revert EpochExists
    function test_A10_RevertEpochExists() public {
        bytes32 root1 = keccak256("epoch1");
        vm.prank(anchorer);
        anchorContract.anchor(1, root1, bytes32(0), 1, 5, false);

        vm.prank(anchorer);
        vm.expectRevert(abi.encodeWithSelector(AnamnesisAnchor.EpochExists.selector, uint64(1)));
        anchorContract.anchor(1, keccak256("tampered"), root1, 1, 5, false);
    }

    /// @notice Scenario A11: Calling anchor from non-anchorer (including owner or stranger) must revert
    function test_A11_RevertNotAnchorer() public {
        bytes32 root1 = keccak256("epoch1");

        vm.prank(stranger);
        vm.expectRevert(AnamnesisAnchor.NotAnchorer.selector);
        anchorContract.anchor(1, root1, bytes32(0), 1, 1, false);

        // Even Safe owner cannot bypass the anchorer role
        vm.prank(safeOwner);
        vm.expectRevert(AnamnesisAnchor.NotAnchorer.selector);
        anchorContract.anchor(1, root1, bytes32(0), 1, 1, false);
    }

    /// @notice Scenario A12: Calling anchor with wrong prevRoot must revert BadPrevRoot
    function test_A12_RevertBadPrevRoot() public {
        bytes32 wrongPrev = keccak256("wrong");
        bytes32 root1 = keccak256("epoch1");

        // Epoch 1 expects bytes32(0) as prevRoot
        vm.prank(anchorer);
        vm.expectRevert(abi.encodeWithSelector(AnamnesisAnchor.BadPrevRoot.selector, bytes32(0), wrongPrev));
        anchorContract.anchor(1, root1, wrongPrev, 1, 1, false);

        // Anchor epoch 1 properly, then test wrong prevRoot on epoch 2
        vm.prank(anchorer);
        anchorContract.anchor(1, root1, bytes32(0), 1, 1, false);

        bytes32 root2 = keccak256("epoch2");
        vm.prank(anchorer);
        vm.expectRevert(abi.encodeWithSelector(AnamnesisAnchor.BadPrevRoot.selector, root1, wrongPrev));
        anchorContract.anchor(2, root2, wrongPrev, 1, 1, false);
    }

    function test_RevertEpochZeroZeroRootZeroCountsAndNonIncreasing() public {
        bytes32 root1 = keccak256("epoch1");

        vm.startPrank(anchorer);

        vm.expectRevert(AnamnesisAnchor.ZeroRoot.selector);
        anchorContract.anchor(1, bytes32(0), bytes32(0), 1, 1, false);

        vm.expectRevert(AnamnesisAnchor.ZeroCounts.selector);
        anchorContract.anchor(1, root1, bytes32(0), 0, 1, false);

        vm.expectRevert(AnamnesisAnchor.ZeroCounts.selector);
        anchorContract.anchor(1, root1, bytes32(0), 1, 0, false);

        vm.expectRevert(abi.encodeWithSelector(AnamnesisAnchor.EpochNotIncreasing.selector, uint64(0), uint64(0)));
        anchorContract.anchor(0, root1, bytes32(0), 1, 1, false);

        anchorContract.anchor(5, root1, bytes32(0), 1, 2, false);

        // Attempting unanchored epoch 4 after epoch 5 must revert EpochNotIncreasing
        vm.expectRevert(abi.encodeWithSelector(AnamnesisAnchor.EpochNotIncreasing.selector, uint64(5), uint64(4)));
        anchorContract.anchor(4, keccak256("epoch4"), root1, 1, 1, false);

        vm.stopPrank();
    }

    function test_VerifyMachineLeafSingleAndTwoTierMerkleProof() public {
        bytes32 ref001 = 0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e;
        bytes32 ref002 = 0x4af66fd69d3953f6e8c829f0c2d4e3f01dc5ad8c4c359297aa2dc6f2be9e6d4e;

        bytes32 r1Hash1 = bytes32(uint256(0x1111111111111111111111111111111111111111111111111111111111111111));
        bytes32 r1Hash2 = bytes32(uint256(0x2222222222222222222222222222222222222222222222222222222222222222));
        bytes32 r2Hash1 = bytes32(uint256(0x3333333333333333333333333333333333333333333333333333333333333333));

        // Machine 1 root (2 leaves sorted pair)
        bytes32 m1Root = _hashPair(r1Hash1, r1Hash2);
        // Machine 2 root (single leaf)
        bytes32 m2Root = r2Hash1;

        bytes32 leaf1 = keccak256(abi.encode(ref001, uint64(1), uint64(2), m1Root, r1Hash2));
        bytes32 leaf2 = keccak256(abi.encode(ref002, uint64(1), uint64(1), m2Root, r2Hash1));

        bytes32 epochRoot = _hashPair(leaf1, leaf2);

        vm.prank(anchorer);
        anchorContract.anchor(1, epochRoot, bytes32(0), 2, 3, false);

        bytes32[] memory proof1 = new bytes32[](1);
        proof1[0] = leaf2;
        assertTrue(anchorContract.verifyMachineLeaf(1, leaf1, proof1));

        bytes32[] memory proof2 = new bytes32[](1);
        proof2[0] = leaf1;
        assertTrue(anchorContract.verifyMachineLeaf(1, leaf2, proof2));

        // Unanchored epoch returns false
        assertFalse(anchorContract.verifyMachineLeaf(99, leaf1, proof1));
        // Wrong leaf returns false
        assertFalse(anchorContract.verifyMachineLeaf(1, keccak256("fake"), proof1));

        // Record proof inside machine 1 verifies with OZ MerkleProof
        bytes32[] memory recProof = new bytes32[](1);
        recProof[0] = r1Hash2;
        assertTrue(MerkleProof.verify(recProof, m1Root, r1Hash1));
    }

    function testFuzz_AnchorMonotonicAndVerification(uint64 epochA, uint64 epochB, bytes32 rootA, bytes32 rootB)
        public
    {
        vm.assume(epochA > 0 && epochB > epochA);
        vm.assume(rootA != bytes32(0) && rootB != bytes32(0));

        vm.startPrank(anchorer);
        anchorContract.anchor(epochA, rootA, bytes32(0), 1, 1, false);
        anchorContract.anchor(epochB, rootB, rootA, 2, 10, true);
        vm.stopPrank();

        assertEq(anchorContract.latestEpoch(), epochB);
        assertEq(anchorContract.epochs(epochB).prevRoot, rootA);
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a <= b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }
}
