/**
 * Parses `git diff` output (e.g. GitHub's `.diff` endpoints) and reconstructs the original file
 * from the modified file by applying a file's hunks in reverse. This lets the GitHub integration
 * fetch only the new version of a file and still compare against the exact merge-base version.
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff || (global.ModelDiff = {});

  const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  function unquotePath(path) {
    // git quotes paths with special characters: "a/some \"name\".bpmn"
    if (path.startsWith('"') && path.endsWith('"')) {
      return path.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    return path;
  }

  function stripPrefix(path) {
    const p = unquotePath(path.trim());
    return p === '/dev/null' ? null : p.replace(/^[ab]\//, '');
  }

  /**
   * @param {string} text unified diff produced by git
   * @returns {Array<{oldPath: ?string, newPath: ?string, status: string, binary: boolean, hunks: object[]}>}
   */
  function parseUnifiedDiff(text) {
    const lines = text.replace(/\r?\n$/, '').split('\n');
    const files = [];
    let file = null;
    let hunk = null;

    for (const raw of lines) {
      // Header lines are compared without CR; hunk lines keep it so CRLF files round-trip.
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;

      if (line.startsWith('diff --git ')) {
        const match = /^diff --git (\S+|"[^"]*") (\S+|"[^"]*")$/.exec(line);
        file = {
          oldPath: match ? stripPrefix(match[1]) : null,
          newPath: match ? stripPrefix(match[2]) : null,
          status: 'modified',
          binary: false,
          hunks: []
        };
        files.push(file);
        hunk = null;
        continue;
      }
      if (!file) continue;

      if (hunk && (hunk.oldRemaining > 0 || hunk.newRemaining > 0 || line[0] === '\\')) {
        // An empty line inside a hunk is a context line whose leading space was trimmed.
        const hunkLine = raw === '' ? ' ' : raw;
        hunk.lines.push(hunkLine);
        if (hunkLine[0] === ' ' || hunkLine[0] === '-') hunk.oldRemaining--;
        if (hunkLine[0] === ' ' || hunkLine[0] === '+') hunk.newRemaining--;
        continue;
      }

      const header = HUNK_HEADER.exec(line);
      if (header) {
        hunk = {
          oldStart: Number(header[1]),
          oldLines: header[2] === undefined ? 1 : Number(header[2]),
          newStart: Number(header[3]),
          newLines: header[4] === undefined ? 1 : Number(header[4]),
          lines: []
        };
        hunk.oldRemaining = hunk.oldLines;
        hunk.newRemaining = hunk.newLines;
        file.hunks.push(hunk);
        continue;
      }

      hunk = null;
      if (line.startsWith('new file mode')) file.status = 'added';
      else if (line.startsWith('deleted file mode')) file.status = 'removed';
      else if (line.startsWith('rename from ')) { file.oldPath = line.slice(12); file.status = 'renamed'; }
      else if (line.startsWith('rename to ')) { file.newPath = line.slice(10); file.status = 'renamed'; }
      else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) file.binary = true;
      else if (line.startsWith('--- ')) file.oldPath = stripPrefix(line.slice(4)) || file.oldPath;
      else if (line.startsWith('+++ ')) file.newPath = stripPrefix(line.slice(4)) || file.newPath;
    }

    for (const f of files) {
      if (f.status === 'added') f.oldPath = null;
      if (f.status === 'removed') f.newPath = null;
    }
    return files;
  }

  function splitLines(text) {
    const lines = text.split('\n');
    const endsWithNewline = lines.length > 0 && lines[lines.length - 1] === '';
    if (endsWithNewline) lines.pop();
    return { lines, endsWithNewline };
  }

  /**
   * Rebuilds the original content from the new content and the file's hunks.
   * @throws if the new content does not match the hunks (e.g. the branch moved on).
   */
  function reverseApply(newText, file) {
    const { lines: newLines, endsWithNewline } = splitLines(newText);
    const oldLines = [];
    let cursor = 0; // index into newLines
    let oldEndsWithNewline = endsWithNewline;

    const expect = (content, hunk) => {
      if (newLines[cursor] !== content) {
        throw new Error(`Patch does not match file content near line ${cursor + 1} (hunk @@ -${hunk.oldStart} +${hunk.newStart} @@).`);
      }
      cursor++;
    };

    for (const hunk of file.hunks) {
      const hunkStart = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1;
      while (cursor < hunkStart) oldLines.push(newLines[cursor++]);

      let previous = null;
      for (const line of hunk.lines) {
        const marker = line[0];
        const content = line.slice(1);
        if (marker === ' ') { expect(content, hunk); oldLines.push(content); }
        else if (marker === '+') expect(content, hunk);
        else if (marker === '-') oldLines.push(content);
        else if (marker === '\\') {
          // "\ No newline at end of file" applies to the side(s) of the previous line.
          if (previous === '-' || previous === ' ') oldEndsWithNewline = false;
          if (previous === '+' && file.hunks[file.hunks.length - 1] === hunk) oldEndsWithNewline = true;
        }
        if (marker !== '\\') previous = marker;
      }
    }
    while (cursor < newLines.length) oldLines.push(newLines[cursor++]);

    if (!oldLines.length) return '';
    return oldLines.join('\n') + (oldEndsWithNewline ? '\n' : '');
  }

  ModelDiff.parseUnifiedDiff = parseUnifiedDiff;
  ModelDiff.reverseApplyPatch = reverseApply;
})(typeof window !== 'undefined' ? window : globalThis);
