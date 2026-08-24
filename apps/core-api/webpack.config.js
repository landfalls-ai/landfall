const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join } = require('path');

// @nx/webpack's own `externalDependencies: 'all'` scans only the workspace-ROOT
// node_modules to decide what to externalize. In this pnpm workspace, app-level deps
// (e.g. @nestjs/terminus, declared in this app's own package.json) live in this app's
// node_modules, not the root's, so that scan misses them and webpack tries to bundle
// them — which breaks on @nestjs/terminus's dynamic require() pattern. Fix: externalize
// every bare (non-relative) import except our own @landfall/* workspace libs, which have
// no compiled JS in node_modules and must be bundled from source.
class ExternalizeThirdPartyDeps {
  apply(compiler) {
    compiler.options.externals = [
      ({ request }, callback) => {
        if (!request || request.startsWith('@landfall/') || request.startsWith('.') || request.startsWith('/')) {
          return callback();
        }
        callback(null, `commonjs ${request}`);
      },
    ];
  }
}

module.exports = {
  output: {
    path: join(__dirname, '../../dist/apps/core-api'),
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      tsConfig: './tsconfig.app.json',
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: true,
      // 20260825-service-extraction-roadmap: the three extracted services are
      // additional ENTRYPOINTS of this same project (the cxi-grpc-server
      // precedent), compiled into the same dist/ so one image serves all four
      // deployables with a per-service command override — see plan.md F13.
      additionalEntryPoints: [
        { entryName: 'worker.main', entryPath: './src/worker.main.ts' },
        { entryName: 'trigger-ingest.main', entryPath: './src/trigger-ingest.main.ts' },
        { entryName: 'realtime-gateway.main', entryPath: './src/realtime-gateway.main.ts' },
      ],
    }),
    new ExternalizeThirdPartyDeps(),
  ],
};
