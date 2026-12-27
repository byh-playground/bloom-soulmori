import globals from 'globals';

export default [
    { ignores: ['src/vendor/**', '_site/**'] },
    {
        files: ['src/**/*.js'],
        languageOptions: { globals: globals.browser },
        rules: {
            'no-undef': 'error',
            'no-unreachable': 'error',
            'no-unused-vars': ['warn', { args: 'none' }],
        },
    },
    {
        files: ['server/**/*.js'],
        languageOptions: {
            globals: { ...globals.node, ...globals.browser, WebSocketPair: 'readonly' },
        },
        rules: {
            'no-undef': 'error',
            'no-unreachable': 'error',
            'no-unused-vars': ['warn', { args: 'none' }],
        },
    },
];
