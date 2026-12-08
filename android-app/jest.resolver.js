// Jest counterpart of metro.config.js rule 3: a package imported FROM a shared web file
// (../billing-app/src — e.g. zustand in the web cart store, @tanstack/react-query in the web cart
// hook) resolves from THIS app's node_modules, never billing-app's. Without it Jest would load the
// web app's own React for those files — two Reacts, and every shared hook fails with
// "Invalid hook call". Metro already does exactly this for the real app bundle.
const path = require('path');

const projectRoot = __dirname;
const webSrc = path.resolve(projectRoot, '../billing-app/src');
// Windows paths can differ only in drive-letter case (d:\ vs D:\).
const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const webSrcNorm = norm(webSrc + path.sep);

module.exports = (request, options) => {
  const isPackage = !request.startsWith('.') && !path.isAbsolute(request);
  if (isPackage && norm(options.basedir + path.sep).startsWith(webSrcNorm)) {
    return options.defaultResolver(request, { ...options, basedir: projectRoot });
  }
  return options.defaultResolver(request, options);
};
