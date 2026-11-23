/**
 * HEPH Omnichain Machine Passport — LayerZero V2 Configuration
 *
 * Rules:
 * 1. Robinhood Chain is the SSOT (Broadcaster). Destination chain (Arbitrum / Base) is read-only Mirror.
 * 2. Multi-DVN security: MUST configure at least 2 independent DVNs (LayerZero Labs + Independent DVN).
 *    Never use default configuration (avoids LZ Dead DVN).
 * 3. Enforced options: Allocate 200,000 gas for lzReceive to reliably write PassportState.
 */

export const ROBINHOOD_MAINNET_EID = 30416;
export const ROBINHOOD_TESTNET_EID = 40300;
export const ARBITRUM_ONE_EID = 30110;
export const ARBITRUM_SEPOLIA_EID = 40231;
export const BASE_MAINNET_EID = 30184;
export const BASE_SEPOLIA_EID = 40245;

/** Official LayerZero V2 Protocol Deployments on Source and Destination Chains */
export const PROTOCOL_CONFIG = {
  robinhoodMainnet: {
    endpoint: "0x6F475642a6e85809B1c36Fa62763669b1b48DD5B",
    executor: "0x4208D6E27538189bB48E603D6123A94b8Abe0A0b",
    dvns: {
      layerZeroLabs: "0xd01ae6905d48315f7be10c7330aecf8360ef5b12",
      horizen: "0x1258a278519c7f4bd997a9c3bfd4aa802a028d89",
      deutscheTelekom: "0x70f5a195f6da203e839bb5f15e53d3a0fc796925",
    },
  },
  arbitrumOne: {
    endpoint: "0x1a44076050125825900e736c501f859c50fE728c",
    executor: "0x4208D6E27538189bB48E603D6123A94b8Abe0A0b",
    dvns: {
      horizen: "0x19670Df5E16bEa2ba9b9e68b48C054C5bAEa06B8",
      layerZeroLabs: "0x2f55C492897526677C5B68fb199ea31E2c126416",
    },
  },
};

export const robinhoodBroadcaster = {
  eid: ROBINHOOD_MAINNET_EID,
  contractName: "PassportBroadcaster",
};

export const arbitrumMirror = {
  eid: ARBITRUM_ONE_EID,
  contractName: "PassportMirror",
};

export const baseMirror = {
  eid: BASE_MAINNET_EID,
  contractName: "PassportMirror",
};

export const layerZeroConfig = {
  contracts: [
    { contract: robinhoodBroadcaster },
    { contract: arbitrumMirror },
    { contract: baseMirror },
  ],
  connections: [
    {
      from: robinhoodBroadcaster,
      to: arbitrumMirror,
      config: {
        sendConfig: {
          executorConfig: {
            maxMessageSize: 10000,
            executor: PROTOCOL_CONFIG.robinhoodMainnet.executor,
          },
          ulnConfig: {
            confirmations: 15,
            requiredDVNs: [
              PROTOCOL_CONFIG.robinhoodMainnet.dvns.layerZeroLabs,
              PROTOCOL_CONFIG.robinhoodMainnet.dvns.horizen,
            ],
            optionalDVNs: [],
            optionalDVNThreshold: 0,
          },
        },
        receiveConfig: {
          ulnConfig: {
            confirmations: 15,
            requiredDVNs: [
              PROTOCOL_CONFIG.arbitrumOne.dvns.horizen,
              PROTOCOL_CONFIG.arbitrumOne.dvns.layerZeroLabs,
            ],
            optionalDVNs: [],
            optionalDVNThreshold: 0,
          },
        },
        enforcedOptions: [
          {
            msgType: 1,
            gas: 200000,
            value: 0,
          },
        ],
      },
    },
    {
      from: arbitrumMirror,
      to: robinhoodBroadcaster,
      config: {
        enforcedOptions: [
          {
            msgType: 1,
            gas: 200000,
            value: 0,
          },
        ],
      },
    },
  ],
};

export default layerZeroConfig;
