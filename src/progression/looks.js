export class ArcherLooks {
    static #entries = Object.freeze([
        Object.freeze({ id: 'feather', name: '깃털 궁수' }),
        Object.freeze({ id: 'sprout', name: '새싹 궁수' }),
        Object.freeze({ id: 'bunny', name: '토끼 궁수' }),
    ]);

    static get entries() {
        return ArcherLooks.#entries;
    }
    static normalize(value) {
        return (
            ArcherLooks.entries.find((look) => look.id === value)?.id ?? ArcherLooks.entries[0].id
        );
    }
}
