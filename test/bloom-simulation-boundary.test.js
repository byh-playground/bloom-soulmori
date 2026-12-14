import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';
import profile from '../eslint.bloom.config.mjs';

const lint = new ESLint({ overrideConfigFile: true, overrideConfig: profile });

async function findings(filePath, code) {
    const [result] = await lint.lintText(code, { filePath });
    assert.ok(result.messages.every((finding) => finding.severity === 2));
    return result.messages.map((finding) => finding.ruleId);
}

test('new raid and dungeon simulation modules automatically reject ambient time and randomness', async () => {
    assert.deepEqual(
        await findings(
            'src/raid/simulation/new/next-pattern.js',
            'Math.random(); performance.now();',
        ),
        ['bloom/no-ambient-time', 'bloom/no-ambient-time'],
    );
    assert.deepEqual(await findings('src/dungeon/simulation/new-mob.js', 'Date.now();'), [
        'bloom/no-ambient-time',
    ]);
    assert.deepEqual(
        await findings('src/raid/raid-hit-effects.js', 'Math.random(); performance.now();'),
        [],
    );
});

test('the simulation cannot import renderer or art from the same parent domain', async () => {
    assert.deepEqual(
        await findings(
            'src/raid/simulation/arrow-flight.js',
            "import '../render-presentation.js'; export * from '../expedition-presentation.js';",
        ),
        ['bloom/core-boundary', 'bloom/core-boundary'],
    );
    assert.deepEqual(
        await findings('src/dungeon/simulation/route.js', "import('../mob-art.js');"),
        ['bloom/no-direct-preload', 'bloom/core-boundary'],
    );
    assert.deepEqual(
        await findings('src/raid/simulation/arrow-flight.js', "import './arrow-arc.js';"),
        [],
    );
    assert.deepEqual(
        await findings('src/raid/arrow-presentation.js', "import './simulation/arrow-arc.js';"),
        [],
    );
});

test('new combat files cannot create first-use GPU or DOM loot assets', async () => {
    assert.deepEqual(
        await findings(
            'src/dungeon/future-loot.js',
            'new THREE.Mesh(shape, paint); new THREE.BoxGeometry(1, 1, 1);',
        ),
        ['bloom/no-unregistered-presentation', 'bloom/no-unregistered-presentation'],
    );
    assert.deepEqual(
        await findings(
            'src/ui/loot-icons.js',
            "const icon = document.createElement('span'); icon.innerHTML = glyph;",
        ),
        ['bloom/no-unregistered-presentation', 'bloom/no-unregistered-presentation'],
    );
});
