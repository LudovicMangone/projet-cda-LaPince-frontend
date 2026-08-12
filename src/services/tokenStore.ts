// L'access token vit ICI, dans une simple variable de module — plus jamais
// dans localStorage. La différence est fondamentale : localStorage est lisible
// par n'importe quel script qui s'exécute sur la page (une injection XSS y a
// accès), alors qu'une variable de module n'est accessible qu'au code qui
// l'importe explicitement.
//
// Contrepartie assumée : la variable disparaît au rechargement de la page.
// C'est le rôle du refresh token (cookie HttpOnly, invisible au JavaScript)
// de restaurer la session dans ce cas — voir AuthContext (appel apiRefresh au
// montage de l'application).
let accessToken: string | null = null;

export function getAccessToken(): string | null {
	return accessToken;
}

export function setAccessToken(token: string | null): void {
	accessToken = token;
}
