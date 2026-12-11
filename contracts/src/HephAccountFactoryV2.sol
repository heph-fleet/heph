// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {HephAccountV2} from "./HephAccountV2.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";

/**
 * @title HephAccountFactoryV2
 * @notice Deterministic CREATE2 factory for `HephAccountV2`.
 */
contract HephAccountFactoryV2 {
    address public immutable entryPoint;
    address public immutable registry;
    address public immutable usdg;
    address public immutable paymaster;

    event AccountCreated(address indexed account, address indexed owner, address sessionKey, uint256 salt);

    error ZeroAddress();

    constructor(address _entryPoint, address _registry, address _usdg, address _paymaster) {
        if (_entryPoint == address(0) || _registry == address(0) || _usdg == address(0) || _paymaster == address(0)) {
            revert ZeroAddress();
        }
        entryPoint = _entryPoint;
        registry = _registry;
        usdg = _usdg;
        paymaster = _paymaster;
    }

    /// @notice The address an account will have, before or after it is deployed.
    function getAddress(address owner, address sessionKey, uint48 validUntil, uint48 validAfter, uint256 salt)
        public
        view
        returns (address)
    {
        bytes32 codeHash = keccak256(
            bytes.concat(
                type(HephAccountV2).creationCode,
                abi.encode(entryPoint, registry, usdg, paymaster, owner, sessionKey, validUntil, validAfter)
            )
        );
        return Create2.computeAddress(bytes32(salt), codeHash, address(this));
    }

    /// @notice Deploys the account, or returns it when it already exists.
    function createAccount(address owner, address sessionKey, uint48 validUntil, uint48 validAfter, uint256 salt)
        external
        returns (HephAccountV2 account)
    {
        address predicted = getAddress(owner, sessionKey, validUntil, validAfter, salt);
        if (predicted.code.length > 0) return HephAccountV2(payable(predicted));

        account = new HephAccountV2{salt: bytes32(salt)}(
            entryPoint, registry, usdg, paymaster, owner, sessionKey, validUntil, validAfter
        );
        // forge-lint: disable-next-line(reentrancy-events)
        emit AccountCreated(address(account), owner, sessionKey, salt);
    }
}
