const path = require('path');
const pkg = (name) => path.resolve(__dirname, '../../packages', name, 'src/index.ts');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // Reanimated 4 and react-native-worklets ship this resolver for Jest: it picks their
  // plain JavaScript (web) code instead of the native-only modules, so real animations run in tests.
  resolver: 'react-native-reanimated/jest/resolver',
  setupFiles: ['react-native-gesture-handler/jestSetup', '<rootDir>/test/setup.ts'],
  testMatch: ['<rootDir>/test/**/*.test.ts?(x)'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@enhakkore/shared$': pkg('shared'),
    '^@enhakkore/api-client$': pkg('api-client'),
    '^@enhakkore/design-tokens$': pkg('design-tokens'),
    '^@enhakkore/design-tokens/themes$': path.resolve(__dirname, '../../packages/design-tokens/src/themes.ts'),
    '^@enhakkore/design-tokens/redesign$': path.resolve(__dirname, '../../packages/design-tokens/src/redesign/index.ts'),
    // Lucide's package exports send Jest to ES modules (.mjs) that jest-expo does not compile;
    // each icon also ships a CommonJS build, which renders the same SVG.
    '^lucide-react-native/icons/(.*)$': '<rootDir>/node_modules/lucide-react-native/dist/cjs/icons/$1.js',
  },
  transformIgnorePatterns: [
    // standard-navigation ships ES modules; expo-router's testing library (renderRouter) needs it compiled.
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|react-native-svg|i18next|react-i18next|standard-navigation)',
  ],
};
