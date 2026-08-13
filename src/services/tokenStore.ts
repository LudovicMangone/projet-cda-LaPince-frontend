// The access token lives in module memory only — never in localStorage, which
// any script running on the page can read (XSS). It vanishes on page reload;
// the HttpOnly refresh cookie then restores the session (see AuthContext).
let accessToken: string | null = null;

export function getAccessToken(): string | null {
	return accessToken;
}

export function setAccessToken(token: string | null): void {
	accessToken = token;
}
