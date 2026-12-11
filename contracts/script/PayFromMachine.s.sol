// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {HephAccountV2} from "../src/HephAccountV2.sol";
import {PackedUserOperation} from "../src/interfaces/erc4337/PackedUserOperation.sol";
import {RobinhoodMainnet as Mainnet} from "./RobinhoodMainnet.sol";

interface IEntryPointV07 {
    function handleOps(PackedUserOperation[] calldata ops, address payable beneficiary) external;
    function getUserOpHash(PackedUserOperation calldata userOp) external view returns (bytes32);
    function getNonce(address sender, uint192 key) external view returns (uint256);
}

/**
 * @title PayFromMachine
 * @notice The machine pays: its session key signs a `pay` operation and a relayer submits it.
 *         Both keys stay in encrypted keystores. A payment the account refuses fails in the
 *         simulation, so nothing is sent.
 *
 *         forge script script/PayFromMachine.s.sol --rpc-url robinhood_mainnet \
 *           --sig "run(address,address,uint256,address,address)" \
 *           <account> <recipient> <amount> <sessionKeyAddress> <relayer> \
 *           --account <session keystore> --account <relayer keystore> --sender <relayer> --broadcast
 */
contract PayFromMachine is Script {
    error PaymentDidNotHappen();

    function run(address account, address recipient, uint256 amount, address sessionKey, address relayer) external {
        Mainnet.requireChain();
        Mainnet.requireRealKey(sessionKey);
        Mainnet.requireRealKey(relayer);

        PackedUserOperation[] memory ops = build(account, abi.encodeCall(HephAccountV2.pay, (recipient, amount)));
        bytes32 hash = IEntryPointV07(Mainnet.ENTRY_POINT).getUserOpHash(ops[0]);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessionKey, MessageHashUtils.toEthSignedMessageHash(hash));
        ops[0].signature = abi.encodePacked(r, s, v);

        uint256 before = IERC20(Mainnet.USDG).balanceOf(recipient);
        vm.startBroadcast(relayer);
        IEntryPointV07(Mainnet.ENTRY_POINT).handleOps(ops, payable(relayer));
        vm.stopBroadcast();

        // An operation can be included while its call fails, for example over the daily limit.
        if (IERC20(Mainnet.USDG).balanceOf(recipient) != before + amount) revert PaymentDidNotHappen();
        console.log("Paid (USDG units):", amount);
        console.log("Recipient:", recipient);
    }

    function build(address account, bytes memory callData) public view returns (PackedUserOperation[] memory ops) {
        uint256 priority = block.basefee / 10;
        uint256 maxFee = block.basefee * 2 + priority;
        if (maxFee == 0) maxFee = 50_000_000;
        ops = new PackedUserOperation[](1);
        ops[0] = PackedUserOperation({
            sender: account,
            nonce: IEntryPointV07(Mainnet.ENTRY_POINT).getNonce(account, 0),
            initCode: "",
            callData: callData,
            accountGasLimits: bytes32((uint256(150_000) << 128) | 150_000),
            preVerificationGas: 60_000,
            gasFees: bytes32((priority << 128) | maxFee),
            paymasterAndData: abi.encodePacked(Mainnet.PAYMASTER, uint128(120_000), uint128(80_000)),
            signature: ""
        });
    }
}
