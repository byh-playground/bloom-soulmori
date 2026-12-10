import globals from 'globals';

export default [
    { ignores: ['src/vendor/**', '_site/**'] },
    {
        files: ['src/**/*.js'],
        languageOptions: { globals: globals.browser },
        rules: { 'no-undef': 'error', 'no-unused-vars': ['warn', { args: 'none' }] },
    },
];
