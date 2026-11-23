// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {PassportBroadcaster} from "../src/omnichain/PassportBroadcaster.sol";
import {PassportMirror} from "../src/omnichain/PassportMirror.sol";

/**
 * @title DeployOmnichainPassport
 * @notice Production-grade deployment and wiring script for HEPH Omnichain Machine Passport (LayerZero V2).
 * @dev Supports atomic deploy, peer wiring, and Safe Multisig ownership handover without deadlocks.
 */
contract DeployOmnichainPassport is Script {
    address internal constant SAFE_MULTISIG_MAINNET = 0x883A333986124fBF2A66D9a2780a8B185a370D00;

    // LayerZero V2 Protocol Constants (SSOT)
    uint32 internal constant ROBINHOOD_MAINNET_EID = 30416;
    uint32 internal constant ROBINHOOD_TESTNET_EID = 40300;
    uint32 internal constant ARBITRUM_ONE_EID = 30110;
    uint32 internal constant ARBITRUM_SEPOLIA_EID = 40231;

    address internal constant LZ_ENDPOINT_ROBINHOOD_MAINNET = 0x6F475642a6e85809B1c36Fa62763669b1b48DD5B;
    address internal constant LZ_ENDPOINT_ARBITRUM_ONE = 0x1a44076050125825900e736c501f859c50fE728c;
    address internal constant REGISTRY_ROBINHOOD_MAINNET = 0x45A173603b6b71B307Ccf709Bd0fB0723F715b31;
    address internal constant REGISTRY_ROBINHOOD_TESTNET = 0xB34EB2A65881A80E583dE8912b8cA2735CeB44c4;

    function addressToBytes32(address _addr) public pure returns (bytes32) {
        return bytes32(uint256(uint160(_addr)));
    }

    function run() external {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        address safeMultisig = vm.envOr("SAFE_MULTISIG_ADDRESS", SAFE_MULTISIG_MAINNET);
        string memory action = vm.envOr("ACTION", string("auto"));

        // Determine initial owner: default to deployer so wiring can happen, then transfer to Safe.
        address initialOwner = vm.envOr("INITIAL_OWNER", deployer);

        vm.startBroadcast(deployer);

        if (keccak256(bytes(action)) == keccak256(bytes("deploy-broadcaster"))) {
            _deployBroadcaster(deployer, initialOwner, safeMultisig);
        } else if (keccak256(bytes(action)) == keccak256(bytes("deploy-mirror"))) {
            _deployMirror(deployer, initialOwner, safeMultisig);
        } else if (keccak256(bytes(action)) == keccak256(bytes("wire-broadcaster"))) {
            _wireBroadcaster();
        } else if (keccak256(bytes(action)) == keccak256(bytes("wire-mirror"))) {
            _wireMirror();
        } else if (keccak256(bytes(action)) == keccak256(bytes("transfer-broadcaster-to-safe"))) {
            _transferBroadcasterToSafe(safeMultisig);
        } else if (keccak256(bytes(action)) == keccak256(bytes("transfer-mirror-to-safe"))) {
            _transferMirrorToSafe(safeMultisig);
        } else {
            // Auto-detect based on chain ID
            if (block.chainid == 4663 || block.chainid == 46630) {
                _deployBroadcaster(deployer, initialOwner, safeMultisig);
            } else if (block.chainid == 42161 || block.chainid == 421614 || block.chainid == 8453) {
                _deployMirror(deployer, initialOwner, safeMultisig);
            } else {
                revert("Unsupported chain for auto deployment");
            }
        }

        vm.stopBroadcast();
    }

    function _deployBroadcaster(address deployer, address initialOwner, address safeMultisig) internal {
        address endpoint =
            vm.envOr("LZ_ENDPOINT_ADDRESS", block.chainid == 4663 ? LZ_ENDPOINT_ROBINHOOD_MAINNET : address(0));
        require(endpoint != address(0), "Missing LZ Endpoint for Broadcaster");

        address registry = vm.envOr(
            "MACHINE_REGISTRY_ADDRESS",
            block.chainid == 4663
                ? REGISTRY_ROBINHOOD_MAINNET
                : (block.chainid == 46630 ? REGISTRY_ROBINHOOD_TESTNET : address(0))
        );
        require(registry != address(0), "Missing MachineRegistry for Broadcaster");

        PassportBroadcaster broadcaster = new PassportBroadcaster(endpoint, initialOwner, registry);
        console.log("==> PassportBroadcaster deployed at:", address(broadcaster));
        console.log("    Initial Owner:", initialOwner);
        console.log("    Registry:", registry);
        console.log("    Endpoint:", endpoint);

        // Optional peer wiring during deploy if PEER_ADDRESS is set
        address peerAddr = vm.envOr("PEER_ADDRESS", address(0));
        uint32 peerEid = uint32(
            vm.envOr("PEER_EID", block.chainid == 4663 ? uint256(ARBITRUM_ONE_EID) : uint256(ARBITRUM_SEPOLIA_EID))
        );
        if (peerAddr != address(0)) {
            broadcaster.setPeer(peerEid, addressToBytes32(peerAddr));
            console.log("    Peer connected for EID", peerEid, "->", peerAddr);
        }

        // Optional immediate handover to Safe Multisig
        bool transferToSafe = vm.envOr("TRANSFER_TO_SAFE", false);
        if (transferToSafe && initialOwner == deployer) {
            broadcaster.transferOwnership(safeMultisig);
            console.log("    Ownership transferred to Safe Multisig:", safeMultisig);
        }
    }

    function _deployMirror(address deployer, address initialOwner, address safeMultisig) internal {
        address endpoint =
            vm.envOr("LZ_ENDPOINT_ADDRESS", (block.chainid == 42161) ? LZ_ENDPOINT_ARBITRUM_ONE : address(0));
        require(endpoint != address(0), "Missing LZ Endpoint for Mirror");

        uint64 stalenessLimit = uint64(vm.envOr("STALENESS_LIMIT", uint256(24 hours)));

        PassportMirror mirror = new PassportMirror(endpoint, initialOwner, stalenessLimit);
        console.log("==> PassportMirror deployed at:", address(mirror));
        console.log("    Initial Owner:", initialOwner);
        console.log("    Staleness Limit:", stalenessLimit);
        console.log("    Endpoint:", endpoint);

        // Optional peer wiring during deploy if PEER_ADDRESS is set
        address peerAddr = vm.envOr("PEER_ADDRESS", address(0));
        uint32 peerEid = uint32(
            vm.envOr(
                "PEER_EID", block.chainid == 42161 ? uint256(ROBINHOOD_MAINNET_EID) : uint256(ROBINHOOD_TESTNET_EID)
            )
        );
        if (peerAddr != address(0)) {
            mirror.setPeer(peerEid, addressToBytes32(peerAddr));
            console.log("    Peer connected for EID", peerEid, "->", peerAddr);
        }

        // Optional immediate handover to Safe Multisig
        bool transferToSafe = vm.envOr("TRANSFER_TO_SAFE", false);
        if (transferToSafe && initialOwner == deployer) {
            mirror.transferOwnership(safeMultisig);
            console.log("    Ownership transferred to Safe Multisig:", safeMultisig);
        }
    }

    function _wireBroadcaster() internal {
        address broadcasterAddr = vm.envOr("BROADCASTER_ADDRESS", address(0));
        address peerAddr = vm.envOr("PEER_ADDRESS", address(0));
        uint32 peerEid = uint32(vm.envOr("PEER_EID", uint256(ARBITRUM_ONE_EID)));

        require(broadcasterAddr != address(0), "Missing BROADCASTER_ADDRESS");
        require(peerAddr != address(0), "Missing PEER_ADDRESS");

        PassportBroadcaster(payable(broadcasterAddr)).setPeer(peerEid, addressToBytes32(peerAddr));
        console.log("Broadcaster wired peer for EID", peerEid, "->", peerAddr);
    }

    function _wireMirror() internal {
        address mirrorAddr = vm.envOr("MIRROR_ADDRESS", address(0));
        address peerAddr = vm.envOr("PEER_ADDRESS", address(0));
        uint32 peerEid = uint32(vm.envOr("PEER_EID", uint256(ROBINHOOD_MAINNET_EID)));

        require(mirrorAddr != address(0), "Missing MIRROR_ADDRESS");
        require(peerAddr != address(0), "Missing PEER_ADDRESS");

        PassportMirror(payable(mirrorAddr)).setPeer(peerEid, addressToBytes32(peerAddr));
        console.log("Mirror wired peer for EID", peerEid, "->", peerAddr);
    }

    function _transferBroadcasterToSafe(address safeMultisig) internal {
        address broadcasterAddr = vm.envOr("BROADCASTER_ADDRESS", address(0));
        require(broadcasterAddr != address(0), "Missing BROADCASTER_ADDRESS");
        PassportBroadcaster(payable(broadcasterAddr)).transferOwnership(safeMultisig);
        console.log("Broadcaster ownership transferred to:", safeMultisig);
    }

    function _transferMirrorToSafe(address safeMultisig) internal {
        address mirrorAddr = vm.envOr("MIRROR_ADDRESS", address(0));
        require(mirrorAddr != address(0), "Missing MIRROR_ADDRESS");
        PassportMirror(payable(mirrorAddr)).transferOwnership(safeMultisig);
        console.log("Mirror ownership transferred to:", safeMultisig);
    }
}
