// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {
    MessagingParams,
    MessagingReceipt,
    MessagingFee,
    Origin
} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {IOAppReceiver} from "@layerzerolabs/oapp-evm/contracts/oapp/interfaces/IOAppReceiver.sol";

/**
 * @title MockEndpointV2
 * @notice Realistic LayerZero EndpointV2 mock for local Foundry testing of OApps.
 */
contract MockEndpointV2 {
    uint32 public immutable eid;
    address public delegate;
    address public lzTokenAddress;
    uint64 public nonce;

    mapping(uint32 => address) public destinationEndpoints;

    event SendCalled(uint32 dstEid, bytes32 receiver, bytes message);

    constructor(uint32 _eid) {
        eid = _eid;
    }

    function setDelegate(address _delegate) external {
        delegate = _delegate;
    }

    function setDestEndpoint(uint32 _dstEid, address _endpoint) external {
        destinationEndpoints[_dstEid] = _endpoint;
    }

    function setLzToken(address _token) external {
        lzTokenAddress = _token;
    }

    function lzToken() external view returns (address) {
        return lzTokenAddress;
    }

    function quote(
        MessagingParams calldata,
        /*_params*/
        address /*_sender*/
    )
        external
        pure
        returns (MessagingFee memory)
    {
        return MessagingFee({nativeFee: 0.001 ether, lzTokenFee: 0});
    }

    function send(MessagingParams calldata _params, address payable _refundAddress)
        external
        payable
        returns (MessagingReceipt memory receipt)
    {
        require(msg.value >= 0.001 ether, "InsufficientFee");
        nonce++;
        bytes32 guid = keccak256(abi.encodePacked(eid, _params.dstEid, nonce, _params.receiver));

        emit SendCalled(_params.dstEid, _params.receiver, _params.message);

        if (msg.value > 0.001 ether && _refundAddress != address(0)) {
            _refundAddress.transfer(msg.value - 0.001 ether);
        }

        receipt =
            MessagingReceipt({guid: guid, nonce: nonce, fee: MessagingFee({nativeFee: 0.001 ether, lzTokenFee: 0})});

        address dstEndpoint = destinationEndpoints[_params.dstEid];
        if (dstEndpoint != address(0)) {
            MockEndpointV2(dstEndpoint)
                .deliverMessage(
                    eid,
                    bytes32(uint256(uint160(msg.sender))),
                    address(uint160(uint256(_params.receiver))),
                    guid,
                    _params.message,
                    nonce
                );
        }
    }

    function deliverMessage(
        uint32 _srcEid,
        bytes32 _sender,
        address _receiver,
        bytes32 _guid,
        bytes calldata _message,
        uint64 _nonce
    ) external {
        Origin memory origin = Origin({srcEid: _srcEid, sender: _sender, nonce: _nonce});
        IOAppReceiver(_receiver).lzReceive(origin, _guid, _message, msg.sender, "");
    }
}
