const ASCII_PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

function isThematicBreak(line) {
  return /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line);
}

function isPlaceholder(text) {
  const normalized = text
    .replace(/^[-*+]\s+/, "")
    .replace(/^[*_]+|[*_]+$/g, "")
    .trim();
  return normalized === "" || /^(none|n\/a|nil|no breaking changes)\.?$/i.test(normalized);
}

function isFullChangelogLine(line) {
  return /^ {0,3}\*\*Full Changelog(?:\*\*\s*:|:\*\*)/i.test(line);
}

function findClosingBackticks(line, fromIdx, tickCount) {
  let j = fromIdx;
  while (j < line.length) {
    if (line[j] === "`") {
      let run = 0;
      while (j + run < line.length && line[j + run] === "`") {
        run += 1;
      }
      if (run === tickCount) {
        return j;
      }
      j += run;
      continue;
    }
    j += 1;
  }
  return -1;
}

function hasClosingBackticksInParagraph(lines, startLineIdx, tickCount) {
  for (let idx = startLineIdx + 1; idx < lines.length; idx += 1) {
    const next = lines[idx];
    if (
      next.trim() === "" ||
      /^ {0,3}(`{3,}|~{3,})/.test(next) ||
      /^ {0,3}#{1,6}[ \t]+/.test(next)
    ) {
      return false;
    }
    if (findClosingBackticks(next, 0, tickCount) !== -1) {
      return true;
    }
  }
  return false;
}

/**
 * Strip HTML comments from a single line outside a fenced code block while
 * tracking multi-line HTML comments and inline code spans across lines.
 */
function stripHtmlCommentsFromLine(line, state, lines, lineIdx) {
  let out = "";
  let i = 0;
  let inComment = state.inComment;
  let inlineCodeTicks = state.inlineCodeTicks;
  let strippedComment = inComment;

  // CommonMark code spans cannot cross blank lines (paragraph boundaries).
  if (!inComment && inlineCodeTicks > 0 && line.trim() === "") {
    inlineCodeTicks = 0;
  }

  while (i < line.length) {
    if (inComment) {
      const closeIdx = line.indexOf("-->", i);
      if (closeIdx === -1) {
        return { text: out, inComment: true, inlineCodeTicks, strippedComment: true };
      }
      inComment = false;
      i = closeIdx + 3;
      continue;
    }

    if (inlineCodeTicks > 0) {
      const closeIdx = findClosingBackticks(line, i, inlineCodeTicks);
      if (closeIdx === -1) {
        out += line.slice(i);
        return { text: out, inComment: false, inlineCodeTicks, strippedComment };
      }
      out += line.slice(i, closeIdx + inlineCodeTicks);
      i = closeIdx + inlineCodeTicks;
      inlineCodeTicks = 0;
      continue;
    }

    if (line[i] === "\\" && i + 1 < line.length && ASCII_PUNCT.test(line[i + 1])) {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }

    if (line[i] === "`") {
      let run = 0;
      while (i + run < line.length && line[i + run] === "`") {
        run += 1;
      }
      const closeIdx = findClosingBackticks(line, i + run, run);
      if (closeIdx !== -1) {
        out += line.slice(i, closeIdx + run);
        i = closeIdx + run;
        continue;
      }
      // Enter multi-line inline code span only if it actually closes within this paragraph.
      if (hasClosingBackticksInParagraph(lines, lineIdx, run)) {
        inlineCodeTicks = run;
        out += line.slice(i);
        return { text: out, inComment: false, inlineCodeTicks, strippedComment };
      }
      out += line.slice(i, i + run);
      i += run;
      continue;
    }

    if (line.startsWith("<!--", i)) {
      strippedComment = true;
      // HTML5 / CommonMark short comments: <!--> and <!--->
      if (line[i + 4] === ">") {
        i += 5;
        continue;
      }
      if (line.startsWith("->", i + 4)) {
        i += 6;
        continue;
      }
      inComment = true;
      i += 4;
      continue;
    }

    out += line[i];
    i += 1;
  }

  return { text: out, inComment, inlineCodeTicks, strippedComment };
}

/**
 * Extract the content of explicit `## Breaking Changes` (or `### Breaking Changes`)
 * sections from GitHub Release markdown.
 *
 * Rules:
 * - Ignores headings and HTML comments inside fenced code blocks (``` or ~~~).
 * - Ignores HTML comment markers inside inline code spans (`<!--`), including
 *   multi-line spans within a paragraph, and escaped punctuation (\<!--).
 * - Ignores headings inside HTML comments (<!-- ... -->) outside code blocks.
 * - Stops a section at the next heading of equal or higher level, or at GitHub's
 *   `**Full Changelog**:` / `**Full Changelog:**` footer line.
 * - Uses only non-fenced, non-thematic-break content to decide whether a section
 *   has a real breaking change (so `- None` + a fenced example or `---` still skips,
 *   while real changes keep their fenced examples in the returned excerpt).
 */
export function extractBreakingChanges(body) {
  if (typeof body !== "string" || body.trim() === "") {
    return null;
  }

  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let fence = null; // { char: '`' | '~', length: number }
  let inComment = false;
  let inlineCodeTicks = 0;
  let sectionLevel = null;
  let collected = [];
  let nonFenceCollected = [];
  const sections = [];

  function flushSection() {
    if (sectionLevel === null) return;
    const nonFenceText = nonFenceCollected.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!isPlaceholder(nonFenceText)) {
      // Trim leading/trailing thematic breaks (for example `---` before Full Changelog).
      let start = 0;
      let end = collected.length;
      while (start < end && (collected[start].trim() === "" || isThematicBreak(collected[start]))) {
        start += 1;
      }
      while (end > start && (collected[end - 1].trim() === "" || isThematicBreak(collected[end - 1]))) {
        end -= 1;
      }
      const excerpt = collected.slice(start, end).join("\n").replace(/\n{3,}/g, "\n\n").trim();
      if (excerpt !== "") {
        sections.push(excerpt);
      }
    }
    sectionLevel = null;
    collected = [];
    nonFenceCollected = [];
  }

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (fence) {
      const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.char &&
        fenceMatch[1].length >= fence.length &&
        fenceMatch[2].trim() === ""
      ) {
        fence = null;
      }
      if (sectionLevel !== null) {
        collected.push(line);
      }
      continue;
    }

    // Detect fenced code block openers on the raw line before HTML comment
    // stripping so `<!--` in an info string does not leak comment state, and a
    // comment before ``` does not falsely open a fence.
    if (!inComment && inlineCodeTicks === 0) {
      const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const rest = fenceMatch[2];
        if (marker[0] !== "`" || !rest.includes("`")) {
          fence = { char: marker[0], length: marker.length };
          if (sectionLevel !== null) {
            collected.push(line);
          }
          continue;
        }
      }
    }

    const stripped = stripHtmlCommentsFromLine(line, { inComment, inlineCodeTicks }, lines, lineIdx);
    inComment = stripped.inComment;
    inlineCodeTicks = stripped.inlineCodeTicks;
    const effectiveLine = stripped.text;

    if (stripped.strippedComment && effectiveLine.trim() === "") {
      continue;
    }

    if (sectionLevel !== null && isFullChangelogLine(effectiveLine)) {
      flushSection();
      continue;
    }

    const headingMatch = effectiveLine.match(/^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawTitle = headingMatch[2]
        .replace(/\*\*/g, "")
        .replace(/__/g, "")
        .replace(/:+\s*$/, "")
        .trim();

      if (sectionLevel !== null && level <= sectionLevel) {
        flushSection();
      }

      if (sectionLevel === null) {
        if ((level === 2 || level === 3) && /^breaking changes?$/i.test(rawTitle)) {
          sectionLevel = level;
        }
        continue;
      }
    }

    if (sectionLevel !== null) {
      collected.push(effectiveLine);
      if (!isThematicBreak(effectiveLine)) {
        nonFenceCollected.push(effectiveLine);
      }
    }
  }

  flushSection();

  if (sections.length === 0) {
    return null;
  }

  return sections.join("\n\n");
}
