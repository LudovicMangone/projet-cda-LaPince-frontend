import { toast } from "sonner";
import type {
	CategoriesResponse,
	ICategories,
	LoginResponse,
	UserResponse,
} from "@/types";
import type { Alert, UpdateAlertPayload } from "@/types/alert";
import type { BudgetSummary } from "@/types/budget";
import type {
	CreateOperationPayload,
	IOperation,
	IOperationsResponse,
} from "@/types/operations";
import type {
	CreateProjectPayload,
	IDashboardProject,
	IParticipant,
	IProjectsDashboardResponse,
	UpdateProjectParticipantsResponse,
	UpdateProjectPayload,
	UpdateProjectResponse,
} from "@/types/project";
import type { Reimbursement } from "@/types/reimbursement";
import { getAccessToken, setAccessToken } from "./tokenStore";

const BASE_URL = import.meta.env.VITE_API_URL;

// ── Payloads ────────────────────────────────────────────────────────────────

// Data sent to POST /api/auth/register
export type RegisterPayload = {
	name: string;
	email: string;
	password: string;
};

// Data sent to POST /api/auth/login
export type LoginPayload = {
	email: string;
	password: string;
};

// ── Helpers ─────────────────────────────────────────────────────────────────

// L'access token est lu depuis le store EN MÉMOIRE (voir tokenStore.ts),
// plus jamais depuis localStorage — un script injecté ne peut plus le voler.
function getToken(): string | null {
	return getAccessToken();
}

// Builds fetch headers, with Authorization if needed
function buildHeaders(withAuth = false): HeadersInit {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	if (withAuth) {
		const token = getToken();
		if (token) headers.Authorization = `Bearer ${token}`;
	}
	return headers;
}

// ── Session refresh ──────────────────────────────────────────────────────────

// Une seule promesse partagée pour tous les appels concurrents ("single-flight").
// Sans elle : deux requêtes qui expirent en même temps déclencheraient DEUX
// appels /refresh, et la rotation ferait échouer le second (chaque refresh
// token n'est valable qu'une seule fois).
let refreshPromise: Promise<string | null> | null = null;

// Échange le cookie de session (HttpOnly, joint par credentials: "include")
// contre un nouvel access token. Retourne null s'il n'y a pas de session
// valide — ce n'est pas une erreur, juste "non connecté".
export async function apiRefresh(): Promise<string | null> {
	if (!refreshPromise) {
		refreshPromise = (async () => {
			try {
				// fetch nu, PAS authFetch : cette route s'authentifie par le cookie,
				// et passer par authFetch créerait un cycle refresh -> 401 -> refresh
				const res = await fetch(`${BASE_URL}/api/auth/refresh`, {
					method: "POST",
					credentials: "include",
				});
				if (!res.ok) {
					setAccessToken(null);
					return null;
				}
				const data = (await res.json()) as { token: string };
				setAccessToken(data.token);
				return data.token;
			} catch {
				return null;
			} finally {
				// Libère le slot pour le PROCHAIN cycle d'expiration (dans ~15 min)
				refreshPromise = null;
			}
		})();
	}
	return refreshPromise;
}

// Wrapper des appels authentifiés : si la réponse est 401 (access token expiré
// — il ne vit que 15 minutes), on tente UN refresh puis on rejoue la requête
// UNE seule fois. L'utilisateur ne voit rien : pas de déconnexion, pas d'écran
// de login, la requête aboutit simplement quelques millisecondes plus tard.
export async function authFetch(
	input: string,
	init: RequestInit = {},
): Promise<Response> {
	const res = await fetch(input, { ...init, headers: buildHeaders(true) });
	if (res.status !== 401) {
		return res;
	}

	const newToken = await apiRefresh();
	if (!newToken) {
		// Pas de session à rafraîchir : on laisse le 401 original suivre son
		// cours (handleResponse déclenchera la déconnexion propre)
		return res;
	}

	// buildHeaders relit le store : il contient maintenant le token frais
	return fetch(input, { ...init, headers: buildHeaders(true) });
}

async function handleResponse<T>(
	res: Response,
	skipUnauthorized: boolean = false,
): Promise<T> {
	if (res.status === 401 && !skipUnauthorized) {
		// Token expired — notify the app to log out
		toast.error("Votre session a expiré. Veuillez vous reconnecter.");
		window.dispatchEvent(new Event("auth:unauthorized"));
	}

	if (!res.ok) {
		switch (res.status) {
			case 429:
				toast.error(
					"Vous avez effectué trop de requêtes. Réessayez dans quelques minutes.",
				);
				break;

			case 500:
				toast.error(
					"Une erreur inattendue est survenue. Veuillez réessayer plus tard.",
				);
				break;
		}

		const error = await res.json().catch(() => ({ error: res.statusText }));
		throw error;
	}
	if (res.status === 204) {
		return undefined as T;
	}
	return res.json();
}

// Throws 204 if deletion is done
async function handleDeleteResponse(res: Response): Promise<number> {
	if (res.status === 401) {
		toast.error("Votre session a expiré. Veuillez vous reconnecter.");
		window.dispatchEvent(new Event("auth:unauthorized"));
	}

	if (!res.ok) {
		switch (res.status) {
			case 429:
				toast.error(
					"Vous avez effectué trop de requêtes. Réessayez dans quelques minutes.",
				);
				break;

			case 500:
				toast.error(
					"Une erreur inattendue est survenue. Veuillez réessayer plus tard.",
				);
				break;
		}

		const error = await res.json().catch(() => ({
			error: res.statusText,
		}));

		throw error;
	}

	if (res.status === 204) {
		return res.status;
	}
	return res.json();
}

// ── Auth endpoints ───────────────────────────────────────────────────────────

export async function apiRegister(
	payload: RegisterPayload,
): Promise<UserResponse> {
	const res = await fetch(`${BASE_URL}/api/auth/register`, {
		method: "POST",
		headers: buildHeaders(),
		// credentials: "include" — sans lui, le navigateur IGNORERAIT le
		// Set-Cookie de session renvoyé par l'API (domaine différent du front)
		credentials: "include",
		body: JSON.stringify(payload),
	});
	return handleResponse(res);
}

export async function apiLogin(payload: LoginPayload): Promise<LoginResponse> {
	const res = await fetch(`${BASE_URL}/api/auth/login`, {
		method: "POST",
		headers: buildHeaders(),
		credentials: "include", // accepte le cookie de session posé par l'API
		body: JSON.stringify(payload),
	});
	return handleResponse(res, true);
}

export async function apiLogout(): Promise<void> {
	// credentials: "include" est ESSENTIEL ici : c'est le cookie qui identifie
	// la session à révoquer en base. Pas de header Authorization nécessaire —
	// la route ne le lit pas (et l'access token est peut-être déjà expiré).
	const res = await fetch(`${BASE_URL}/api/auth/logout`, {
		credentials: "include",
		method: "POST",
	});
	return handleResponse(res);
}

export async function apiMe(): Promise<UserResponse> {
	const res = await authFetch(`${BASE_URL}/api/auth/me`, {
		method: "GET",
	});
	return handleResponse(res);
}

// ── Projects endpoints ───────────────────────────────────────────────────────

export async function apiGetProjects(
	cursor?: number,
): Promise<IProjectsDashboardResponse> {
	const url = cursor
		? `${BASE_URL}/api/projects?cursor=${cursor}`
		: `${BASE_URL}/api/projects`;

	const res = await authFetch(url, {
		method: "GET",
	});
	return handleResponse(res);
}

export async function apiCreateProject(
	payload: CreateProjectPayload,
): Promise<{ project: IDashboardProject }> {
	const res = await authFetch(`${BASE_URL}/api/projects`, {
		method: "POST",
		body: JSON.stringify(payload),
	});
	return handleResponse(res);
}

export async function apiUpdateProject(
	projectId: number,
	payload: UpdateProjectPayload,
): Promise<UpdateProjectResponse> {
	const res = await authFetch(`${BASE_URL}/api/projects/${projectId}`, {
		method: "PATCH",
		body: JSON.stringify(payload),
	});
	return handleResponse<UpdateProjectResponse>(res);
}

export async function apiUpdateParticipantsProject(
	projectId: number,
	payload: IParticipant[],
): Promise<UpdateProjectParticipantsResponse> {
	const res = await authFetch(
		`${BASE_URL}/api/projects/${projectId}/participants`,
		{
			method: "PATCH",
			body: JSON.stringify(payload),
		},
	);
	return handleResponse<UpdateProjectParticipantsResponse>(res);
}

export async function apiDeleteProject(projectId: number): Promise<number> {
	const res = await authFetch(`${BASE_URL}/api/projects/${projectId}`, {
		method: "DELETE",
	});
	return handleDeleteResponse(res);
}

// ── Budget endpoints ─────────────────────────────────────────────────────────

export async function apiGetBudgets(projectId: number): Promise<BudgetSummary> {
	const res = await authFetch(`${BASE_URL}/api/projects/${projectId}/budgets`, {
		method: "GET",
	});
	return handleResponse<BudgetSummary>(res);
}

// ── Balance endpoints ────────────────────────────────────────────────────────

export async function apiGetBalance(
	projectId: number,
): Promise<Reimbursement[]> {
	const res = await authFetch(`${BASE_URL}/api/projects/${projectId}/balance`, {
		method: "GET",
	});
	return handleResponse<Reimbursement[]>(res);
}

// ── Category endpoints ───────────────────────────────────────────────────────────

export async function apiGetCategories(): Promise<ICategories[]> {
	// Route publique : fetch simple, pas besoin du wrapper authentifié
	const res = await fetch(`${BASE_URL}/api/categories`, {
		method: "GET",
		headers: buildHeaders(false),
	});
	const data = await handleResponse<CategoriesResponse>(res);
	return data.categories;
}

// ── Operation endpoints ───────────────────────────────────────────────────────────

export async function apiGetOperations(
	projectId: number,
): Promise<IOperation[]> {
	const res = await authFetch(
		`${BASE_URL}/api/projects/${projectId}/operations`,
		{
			method: "GET",
		},
	);
	const data = await handleResponse<IOperationsResponse>(res);
	return data.operations;
}

export async function apiDeleteOperation(
	operationId: number,
	projectId: number,
): Promise<void> {
	const res = await authFetch(
		`${BASE_URL}/api/projects/${projectId}/operations/${operationId}`,
		{
			method: "DELETE",
		},
	);
	return handleResponse<void>(res);
}

export async function apiCreateOperation(
	operationPayload: CreateOperationPayload,
): Promise<IOperation> {
	const projectId = operationPayload.projectId;
	const res = await authFetch(
		`${BASE_URL}/api/projects/${projectId}/operations`,
		{
			method: "POST",
			body: JSON.stringify(operationPayload),
		},
	);

	const data = await handleResponse<{ operation: IOperation }>(res);
	return data.operation;
}

export async function apiUpdateOperation(
	operationId: number,
	operationPayload: CreateOperationPayload,
): Promise<IOperation> {
	const projectId = operationPayload.projectId;
	const res = await authFetch(
		`${BASE_URL}/api/projects/${projectId}/operations/${operationId}`,
		{
			method: "PATCH",
			body: JSON.stringify(operationPayload),
		},
	);
	const data = await handleResponse<{ operation: IOperation }>(res);
	return data.operation;
}
// ── Global balance endpoint ──────────────────────────────────────────────────

export type GlobalBalance = {
	toDo: number;
	toReceive: number;
	netBalance: number;
};

export async function apiGetGlobalBalance(): Promise<GlobalBalance> {
	const res = await authFetch(`${BASE_URL}/api/balance`, {
		method: "GET",
	});
	return handleResponse<GlobalBalance>(res);
}

// ── Alert endpoints ──────────────────────────────────────────────────────────

export async function apiGetAlerts(): Promise<Alert[]> {
	const res = await authFetch(`${BASE_URL}/api/alertes`, {
		method: "GET",
	});
	const data = await handleResponse<{ alerts: Alert[] }>(res);
	return data.alerts;
}

export async function apiGetProjectAlerts(projectId: number): Promise<Alert[]> {
	const res = await authFetch(`${BASE_URL}/api/projects/${projectId}/alertes`, {
		method: "GET",
	});
	const data = await handleResponse<{ alerts: Alert[] }>(res);
	return data.alerts;
}

export async function apiMarkAlertAsRead(
	alertId: number,
	payload: UpdateAlertPayload,
): Promise<Alert> {
	const res = await authFetch(`${BASE_URL}/api/alertes/${alertId}`, {
		method: "PATCH",
		body: JSON.stringify(payload),
	});
	return handleResponse<Alert>(res);
}
