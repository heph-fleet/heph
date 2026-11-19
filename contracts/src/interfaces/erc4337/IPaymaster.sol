// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {PackedUserOperation} from "./PackedUserOperation.sol";

enum PostOpMode {
    opSucceeded,
    opReverted,
    postOpReverted
}

/**
 * @title IPaymaster
 * @notice ERC-4337 v0.7 Paymaster interface.
 */
interface IPaymaster {
    /**
     * @notice Validates whether the Paymaster is willing to pay gas for this UserOperation.
     * @param userOp The UserOperation being validated.
     * @param userOpHash Hash of the UserOperation.
     * @param maxCost Maximum gas cost that may be covered (in wei).
     * @return context Contextual data forwarded to `postOp`.
     * @return validationData Packed validation data (authorizer, validUntil, validAfter).
     */
    function validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 maxCost)
        external
        view
        returns (bytes memory context, uint256 validationData);

    /**
     * @notice Charges the gas cost after the UserOp is executed by the EntryPoint.
     * @param mode UserOp execution status (success or revert).
     * @param context Context data from `validatePaymasterUserOp`.
     * @param actualGasCost Actual gas cost used (in wei).
     * @param actualUserOpFeePerGas Actual gas price per unit of gas.
     */
    function postOp(PostOpMode mode, bytes calldata context, uint256 actualGasCost, uint256 actualUserOpFeePerGas)
        external;
}
