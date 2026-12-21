export const routeNow = () => location.hash.slice(1) || '/';
export function openPanelRoute(action) {
    const path = action === 'equipment' ? (routeNow() === '/forge' ? '/forge' : '/equipment') : '/';
    history.replaceState(null, '', '#' + path);
}
export const raidRoute = (r) => /^\/raid\/([1-9]\d*)$/.exec(r);
export function createNavigation({ community, laboratory, appMode, renderMenu, shellContent }) {
    function routeTo(path, replace = false, state = null) {
        if (community && path === '/') return community.requestReturn();
        if (community?.surface === 'panel' && !['/equipment', '/forge'].includes(path)) return;
        if (laboratory) {
            const u = new URL(location.href);
            u.search = '';
            u.hash = path;
            location.href = u.href;
            return;
        }
        if (routeNow() === path) {
            if (appMode === 'menu') renderMenu();
            return;
        }
        changeLocation(path, replace, state);
    }
    function changeLocation(path, replace, state) {
        if (replace) {
            history.replaceState(state, '', '#' + path);
            if (appMode === 'menu' && !raidRoute(path)) renderMenu();
            else location.reload();
        } else if (state && appMode === 'menu') {
            history.pushState(state, '', '#' + path);
            renderMenu();
            focusMenuHeading(path);
        } else location.hash = path;
    }
    function focusMenuHeading(path) {
        if (path === '/') shellContent.querySelector('.main-play')?.focus();
        else if (path === '/dungeons') document.getElementById('replay-title')?.focus();
        else document.getElementById('app-title')?.focus();
    }
    return { routeTo, focusMenuHeading };
}
