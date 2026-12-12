import { createSave, indexedDbAdapter } from '../vendor/gamekit/save.js';
import { defaultProfile, validateProfile } from './model.js';
import { normalizeLook } from './looks.js';

// Soulmori starts a new profile. No previous game key is read or migrated.
export function createProgressSave(
    seedNow,
    adapter = indexedDbAdapter({ database: 'soulmori-v1', store: 'profiles' }),
) {
    return createSave({
        adapter,
        key: 'progress',
        version: 1,
        create: () => defaultProfile(seedNow()),
        validate(profile) {
            validateProfile(profile);
            // Optional cosmetics never invalidate progress or change an existing raid's choice.
            profile.look = normalizeLook(profile.look);
            if (profile.run) profile.run.look = normalizeLook(profile.run.look);
        },
    });
}
