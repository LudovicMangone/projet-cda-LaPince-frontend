import { createContext, useContext, useEffect, useState } from "react";
import type { LoginPayload, RegisterPayload } from "@/services/api";
import {
	apiLogin,
	apiLogout,
	apiMe,
	apiRefresh,
	apiRegister,
} from "@/services/api";
import { setAccessToken } from "@/services/tokenStore";
import type { User } from "@/types";

// ── Context type ─────────────────────────────────────────────────────────────

type AuthContextType = {
	user: User | null;
	isLoading: boolean;
	login: (payload: LoginPayload) => Promise<void>;
	logout: () => Promise<void>;
	register: (payload: RegisterPayload) => Promise<void>;
};

// ── Context ──────────────────────────────────────────────────────────────────

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ── Provider ─────────────────────────────────────────────────────────────────

type AuthProviderProps = {
	children: React.ReactNode;
};

export function AuthProvider({ children }: AuthProviderProps) {
	const [user, setUser] = useState<User | null>(null);
	// true until we know whether a session exists (first render)
	const [isLoading, setIsLoading] = useState(true);

	// Session restore on mount: the HttpOnly cookie is invisible to JS, so the
	// only way to know whether a session exists is to ask the server
	// (POST /refresh -> fresh access token, then GET /me hydrates the user).
	useEffect(() => {
		apiRefresh()
			.then((token) => {
				if (!token) return null; // no session: visitor is not logged in
				return apiMe().then(({ user }) => setUser(user));
			})
			.catch(() => {
				setAccessToken(null);
			})
			.finally(() => setIsLoading(false));
	}, []);

	// Definitive 401s (failed refresh): silent logout
	useEffect(() => {
		function handleUnauthorized() {
			setAccessToken(null);
			setUser(null);
		}
		window.addEventListener("auth:unauthorized", handleUnauthorized);
		return () =>
			window.removeEventListener("auth:unauthorized", handleUnauthorized);
	}, []);

	// Login: access token goes to memory, refresh token arrives as an
	// HttpOnly cookie set by the API
	async function login(payload: LoginPayload) {
		const { user, token } = await apiLogin(payload);
		setAccessToken(token);
		setUser(user);
	}

	// Logout: the API revokes the session in DB, then we drop the memory token
	async function logout() {
		await apiLogout().catch(() => {
			// Log out client-side even if the request fails
		});
		setAccessToken(null);
		setUser(null);
	}

	// Register: auto-login, same mechanics as login
	async function register(payload: RegisterPayload) {
		const { user, token } = await apiRegister(payload);
		setAccessToken(token);
		setUser(user);
	}

	const value = {
		user,
		isLoading,
		login,
		logout,
		register,
	};

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// ── Custom hook ───────────────────────────────────────────────────────────────

// Gives any component access to the auth box
export function useAuth() {
	const context = useContext(AuthContext);
	if (!context) {
		throw new Error("useAuth must be used inside an AuthProvider");
	}
	return context;
}
