const path = require('path');
const pkg = (name) => path.resolve(__dirname, '../../packages', name, 'src/index.ts');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFiles: ['<rootDir>/test/setup.ts'],
  testMatch: ['<rootDir>/test/**/*.test.ts?(x)'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@enhakkore/shared$': pkg('shared'),
    '^@enhakkore/api-client$': pkg('api-client'),
    '^@enhakkore/design-tokens$': pkg('design-tokens'),
  },
  transformIgnorePatterns: [
    // standard-navigation ships ES modules; expo-router's testing library (renderRouter) needs it compiled.
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|react-native-svg|i18next|react-i18next|standard-navigation)',
  ],
};
