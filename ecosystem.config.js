// PM2 config — runs the TypeScript backend directly through ts-node, so there
// is NO build step. Deploy workflow is just:  git pull  +  pm2 restart all
//
// First-time start on the server:
//   npm install
//   pm2 start ecosystem.config.js
//   pm2 save
module.exports = {
  apps: [
    {
      name: 'linkedin-automator-backend',
      script: 'src/server.ts',
      // Load ts-node so Node can execute .ts files at runtime.
      node_args: '-r ts-node/register',
      env: {
        NODE_ENV: 'production',
        // Skip type-checking at boot for fast startup (tsc still type-checks if you run `npm run build`).
        TS_NODE_TRANSPILE_ONLY: 'true',
      },
    },
  ],
};
