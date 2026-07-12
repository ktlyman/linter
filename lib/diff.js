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
 * Filters scorecard results to only include violations on changed lines.
 * Rules without line-specific details (file-level checks) are kept as-is.
 */
function filterByDiff(scorecard, changedLines) {
  if (!changedLines || changedLines.size === 0) {
    return scorecard;
  }

  const filteredResults = scorecard.results.map((result) => {
    // Count how many details have line references
    const lineDetails = result.details.filter((d) => /\[(?:line\s+)?\d+\]/.test(d));

    // If the rule has no line-specific details, keep it unchanged
    if (lineDetails.length === 0) {
      return result;
    }

    const filteredDetails = result.details.filter((detail) => {
      const lineMatch = detail.match(/\[(?:line\s+)?(\d+)\]/);
      if (!lineMatch) return true;
      const lineNum = parseInt(lineMatch[1], 10);
      return changedLines.has(lineNum);
    });

    const removedCount = result.details.length - filteredDetails.length;
    if (removedCount === 0) return result;

    // Proportionally restore score for filtered-out violations
    const allFiltered = lineDetails.length > 0 && filteredDetails.filter((d) => /\[(?:line\s+)?\d+\]/.test(d)).length === 0;

    let adjustedScore = result.score;
    if (allFiltered) {
      adjustedScore = result.maxPoints;
    } else if (removedCount > 0 && result.score < result.maxPoints) {
      const totalViolations = lineDetails.length;
      const remainingViolations = filteredDetails.filter((d) => /\[(?:line\s+)?\d+\]/.test(d)).length;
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

  const totalScore = filteredResults.reduce((sum, r) => sum + r.score, 0);
  const totalMaxPoints = filteredResults.reduce((sum, r) => sum + r.maxPoints, 0);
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
