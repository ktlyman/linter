'use strict';

const fs = require('fs');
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

/**
 * Resolves symlinks on the nearest existing ancestor of targetPath, then
 * re-appends the non-existent tail. Falls back to the input path when no
 * ancestor can be resolved.
 */
function nearestRealpath(targetPath) {
  let current = path.resolve(targetPath);
  const suffix = [];
  while (true) {
    try {
      const real = fs.realpathSync(current);
      return suffix.length > 0 ? path.join(real, ...suffix) : real;
    } catch (err) {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(targetPath);
      suffix.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Like resolveInsideRepo, but safe to use before filesystem access: symlinks
 * are resolved (via the nearest existing ancestor), so a symlink inside the
 * repo pointing outside does not pass containment. Non-existent paths keep
 * the lexical check. Returns the resolved path or null when it escapes.
 */
function resolveInsideRepoForAccess(repoPath, targetPath) {
  const resolved = resolveInsideRepo(repoPath, targetPath);
  if (resolved === null) return null;

  const rootReal = nearestRealpath(repoPath);
  const candidateReal = nearestRealpath(resolved);
  return isInsidePath(rootReal, candidateReal) ? resolved : null;
}

module.exports = { isInsidePath, resolveInsideRepo, resolveInsideRepoForAccess, nearestRealpath };
