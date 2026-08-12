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
	// true tant qu'on ne sait pas si une session existe (premier rendu)
	const [isLoading, setIsLoading] = useState(true);

	// Au montage : restauration de session via le cookie HttpOnly.
	// AVANT : on lisait le token dans localStorage. MAINTENANT : le cookie est
	// illisible côté JavaScript (c'est voulu) — la seule façon de savoir si une
	// session existe est de demander au serveur : POST /refresh échange le
	// cookie contre un access token neuf, puis GET /me hydrate l'utilisateur.
	useEffect(() => {
		apiRefresh()
			.then((token) => {
				if (!token) return null; // pas de session : visiteur non connecté
				return apiMe().then(({ user }) => setUser(user));
			})
			.catch(() => {
				// Session invalide ou API injoignable — on reste déconnecté
				setAccessToken(null);
			})
			.finally(() => setIsLoading(false));
	}, []);

	// Écoute les 401 définitifs (refresh échoué) : déconnexion silencieuse
	useEffect(() => {
		function handleUnauthorized() {
			setAccessToken(null);
			setUser(null);
		}
		window.addEventListener("auth:unauthorized", handleUnauthorized);
		return () =>
			window.removeEventListener("auth:unauthorized", handleUnauthorized);
	}, []);

	// Connexion : l'access token part EN MÉMOIRE (jamais localStorage), le
	// refresh token arrive tout seul en cookie HttpOnly posé par l'API
	async function login(payload: LoginPayload) {
		const { user, token } = await apiLogin(payload);
		setAccessToken(token);
		setUser(user);
	}

	// Déconnexion : l'API révoque la session EN BASE (le cookie volé éventuel
	// devient inutilisable), puis on jette le token mémoire
	async function logout() {
		await apiLogout().catch(() => {
			// Même si la requête échoue, on se déconnecte localement
		});
		setAccessToken(null);
		setUser(null);
	}

	// Inscription : connexion automatique, même mécanique que login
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
