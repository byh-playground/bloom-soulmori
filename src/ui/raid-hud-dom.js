export class HudDom {
    static setText(element, text) {
        if (element.textContent !== text) element.textContent = text;
    }

    static pips(id, count) {
        const row = document.getElementById(id);
        return Array.from({ length: count }, () => row.appendChild(document.createElement('i')));
    }
}
