'use strict';

const { execFileSync } = require('child_process');
const path = require('path');

/**
 * Computes the set of changed line numbers in a file between the given
 * base ref and the current working tree (including staged changes).
 *
 * Returns a Set of 1-based line numbers that were added or modified.
 * Returns null if git is not available or the diff cannot be computed.
 */
function getChangedLines(repoPath, baseRef, filePath) {
  if (!isSafeGitRef(baseRef)) {
    return null;
  }

  const relativePath = path.relative(repoPath, filePath);

  try {
    // Get unified diff between base ref and working tree
    const diff = execFileSync('git', ['diff', baseRef, '--', relativePath], {
      cwd: repoPath,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (!diff.trim()) {
      // Try staged changes
      const stagedDiff = execFileSync('git', ['diff', '--cached', baseRef, '--', relativePath], {
        cwd: repoPath,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      if (!stagedDiff.trim()) return new Set();
      return parseDiffLineNumbers(stagedDiff);
    }

    return parseDiffLineNumbers(diff);
  } catch (err) {
    return null;
  }
}

function isSafeGitRef(ref) {
  return typeof ref === 'string' &&
    ref.length > 0 &&
    !ref.startsWith('-') &&
    /^[A-Za-z0-9_./@{}~^:+-]+$/.test(ref);
}

/**
 * Parses a unified diff and returns the set of 1-based line numbers
 * in the new side (added or modified lines).
 */
function parseDiffLineNumbers(diff) {
  const changedLines = new Set();
  const lines = diff.split('\n');
  let currentLine = 0;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunkMatch) {
      currentLine = parseInt(hunkMatch[1], 10);
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      changedLines.add(currentLine);
      currentLine++;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      // Removed line — do not increment currentLine
    } else if (!line.startsWith('\\')) {
      // Context line
      currentLine++;
    }
  }

  return changedLines;
}

/**
 * Filters scorecard results to only include violations on changed lines of
 * the diffed (primary) file. An empty changed set means the file is
 * unchanged, so every line-located violation is pre-existing and filtered
 * out. Rules without line-specific details (file-level checks) are kept
 * as-is; findings located in other files are not on the diffed lines and
 * are filtered out as well.
 */
function filterByDiff(scorecard, changedLines, primaryPath) {
  const changed = changedLines || new Set();
  const isLocated = (d) => d && typeof d === 'object' && d.line != null;

  const filteredResults = scorecard.results.map((result) => {
    if (result.errored) return result;

    // Count how many details have line references
    const lineDetails = result.details.filter(isLocated);

    // If the rule has no line-specific details, keep it unchanged
    if (lineDetails.length === 0) {
      return result;
    }

    const filteredDetails = result.details.filter((detail) => {
      if (!isLocated(detail)) return true;
      if (primaryPath && detail.file && detail.file !== primaryPath) return false;
      return changed.has(detail.line);
    });

    const removedCount = result.details.length - filteredDetails.length;
    if (removedCount === 0) return result;

    // Proportionally restore score for filtered-out violations
    const allFiltered = filteredDetails.filter(isLocated).length === 0;

    let adjustedScore = result.score;
    if (allFiltered) {
      adjustedScore = result.maxPoints;
    } else if (removedCount > 0 && result.score < result.maxPoints) {
      const totalViolations = lineDetails.length;
      const remainingViolations = filteredDetails.filter(isLocated).length;
      const ratio = remainingViolations / totalViolations;
      adjustedScore = Math.round(result.maxPoints - ratio * (result.maxPoints - result.score));
    }

    const adjustedPassed = allFiltered ? true : result.passed;
    const adjustedStatus = allFiltered ? 'pass' : (adjustedPassed && adjustedScore === result.maxPoints ? 'pass' : adjustedPassed ? 'warn' : 'fail');

    return {
      ...result,
      details: filteredDetails,
      passed: adjustedPassed,
      score: Math.min(adjustedScore, result.maxPoints),
      status: adjustedStatus,
    };
  });

  // Errored rules are excluded from totals, matching the scorer, so a crashing
  // rule cannot skew the diff-mode grade.
  const totalScore = filteredResults.reduce((sum, r) => sum + (r.errored ? 0 : r.score), 0);
  const totalMaxPoints = filteredResults.reduce((sum, r) => sum + (r.errored ? 0 : r.maxPoints), 0);
  const finalScore = totalMaxPoints > 0 ? Math.round((totalScore / totalMaxPoints) * 100) : 0;

  const grade = finalScore >= 90 ? 'A' : finalScore >= 80 ? 'B' : finalScore >= 70 ? 'C' : finalScore >= 60 ? 'D' : 'F';

  return {
    ...scorecard,
    grade,
    score: finalScore,
    totalPoints: totalScore,
    results: filteredResults,
    diffMode: true,
    diffBase: null,
    changedLineCount: changedLines.size,
  };
}

module.exports = { getChangedLines, parseDiffLineNumbers, filterByDiff, isSafeGitRef };
