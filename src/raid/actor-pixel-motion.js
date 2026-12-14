export function createPixelMotion(T, tickMs, snapDistance) {
    const target = new T.Vector3(),
        from = new T.Vector3(),
        display = new T.Vector3();
    let start, last;
    return (position, now) => {
        if (
            last === undefined ||
            now < last ||
            target.distanceToSquared(position) > snapDistance ** 2
        ) {
            start = now;
            from.copy(position);
            target.copy(position);
        } else if (!target.equals(position)) {
            from.copy(display);
            target.copy(position);
            start = now - Math.min(now - last, tickMs * 0.5);
        }
        last = now;
        return display.lerpVectors(from, target, Math.min(1, (now - start) / tickMs));
    };
}
