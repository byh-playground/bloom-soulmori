export class HtmlText {
    static escapeHTML(v) {
        return String(v).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
    }
}
export const escapeHTML = HtmlText.escapeHTML;
