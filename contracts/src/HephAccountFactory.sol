// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {HephAccount} from "./HephAccount.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";

/**
 * @title HephAccountFactory
 * @notice Deterministic factory to deploy `HephAccount` via CREATE2.
 *         Allows predicting the Machine Account address before on-chain deployment.
 */
contract HephAccountFactory {
    address public immutable entryPoint;

    event AccountCreated(address indexed account, address indexed owner, address sessionKey, uint256 salt);

    error ZeroAddress();

    constructor(address _entryPoint) {
        if (_entryPoint == address(0)) revert ZeroAddress();
        entryPoint = _entryPoint;
    }

    /**
     * @notice Produces the init bytecode for the CREATE2 computation.
     */
    function getCreationCode(address owner, address initialSessionKey, uint48 validUntil, uint48 validAfter)
        public
        view
        returns (bytes memory)
    {
        return bytes.concat(
            type(HephAccount).creationCode, abi.encode(entryPoint, owner, initialSessionKey, validUntil, validAfter)
        );
    }

    /**
     * @notice Computes the account's deterministic address before it is deployed.
     */
    function getAddress(address owner, address initialSessionKey, uint48 validUntil, uint48 validAfter, uint256 salt)
        external
        view
        returns (address)
    {
        bytes32 bytecodeHash = keccak256(getCreationCode(owner, initialSessionKey, validUntil, validAfter));
        return Create2.computeAddress(bytes32(salt), bytecodeHash, address(this));
    }

    /**
     * @notice Deploys a new HephAccount instance or returns the existing one if the salt is the same.
     */
    function createAccount(address owner, address initialSessionKey, uint48 validUntil, uint48 validAfter, uint256 salt)
        external
        returns (HephAccount account)
    {
        bytes memory code = getCreationCode(owner, initialSessionKey, validUntil, validAfter);
        bytes32 bytecodeHash = keccak256(code);
        address addr = Create2.computeAddress(bytes32(salt), bytecodeHash, address(this));

        if (addr.code.length > 0) {
            return HephAccount(payable(addr));
        }

        account = new HephAccount{salt: bytes32(salt)}(entryPoint, owner, initialSessionKey, validUntil, validAfter);

        // forge-lint: disable-next-line(reentrancy-events)
        emit AccountCreated(address(account), owner, initialSessionKey, salt);
    }
}
