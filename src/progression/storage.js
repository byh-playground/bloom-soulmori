import { createSave, indexedDbAdapter } from '../vendor/gamekit/save.js';
import { defaultProfile, validateProfile } from './model.js';

// Soulmori starts a new profile. No previous game key is read or migrated.
export function createProgressSave(seedNow) {
    return createSave({
        adapter: indexedDbAdapter({ database: 'soulmori-v1', store: 'profiles' }),
        key: 'progress',
        version: 1,
        create: () => defaultProfile(seedNow()),
        validate: validateProfile,
    });
}
