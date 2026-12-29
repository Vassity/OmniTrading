/**
 * OmniTrading - Shared esbuild Configuration
 *
 * Single source of truth for building dist/app.js across package.json,
 * server/start.mjs, and server/omni-server.mjs.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

export const ESBUILD_APP_ARGS = [
  'src/main.ts',
  '--bundle',
  '--format=iife',
  '--target=es2022',
  '--outfile=dist/app.js',
];

export const ESBUILD_PROD_ARGS = [...ESBUILD_APP_ARGS, '--minify'];
