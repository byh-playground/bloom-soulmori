// Keep projected labels anchored at the origin and only move the composited layer.
export function projectLabel(entry, point) {
    const x = Math.round((point.x + 1) * innerWidth * 0.5);
    const y = Math.round((1 - point.y) * innerHeight * 0.5);
    if (entry.x === x && entry.y === y) return;
    entry.x = x;
    entry.y = y;
    entry.label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%, -100%)`;
}

function updateIdentity(entry, body, style) {
    if (entry.style === style && entry.nickname === body.nickname) return;
    entry.label.textContent = style ? style.marker + ' · ' + body.nickname : body.nickname;
    entry.label.style.color = style?.color ?? '';
    entry.style = style;
    entry.nickname = body.nickname;
}

function paintName(entry, body, point, camera, beacons, rescueRadius) {
    const hidden =
        !body.root.visible ||
        body.hp <= 0 ||
        beacons.some(
            (anchor) =>
                Math.hypot(anchor.x - body.root.position.x, anchor.z - body.root.position.z) <=
                rescueRadius,
        );
    entry.label.toggleAttribute('hidden', hidden);
    if (hidden) return;
    point.copy(body.root.position);
    point.y += 2.8;
    projectLabel(entry, point.project(camera));
}

export function createOnlineNameLabels(layer, point, rescueRadius) {
    const names = new Map();
    const beacons = [];
    function getLabel(id) {
        let entry = names.get(id);
        if (!entry) {
            entry = { label: document.createElement('span') };
            layer.append(entry.label);
            names.set(id, entry);
        }
        return entry;
    }
    function removeMissing(players) {
        for (const [id, { label }] of names) {
            if (players.has(id)) continue;
            label.remove();
            names.delete(id);
        }
    }
    return function syncNames(players, localPlayerId, owners, camera) {
        beacons.length = 0;
        for (const body of players.values())
            if (body.participant.phase === 'eliminated' && body.deathOrigin)
                beacons.push(body.deathOrigin);
        removeMissing(players);
        for (const [id, body] of players) {
            if (id === localPlayerId) continue;
            const entry = getLabel(id);
            updateIdentity(entry, body, owners.get(body.id));
            paintName(entry, body, point, camera, beacons, rescueRadius);
        }
    };
}

export function showRaidRecovery(loading, status, failed, onLeave) {
    const card = document.createElement('div');
    card.className = 'raid-load-recovery';
    const label = document.createElement('strong');
    label.textContent = status;
    card.append(label);
    loading.replaceChildren(card);
    if (!failed) return;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'load-back';
    back.textContent = '메인으로 돌아가기';
    back.onclick = () => onLeave();
    card.append(back);
    back.focus();
}
