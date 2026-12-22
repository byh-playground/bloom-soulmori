import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { VERSION } from '../src/version.js';

// The product version is declared twice: package.json for tooling and
// src/version.js for the running game. Nothing reads one from the other,
// so keep them from drifting apart.
test('package.json version matches src/version.js VERSION', () => {
    const { version } = JSON.parse(
        readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    assert.equal(VERSION, version, `src/version.js ${VERSION} != package.json ${version}`);
});
