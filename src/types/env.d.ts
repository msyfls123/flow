declare namespace App {
	interface Locals {
		title?: string | null;
		user: import('../server/auth').FlowUser | null;
	}
}
