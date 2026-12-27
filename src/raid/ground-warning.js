// A single disk draws the full danger area, its fixed edge and the advancing
// countdown. The swept arms still have their own moving contact geometry.
export class GroundWarning {
    #uniforms;
    disk;
    static createGroundWarning(three, contrast = true) {
        const progress = { value: 0 };
        const rotating = { value: false };
        const reduced = { value: false };
        const variant = { value: 0 };
        const material = new three.ShaderMaterial({
            uniforms: { progress, rotating, reduced, variant, contrast: { value: contrast } },
            transparent: true,
            depthWrite: false,
            vertexShader: `
            varying vec2 ground;
            void main() {
                ground = position.xy;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
            }`,
            fragmentShader: `
            varying vec2 ground;
            uniform float progress;
            uniform bool rotating;
            uniform bool reduced;
            uniform float variant;
            uniform bool contrast;
            void main() {
                float radius = length(ground);
                float urgency = smoothstep(.72, 1., progress);
                float front = reduced ? 0. : progress * .94;
                float filled = reduced ? progress : step(radius, front);
                vec3 color = mix(vec3(1., .19, .012), vec3(1., .055, .008), urgency);
                float opacity = rotating ? .06 : (contrast ? .14 : .18) + .20 * filled;
                if (radius >= .94 || (variant>0.5 && radius>.85 && radius<.88 && !rotating)) {
                    color = mix(vec3(1., .60, .036), vec3(1., .95, .68), urgency);
                    if(variant<0.) color=mix(color,vec3(1.,.96,.24),-.6*variant);
                    if(variant>0.) color=mix(color,vec3(1.,.26,.17),.45*variant);
                    opacity = rotating ? .58 : .94;
                    // A fixed dark inset and pale final edge stay legible on both sand and grass.
                    if (contrast && !rotating && radius >= .94 && radius < .965) color *= .32;
                    if (contrast && !rotating && radius >= .965) color = mix(color, vec3(1., .94, .73), urgency);
                } else if (!reduced && !rotating && radius < front && radius > front - .048) {
                    color = contrast ? mix(vec3(1., .58, .15), vec3(1., .86, .53), urgency) : vec3(1., .46, .06);
                    opacity = contrast ? .88 : .82;
                }
                gl_FragColor = vec4(color, opacity);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`,
        });
        const disk = new three.Mesh(new three.CircleGeometry(1, 64), material);
        disk.rotation.x = -Math.PI / 2;
        return { disk, progress, rotating, reduced, variant };
    }
    constructor(three, contrast = true) {
        const { disk, progress, rotating, reduced, variant } = GroundWarning.createGroundWarning(
            three,
            contrast,
        );
        this.disk = disk;
        this.#uniforms = { progress, rotating, reduced, variant };
    }
    update(action, pattern, remaining, reduceMotion, impact = 1) {
        const { progress, rotating, reduced, variant } = this.#uniforms;
        // A leap and a bolt hit at landing. A slam hits partway through
        // the active phase. Sweeps become dangerous as rotation starts.
        const flight = pattern.turns
            ? 0
            : pattern.activeMs * (action.kind === 'SLAM' ? 0.38 : impact);
        const total = pattern.windupMs + flight;
        const elapsed =
            action.phase === 'WINDUP'
                ? pattern.windupMs - remaining
                : pattern.windupMs + pattern.activeMs - remaining;
        progress.value = Math.min(1, Math.max(0, elapsed / total));
        rotating.value = Boolean(pattern.turns && action.phase === 'ACTIVE');
        reduced.value = reduceMotion;
        variant.value = 2 * (action.roll ?? 0.5) - 1;
    }
}
