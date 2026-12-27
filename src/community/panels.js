// Equipment and forging continue through the same menu renderer and mutation handlers.
// The showcase is the SDK's common flow (see session.js), not a panel here:
// the only panel action this document activates is equipment.
export class CommunityPanelView {
    #shellContent;
    constructor(shellContent) {
        this.#shellContent = shellContent;
    }
    render(path) {
        const shellContent = this.#shellContent;
        const head = document.getElementById('app-head');
        document.body.classList.add('shrine-panel');
        head.hidden = false;
        head.querySelector('p').textContent = 'SOULMORI';
        const home = document.getElementById('app-home');
        home.hidden = path !== '/forge';
        home.textContent = '장비로';
        // Preserve list position on item changes, but open a new page at its heading.
        if (shellContent.dataset.gearPage !== path) {
            shellContent.scrollTop = 0;
            shellContent.dataset.gearPage = path;
        }
    }
}
