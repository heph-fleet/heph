"""SDK client-level errors (failures that can be prevented before sending a transaction)."""


class HephError(Exception):
    """Base of all HEPH SDK errors."""


class ChainNotConfigured(HephError):
    """On-chain operations require `rpc_url` (and, for swaps, `bundler_url`)."""


class RegistrationMismatch(HephError):
    """On-chain data (registry/account) does not match the machine identity in the SDK."""


class MachineFrozenError(HephError):
    """The machine or its fleet is frozen (Kill Switch); the swap would certainly be rejected by the hook."""


class InsufficientGasFunds(HephError):
    """Account ETH balance + EntryPoint deposit is not enough to prefund the UserOperation."""


class RpcError(HephError):
    """The chain RPC is unreachable or its chain ID does not match the configured chain."""
