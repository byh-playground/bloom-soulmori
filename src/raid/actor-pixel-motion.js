export class PixelMotion {
    #target;
    #from;
    #display;
    #start;
    #last;
    #tickMs;
    #snapDistance;
    constructor(three, tickMs, snapDistance) {
        this.#target = new three.Vector3();
        this.#from = new three.Vector3();
        this.#display = new three.Vector3();
        this.#tickMs = tickMs;
        this.#snapDistance = snapDistance;
    }
    sample(position, now) {
        if (
            this.#last === undefined ||
            now < this.#last ||
            this.#target.distanceToSquared(position) > this.#snapDistance ** 2
        ) {
            this.#start = now;
            this.#from.copy(position);
            this.#target.copy(position);
        } else if (!this.#target.equals(position)) {
            this.#from.copy(this.#display);
            this.#target.copy(position);
            this.#start = now - Math.min(now - this.#last, this.#tickMs * 0.5);
        }
        this.#last = now;
        return this.#display.lerpVectors(
            this.#from,
            this.#target,
            Math.min(1, (now - this.#start) / this.#tickMs),
        );
    }
}
