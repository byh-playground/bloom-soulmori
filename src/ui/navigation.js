export class Navigation {
    static routeNow() {
        return location.hash.slice(1) || '/';
    }
    static openPanelRoute(action) {
        const path =
            action === 'equipment'
                ? Navigation.routeNow() === '/forge'
                    ? '/forge'
                    : '/equipment'
                : '/';
        history.replaceState(null, '', '#' + path);
    }
    static raidRoute(r) {
        return /^\/raid\/([1-9]\d*)$/.exec(r);
    }
    constructor(options) {
        this.#ports = options;
    }
    #ports;
    routeTo(path, replace = false, state = null) {
        const { community, laboratory, appMode, renderMenu } = this.#ports;
        if (community && path === '/') return community.requestReturn();
        if (community?.surface === 'panel' && !['/equipment', '/forge'].includes(path)) return;
        if (laboratory) {
            const u = new URL(location.href);
            u.search = '';
            u.hash = path;
            location.href = u.href;
            return;
        }
        if (Navigation.routeNow() === path) {
            if (appMode === 'menu') renderMenu();
            return;
        }
        this.#changeLocation(path, replace, state);
    }
    #changeLocation(path, replace, state) {
        const { appMode, renderMenu } = this.#ports;
        if (replace) {
            history.replaceState(state, '', '#' + path);
            if (appMode === 'menu' && !Navigation.raidRoute(path)) renderMenu();
            else location.reload();
        } else if (state && appMode === 'menu') {
            history.pushState(state, '', '#' + path);
            renderMenu();
            this.focusMenuHeading(path);
        } else location.hash = path;
    }
    focusMenuHeading(path) {
        const { shellContent } = this.#ports;
        if (path === '/') shellContent.querySelector('.main-play')?.focus();
        else if (path === '/dungeons') document.getElementById('replay-title')?.focus();
        else document.getElementById('app-title')?.focus();
    }
}

export const routeNow = Navigation.routeNow,
    raidRoute = Navigation.raidRoute,
    openPanelRoute = Navigation.openPanelRoute;
export function createNavigation(options) {
    const owner = new Navigation(options);
    return {
        routeTo: owner.routeTo.bind(owner),
        focusMenuHeading: owner.focusMenuHeading.bind(owner),
    };
}
