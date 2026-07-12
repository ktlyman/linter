'use strict';

const path = require('path');

function isInsidePath(rootPath, candidatePath) {
  const root = path.resolve(rootPath);
  const candidate = path.resolve(candidatePath);
  const relative = path.relative(root, candidate);
  return relative === '' || (relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function resolveInsideRepo(repoPath, targetPath) {
  if (typeof targetPath !== 'string' || targetPath.trim() === '') {
    return null;
  }

  const root = path.resolve(repoPath);
  const resolved = path.resolve(root, targetPath);
  return isInsidePath(root, resolved) ? resolved : null;
}

module.exports = { isInsidePath, resolveInsideRepo };
