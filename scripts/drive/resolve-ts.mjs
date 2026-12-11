import * as nodeModule from 'node:module';

const RELATIVE = /^\.{1,2}\//;
const HAS_EXTENSION = /\.[cm]?[jt]sx?$|\.json$/;

if (typeof nodeModule.registerHooks !== 'function' || !process.features.typescript) {
  process.stderr.write(
    `npm run drive runs its TypeScript directly, which needs Node 22.18 or newer (this is Node ${process.versions.node}). Install a newer Node, then run it again.\n`,
  );
  process.exit(3);
}

nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error?.code !== 'ERR_MODULE_NOT_FOUND' || !RELATIVE.test(specifier) || HAS_EXTENSION.test(specifier)) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
