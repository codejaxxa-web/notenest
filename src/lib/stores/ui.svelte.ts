class UiStore {
	installOpen = $state(false);

	openInstall() {
		this.installOpen = true;
	}

	closeInstall() {
		this.installOpen = false;
	}
}

export const uiStore = new UiStore();
