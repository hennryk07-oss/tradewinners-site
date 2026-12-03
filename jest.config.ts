/**
 * Jest configuration for the SEVEN 7 application.
 * See https://jestjs.io/docs/configuration
 */

import fs from 'fs';
import path from 'path';
import type { Config } from 'jest';

const derivComUiDir =
    [
        path.join(__dirname, 'node_modules/@deriv-com/ui'),
        path.join(__dirname, '../../node_modules/@deriv-com/ui'),
    ].find(candidate => fs.existsSync(candidate)) ??
    path.join(__dirname, 'node_modules/@deriv-com/ui');

const config: Config = {
    clearMocks: true,
    collectCoverage: true,
    coverageDirectory: 'coverage',
    coveragePathIgnorePatterns: ['/node_modules/'],
    coverageProvider: 'v8',
    moduleDirectories: ['node_modules', 'bower_components', 'shared'],
    moduleFileExtensions: ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'node'],
    moduleNameMapper: {
        '\\.(css|less|scss)$': '<rootDir>/__mocks__/styleMock.js',
        '\\.(gif|ttf|eot|svg)$': '<rootDir>/__mocks__/fileMock.js',
        'react-dom/server': '<rootDir>/__mocks__/react-dom-server.js',
        '@deriv-com/translations': '<rootDir>/__mocks__/translation.mock.js',
        '@deriv-com/ui': derivComUiDir,
        '^@/external/(.*)$': '<rootDir>/src/external/$1',
        '^@/adapters/(.*)$': '<rootDir>/src/adapters/$1',
        '^@/utils/(.*)$': '<rootDir>/src/utils/$1',
        '^@/components/(.*)$': '<rootDir>/src/components/$1',
        '^@/constants/(.*)$': '<rootDir>/src/constants/$1',
        '^@/hooks/(.*)$': '<rootDir>/src/hooks/$1',
        '^@/stores/(.*)$': '<rootDir>/src/stores/$1',
        '^@/pages/(.*)$': '<rootDir>/src/pages/$1',
        '^@/services/(.*)$': '<rootDir>/src/services/$1',
        '^@/trading/(.*)$': '<rootDir>/src/trading/$1',
        '^@/translations$': '<rootDir>/src/translations',
        '^@/\\.\\./brand\\.config\\.json$': '<rootDir>/brand.config.json',
    },
    preset: 'ts-jest',
    rootDir: __dirname,
    setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
    testEnvironment: 'jsdom',
    testMatch: ['**/__tests__/**/*.[jt]s?(x)', '**/?(*.)+(spec|test).[tj]s?(x)'],
    transform: {
        '^.+\\.(ts|tsx)$': 'ts-jest',
        '^.+\\.(js|jsx|mjs|cjs)$': 'babel-jest',
        '^.+\\.xml$': 'jest-transform-stub',
    },
    transformIgnorePatterns: [
        '/node_modules/(?!(@deriv-com/ui|react-router|@remix-run/route-pattern|cookie-es)/)',
    ],
};

export default config;
