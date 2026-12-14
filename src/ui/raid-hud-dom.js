export function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

export function pips(id, count) {
    const row = document.getElementById(id);
    return Array.from({ length: count }, () => row.appendChild(document.createElement('i')));
}

export function seconds(remainingMs) {
    return Math.max(0, Math.ceil(remainingMs / 1000)) + '초';
}
