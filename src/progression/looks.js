export const LOOKS = Object.freeze([
    Object.freeze({ id: 'feather', name: '깃털 궁수' }),
    Object.freeze({ id: 'sprout', name: '새싹 궁수' }),
    Object.freeze({ id: 'bunny', name: '토끼 궁수' }),
]);

export function normalizeLook(value) {
    return LOOKS.find((look) => look.id === value)?.id ?? LOOKS[0].id;
}
