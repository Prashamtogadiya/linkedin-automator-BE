// PM2 config — runs the plain-JavaScript backend with Node directly.
// There is NO build step. Deploy workflow is just:  git pull  +  pm2 restart all
//
// First-time start on the server:
//   npm install --legacy-peer-deps
//   pm2 start ecosystem.config.js
//   pm2 save
module.exports = {
  apps: [
    {
      name: 'linkedin-automator-backend',
      script: 'src/server.js',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
