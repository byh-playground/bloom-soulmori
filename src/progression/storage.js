import { createSave, indexedDbAdapter } from '../vendor/gamekit/save.js';
import { ProgressionProfile, ProfileSchema } from './model.js';

// Soulmori starts a new profile. No previous game key is read or migrated.
export function createProgressSave(
    seedNow,
    adapter = indexedDbAdapter({ database: 'soulmori-v1', store: 'profiles' }),
) {
    return createSave({
        adapter,
        key: 'progress',
        version: 1,
        create: () => ProgressionProfile.defaultProfile(seedNow()),
        validate(profile) {
            ProfileSchema.validateProfile(profile);
            // Optional cosmetics never invalidate progress or change an existing raid's choice.
            new ProgressionProfile(profile).normalizeSavedLooks();
        },
    });
}
