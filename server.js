/**
 * Production entry point for PM2:  pm2 start server.js
 *
 * This project is written in TypeScript under `src/`. Node/PM2 cannot run
 * `.ts` files directly, so the source is first compiled to `dist/` with
 * `npm run build`. This file simply boots the compiled server bootstrap.
 *
 * Usage:
 *   npm install
 *   npm run build        # compiles src/ -> dist/
 *   pm2 start server.js --name linkedin-automator-backend
 */
'use strict';

const fs = require('fs');
const path = require('path');

const compiled = path.join(__dirname, 'dist', 'server.js');

if (!fs.existsSync(compiled)) {
  console.error(
    '[server.js] Build output not found at dist/server.js.\n' +
      'Run "npm run build" before starting with PM2.'
  );
  process.exit(1);
}

require(compiled);
