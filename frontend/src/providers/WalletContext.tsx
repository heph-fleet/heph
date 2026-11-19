"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  type ReactNode,
} from "react";
import type { Address } from "viem";
import { useAccount, useDisconnect, useSwitchChain, useChainId, useSignMessage } from "wagmi";
import {
  useConnectModal,
  useAccountModal,
  useChainModal,
  type AuthenticationStatus,
} from "@rainbow-me/rainbowkit";
import { defaultChain, getActiveChain, type SupportedChain } from "@heph/shared/chains";
import {
  fetchSiweNonce,
  verifySiwe,
  fetchAuthMe,
  logoutAuth,
  clearStoredSessionToken,
} from "@/lib/api";

interface WalletContextType {
  isConnected: boolean;
  address?: string;
  isDemo: boolean;
  chainId?: number;
  isWrongNetwork: boolean;
  targetChainId: number;
  targetChain: SupportedChain;
  switchToTargetChain: () => Promise<void>;
  connectWallet: () => Promise<void>;
  connectDemo: () => void;
  disconnectWallet: () => Promise<void>;
  toggleWallet: () => Promise<void>;
  isConnecting: boolean;
  isAuthenticated: boolean;
  isAuthenticating: boolean;
  authError: string | null;
  signInWithEthereum: (targetAddress?: string) => Promise<boolean>;
  openConnectModal?: () => void;
  openAccountModal?: () => void;
  openChainModal?: () => void;
}

const initialTargetChain = getActiveChain();

const WalletContext = createContext<WalletContextType>({
  isConnected: false,
  isDemo: false,
  isWrongNetwork: false,
  targetChainId: initialTargetChain.id,
  targetChain: initialTargetChain,
  switchToTargetChain: async () => {},
  connectWallet: async () => {},
  connectDemo: () => {},
  disconnectWallet: async () => {},
  toggleWallet: async () => {},
  isConnecting: false,
  isAuthenticated: false,
  isAuthenticating: false,
  authError: null,
  signInWithEthereum: async () => false,
});

export const DEMO_OPERATOR_ADDRESS = "0x7a3f5b8921e4c91e772183c51029ea90c91e8841";

interface WalletProviderProps {
  children: ReactNode;
  externalAuthStatus?: AuthenticationStatus;
  setExternalAuthStatus?: (status: AuthenticationStatus) => void;
}

export function WalletProvider({
  children,
  externalAuthStatus,
  setExternalAuthStatus,
}: WalletProviderProps) {
  const { address: wagmiAddress, isConnected: wagmiConnected, chain, isConnecting } = useAccount();
  const currentChainId = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const { disconnectAsync: wagmiDisconnectAsync } = useDisconnect();
  const { signMessageAsync } = useSignMessage();

  // RainbowKit Modals Hooks
  const { openConnectModal } = useConnectModal();
  const { openAccountModal } = useAccountModal();
  const { openChainModal } = useChainModal();

  const [demoConnected, setDemoConnected] = useState<boolean>(false);
  const [internalIsAuthenticated, setInternalIsAuthenticated] = useState<boolean>(false);
  const [isAuthenticating, setIsAuthenticating] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [explicitlyDisconnected, setExplicitlyDisconnected] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      try {
        return localStorage.getItem("heph_disconnected") === "1";
      } catch {
        return false;
      }
    }
    return false;
  });

  const isAuthenticated = externalAuthStatus
    ? externalAuthStatus === "authenticated"
    : internalIsAuthenticated;

  const setAuthStatusState = useCallback(
    (status: boolean) => {
      setInternalIsAuthenticated(status);
      if (setExternalAuthStatus) {
        setExternalAuthStatus(status ? "authenticated" : "unauthenticated");
      }
    },
    [setExternalAuthStatus],
  );

  // If the user previously explicitly pressed disconnect, make sure wagmi stays disconnected
  useEffect(() => {
    if (explicitlyDisconnected && wagmiConnected) {
      wagmiDisconnectAsync().catch(() => {});
      setAuthStatusState(false);
    }
  }, [explicitlyDisconnected, wagmiConnected, wagmiDisconnectAsync, setAuthStatusState]);

  const targetChain = useMemo(() => getActiveChain(), []);
  const targetChainId = targetChain.id;
  const isWrongNetwork =
    !explicitlyDisconnected &&
    wagmiConnected &&
    (chain?.id !== targetChainId || currentChainId !== targetChainId);

  const switchToTargetChain = useCallback(async () => {
    if (switchChainAsync) {
      try {
        await switchChainAsync({ chainId: targetChainId });
      } catch (err) {
        console.error("Failed to switch network to target chain:", err);
      }
    }
  }, [switchChainAsync, targetChainId]);

  // Check the backend session when the browser wallet connects or switches accounts
  useEffect(() => {
    if (explicitlyDisconnected || !wagmiConnected || !wagmiAddress) {
      setAuthStatusState(false);
      return;
    }

    let isMounted = true;
    fetchAuthMe().then((res) => {
      if (isMounted) {
        if (res.authenticated && res.address?.toLowerCase() === wagmiAddress.toLowerCase()) {
          setAuthStatusState(true);
        } else {
          clearStoredSessionToken();
          setAuthStatusState(false);
        }
      }
    });

    return () => {
      isMounted = false;
    };
  }, [wagmiConnected, wagmiAddress, explicitlyDisconnected, setAuthStatusState]);

  // Manual/fallback SIWE (EIP-4361) authentication
  const signInWithEthereum = useCallback(
    async (targetAddress?: string): Promise<boolean> => {
      const activeAddress = targetAddress || wagmiAddress;
      if (!activeAddress) {
        setAuthError("Please connect your browser wallet first.");
        return false;
      }

      try {
        setIsAuthenticating(true);
        setAuthError(null);

        // 1. Fetch the one-time nonce from the server
        const nonce = await fetchSiweNonce();

        // 2. Build the standard EIP-4361 SIWE message
        const domain = typeof window !== "undefined" ? window.location.host : "localhost:3000";
        const uri =
          typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
        const issuedAt = new Date().toISOString();
        const chainId = currentChainId || defaultChain.id;
        const message =
          `${domain} wants you to sign in with your Ethereum account:\n` +
          `${activeAddress}\n\n` +
          `Sign in to HEPH Fleet Pro Dashboard.\n\n` +
          `URI: ${uri}\n` +
          `Version: 1\n` +
          `Chain ID: ${chainId}\n` +
          `Nonce: ${nonce}\n` +
          `Issued At: ${issuedAt}`;

        // 3. Ask the user's browser wallet to sign the EIP-4361 message
        const signature = await signMessageAsync({
          message,
          account: activeAddress as Address,
        });

        // 4. Send to the backend for verification
        await verifySiwe(message, signature);

        setAuthStatusState(true);
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "SIWE authentication failed";
        console.error("SIWE error:", err);
        setAuthError(msg);
        return false;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [wagmiAddress, currentChainId, signMessageAsync, setAuthStatusState],
  );

  // Connect wallet using the RainbowKit modal
  const connectWallet = useCallback(async () => {
    try {
      setDemoConnected(false);
      try {
        sessionStorage.removeItem("heph_w");
        localStorage.removeItem("heph_disconnected");
      } catch {
        // ignore
      }
      setExplicitlyDisconnected(false);

      if (!wagmiConnected) {
        if (openConnectModal) {
          openConnectModal();
          return;
        }
      }

      // If already connected but not yet signed in with SIWE
      if (wagmiAddress && !isAuthenticated) {
        await signInWithEthereum(wagmiAddress);
      }
    } catch (err: unknown) {
      console.error("Wallet connection error:", err);
    }
  }, [wagmiConnected, wagmiAddress, openConnectModal, isAuthenticated, signInWithEthereum]);

  // Explicit demo fallback if the user deliberately chose the demo preview
  const connectDemo = useCallback(() => {
    setDemoConnected(true);
    try {
      sessionStorage.setItem("heph_w", "1");
      localStorage.removeItem("heph_disconnected");
    } catch {
      // ignore
    }
    setExplicitlyDisconnected(false);
  }, []);

  const disconnectWallet = useCallback(async () => {
    setDemoConnected(false);
    try {
      sessionStorage.removeItem("heph_w");
      localStorage.setItem("heph_disconnected", "1");
    } catch {
      // ignore
    }
    setExplicitlyDisconnected(true);
    clearStoredSessionToken();
    await logoutAuth();
    setAuthStatusState(false);
    if (wagmiConnected) {
      try {
        await wagmiDisconnectAsync();
      } catch {
        // ignore
      }
    }
  }, [wagmiConnected, wagmiDisconnectAsync, setAuthStatusState]);

  const toggleWallet = useCallback(async () => {
    if (demoConnected) {
      await disconnectWallet();
      return;
    }
    if (explicitlyDisconnected || !wagmiConnected) {
      try {
        localStorage.removeItem("heph_disconnected");
      } catch {
        // ignore
      }
      setExplicitlyDisconnected(false);
      if (openConnectModal) {
        openConnectModal();
      } else {
        await connectWallet();
      }
      return;
    }
    if (isWrongNetwork) {
      if (openChainModal) {
        openChainModal();
      } else {
        await switchToTargetChain();
      }
      return;
    }
    if (!isAuthenticated) {
      await signInWithEthereum();
      return;
    }
    if (openAccountModal) {
      openAccountModal();
    } else {
      await disconnectWallet();
    }
  }, [
    demoConnected,
    explicitlyDisconnected,
    wagmiConnected,
    isWrongNetwork,
    isAuthenticated,
    openConnectModal,
    openChainModal,
    openAccountModal,
    connectWallet,
    switchToTargetChain,
    signInWithEthereum,
    disconnectWallet,
  ]);

  const isConnected = !explicitlyDisconnected && (wagmiConnected || demoConnected);
  const address = explicitlyDisconnected
    ? undefined
    : wagmiAddress || (demoConnected ? DEMO_OPERATOR_ADDRESS : undefined);
  const isDemo = !explicitlyDisconnected && demoConnected && !wagmiConnected;

  return (
    <WalletContext.Provider
      value={{
        isConnected,
        address,
        isDemo,
        chainId: currentChainId,
        isWrongNetwork,
        targetChainId,
        targetChain,
        switchToTargetChain,
        connectWallet,
        connectDemo,
        disconnectWallet,
        toggleWallet,
        isConnecting,
        isAuthenticated,
        isAuthenticating,
        authError,
        signInWithEthereum,
        openConnectModal,
        openAccountModal,
        openChainModal,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  return useContext(WalletContext);
}
