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

// Access token read from the in-memory store — never from localStorage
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

// Single-flight: concurrent 401s share ONE refresh call — rotation makes each
// refresh token single-use, so parallel refreshes would kill the session.
let refreshPromise: Promise<string | null> | null = null;

// Exchanges the HttpOnly session cookie for a fresh access token.
// Returns null when there is no valid session (not an error — just logged out).
export async function apiRefresh(): Promise<string | null> {
	if (!refreshPromise) {
		refreshPromise = (async () => {
			try {
				// Plain fetch: going through authFetch here would loop refresh -> 401 -> refresh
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
				refreshPromise = null;
			}
		})();
	}
	return refreshPromise;
}

// Wrapper for authenticated calls: on 401 (expired access token), try ONE
// refresh then replay the request once — invisible to the user.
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
		// No session to refresh: let the original 401 trigger the clean logout
		return res;
	}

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
		// Without credentials the browser would ignore the cross-site Set-Cookie
		credentials: "include",
		body: JSON.stringify(payload),
	});
	return handleResponse(res);
}

export async function apiLogin(payload: LoginPayload): Promise<LoginResponse> {
	const res = await fetch(`${BASE_URL}/api/auth/login`, {
		method: "POST",
		headers: buildHeaders(),
		credentials: "include", // accept the session cookie set by the API
		body: JSON.stringify(payload),
	});
	return handleResponse(res, true);
}

export async function apiLogout(): Promise<void> {
	// The cookie identifies the session to revoke — no Authorization needed
	// (the access token may already be expired anyway)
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
	// Public route: plain fetch, no need for the authenticated wrapper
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
