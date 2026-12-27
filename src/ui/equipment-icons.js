const iconPaths = {
    weapon: '<path d="M10 3Q34 16 10 29M10 3V29M8 16H30M25 12L30 16L25 20"/>',
    head: '<path d="M6 25V14C6 2 26 2 26 14V25H20V17H12V25Z"/>',
    armor: '<path d="M10 5L3 10L6 18L11 15V28H23V15L28 18L31 10L24 5L17 9Z"/>',
    boots: '<path d="M8 3H19V17L28 22V28H7Z"/>',
    accessory: '<circle cx="16" cy="19" r="10"/><path d="M9 9L13 3H21L25 9L17 15Z"/>',
    soul: '<path d="M16 2L28 13L22 27L16 30L10 27L4 13Z M16 2V30M4 13H28"/>',
};
export class EquipmentIcons {
    static iconMarkup(slot, color = '#dbc78e') {
        return `<span class="slot-icon">${EquipmentIcons.equipmentSvg(slot, color)}</span>`;
    }
    static equipmentSvg(slot, color = 'currentColor') {
        return `<svg viewBox="0 0 34 34" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[slot]}</svg>`;
    }
}
