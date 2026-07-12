'use strict';

const fs = require('fs');
const path = require('path');
const { getCodeBlockLines } = require('../parser');

const TASK_HEADING_PATTERNS = [
  /^#+\s*(common\s+tasks?|task\s+routing|workflows?|how\s+to|playbooks?|recipes?)/i,
  /^#+\s*(development\s+tasks?|dev\s+tasks?|routine\s+tasks?)/i,
  /^#+\s*(adding\s+(a\s+)?new|creating\s+(a\s+)?new)/i,
];

const TASK_CONTENT_PATTERNS = [
  /^\d+\.\s+/,
  /\b(read|edit|modify|create|update|run|open|check)\s+`[^`]+`/i,
];

const TABLE_PATTERN = /\|.*\b(task|action|scenario)\b.*\|.*\b(file|read|edit)\b.*\|/i;

module.exports = {
  name: 'common-tasks',
  description: 'Check for task routing, workflow guides, or step-by-step playbooks for common development tasks',
  severity: 'info',
  maxPoints: 5,

  check(context) {
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);
    const details = [];

    // Check for .claude/skills/ directory
    const skillsDir = path.join(context.repoPath, '.claude', 'skills');
    let hasSkillsDir = false;
    try {
      hasSkillsDir = fs.existsSync(skillsDir) && fs.statSync(skillsDir).isDirectory();
    } catch (_) {
      // ignore
    }
    if (hasSkillsDir) {
      details.push('Found .claude/skills/ directory with playbook files');
    }

    // Check for task routing table
    let hasTable = false;
    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      if (TABLE_PATTERN.test(lines[i])) {
        hasTable = true;
        details.push(`[line ${i + 1}] Found task routing table`);
        break;
      }
    }

    // Scan for task headings and content under them
    let headingCount = 0;
    let contentCount = 0;

    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      const line = lines[i];

      for (const pattern of TASK_HEADING_PATTERNS) {
        if (pattern.test(line)) {
          headingCount++;
          details.push(`[line ${i + 1}] Found task section: "${line.trim()}"`);

          // Scan content under this heading until next heading or EOF
          for (let j = i + 1; j < lines.length; j++) {
            if (codeLines.has(j)) continue;
            if (/^#+\s+/.test(lines[j])) break;
            for (const cp of TASK_CONTENT_PATTERNS) {
              if (cp.test(lines[j])) {
                contentCount++;
                break;
              }
            }
          }
          break;
        }
      }
    }

    if (hasSkillsDir || hasTable || (headingCount > 0 && contentCount > 0)) {
      return {
        passed: true,
        score: 5,
        message: 'Task routing or workflow guidance found',
        details,
      };
    }

    if (headingCount > 0) {
      return {
        passed: true,
        score: 3,
        message: 'Task section heading found but limited step-by-step content',
        details,
      };
    }

    return {
      passed: false,
      score: 0,
      message: 'No task routing, workflow guides, or step-by-step playbooks found',
      details: ['Consider adding a "Common Tasks" or "How to" section with step-by-step guidance for recurring tasks'],
    };
  },
};
