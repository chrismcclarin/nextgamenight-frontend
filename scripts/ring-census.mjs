#!/usr/bin/env node
// The whole-tree ring census (Phase 89.6-45, SPEC R8, AC-8): the list of every focus-ring holder
// in src, and the join of that list to what the Tab walk measured.
//
// DECISION Phase 89.6-45 (census-list): the row list is extracted from src on every run OVER a typed row list — a typed list drifts as controls are added. Stops are matched by static class literal or static label only OVER a data attribute in product code or React internals — a test-only attribute is a product change made for a measurement, and fibre fields are private and change with React. Changing this is a decision, not a cleanup.
//
// MODES
//   --list                    print the row counts read from src (add --rows for every row id)
//   --join --results <dir>    read the results the walk wrote (e2e/ring-census.spec.ts) and print
//                             rows present: N of M, the red stops, and everything left over
//   --join ... --close        also read scripts/ring-census-ledger.json and exit 1 (RESULT: FAIL)
//                             on a missing row with no reason and no disambiguation, a red id with
//                             no route, or a stale or malformed ledger entry; prints AC-8:
//   --self-test               run the fixtures at the end of this file; prints SELF-TEST PASS
//
// THE ROWS (static rows count in M; dynamic rows are counted apart, never dropped):
//   ring      every string literal holding a class token that ends in focus-visible:focus-ring or
//             focus-visible:focus-ring-inset (so peer-focus-visible:focus-ring counts). Key: its
//             sorted unique tokens. A template literal with a substitution that holds such a token
//             is a dynamic ring row.
//   button    every <Button> element. Key: a static aria-label, else its children text when the
//             children hold no expression. Otherwise dynamic. It also carries narrowing tokens:
//             the base class, the class token of its literal variant (the variant map of
//             src/components/ui/Button.tsx; no variant prop means the default variant), and the
//             tokens of a static className.
//   checkbox  every element with type="checkbox". Key: a static aria-label, id or name.
//             Otherwise dynamic.
// A row id is <path>|<kind>|<key>, or <path>|<kind>|dynamic#<n>.
//
// HOW THE SOURCE IS READ. Through the TypeScript parser (the typescript package, as
// scripts/comment-only-diff.mjs reads source), so a class string quoted in a comment is not a row
// and an apostrophe in JSX text does not open a string. No TypeScript module of this repo is
// imported: the walk writes JSON and this script reads JSON.
//
// THE JOIN. Each measured stop is named <surface id>#<n>@<cell id>. Each kind is judged on its
// own, and a stop credits at most one row per kind:
//   (1) ring: the ring rows whose key tokens are all in the stop's class list (the ring host's
//       class list for the peer form), kept only when maximal (a key that is a strict subset of
//       another candidate's key is dropped). One row left: credited. More: ambiguous, none credited.
//       (Phase 89.6-45 D62: a candidate is dropped only when another's key strictly holds its key
//       plus the literals written beside it in the same cn() call or array that are wholly on the
//       stop; those literals never break a tie. See the AMENDED note in the join.)
//       (Phase 89.6-48 D63: a dynamic ring row, a template literal with a substitution, is a
//       candidate too, by the whole tokens of its fixed text; it is never counted or credited, so a
//       static row cannot be credited by a stop the dynamic row explains as well or better.)
//   (2) button: the static Button rows whose key is the stop's accessible name and whose
//       narrowing tokens are all in the stop's class list, kept only when maximal (a CLOSED row,
//       static className and variant, whose narrowing is a strict subset of another candidate's is
//       dropped; an open row never is; Phase 89.6-45 D62 continuation). One row: credited. More:
//       ambiguous.
//   (3) checkbox: the checkbox rows whose key is the stop's aria-label, id or name.
// A red line is printed per failed rule per credited row id; a stop that credited no row uses the
// unmatched id <surface id>|<tag> <first 4 class tokens> (masked like every string from the page).
//
// PRIVACY. The walk masks every string it takes from the page before it leaves the browser; this
// script masks every string of every results file AGAIN before it prints a line (a token holding
// an at sign, and any run of seven or more digits counted across spaces, dots, dashes and
// parentheses, become [masked]), so an in-page slip never reaches the public CI log.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_EXTS = ['.js', '.jsx', '.ts', '.tsx'];
// A class token ENDING in the ring utility: a variant prefix (peer-, md:) counts.
const RING_TOKEN = /focus-visible:focus-ring(?:-inset)?$/;
const BUTTON_SOURCE = 'src/components/ui/Button.tsx';

// ---------- masking ----------

const MASK = '[masked]';
const DIGIT_RUN = /\+?\(?\d(?:[\s.\-()]*\d){6,}\)?/g;

/** A token holding an at sign, and any run of 7+ digits across spaces, dots, dashes and parentheses, become [masked]. */
export function mask(value) {
  const text = String(value ?? '');
  return text
    .replace(DIGIT_RUN, MASK)
    .split(/(\s+)/)
    .map((part) => (part.includes('@') ? MASK : part))
    .join('');
}

/** The same mask over every string of a parsed results file. */
function maskDeep(value) {
  if (typeof value === 'string') return mask(value);
  if (Array.isArray(value)) return value.map(maskDeep);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v)]));
  return value;
}

// ---------- the row list ----------

const tokensOf = (text) => text.split(/\s+/).filter(Boolean);
const collapse = (text) => text.replace(/\s+/g, ' ').trim();
const holdsRingToken = (text) => tokensOf(text).some((token) => RING_TOKEN.test(token));

function scriptKind(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.ts')) return ts.ScriptKind.TS;
  return ts.ScriptKind.JSX;
}

/** A static string from an attribute initializer: "x", {'x'} or {`x`}; undefined when it is an expression. */
function staticAttr(attr) {
  const init = attr?.initializer;
  if (!init) return undefined;
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))) return init.expression.text;
  return undefined;
}

function attrsOf(opening) {
  const found = new Map();
  for (const prop of opening.attributes.properties) {
    if (ts.isJsxAttribute(prop)) found.set(prop.name.getText(), prop);
  }
  return found;
}

/** The text of a Button's children when they hold no expression (nested elements are read through); null otherwise. */
function childrenText(element) {
  let text = '';
  let dynamic = false;
  const visit = (node) => {
    if (ts.isJsxText(node)) text += node.text;
    else if (ts.isJsxExpression(node)) {
      // An empty expression is a JSX comment; anything else makes the label an expression.
      if (node.expression) dynamic = true;
    } else if (ts.isJsxElement(node)) node.children.forEach(visit);
    else if (ts.isJsxFragment(node)) node.children.forEach(visit);
  };
  element.children.forEach(visit);
  if (dynamic) return null;
  const collapsed = collapse(text);
  return collapsed === '' ? null : collapsed;
}

/** The Button variant map: the base class, each variant's own class token, and the default variant. */
export function readButtonVariants(source) {
  const sf = ts.createSourceFile(BUTTON_SOURCE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out = { base: null, variants: {}, defaultVariant: null };
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'cva') {
      const [firstArg, second] = node.arguments;
      // The base is an array of strings, written bare or joined: [ ... ].join(' ').
      const first =
        firstArg && ts.isCallExpression(firstArg) && ts.isPropertyAccessExpression(firstArg.expression) && firstArg.expression.name.text === 'join' ? firstArg.expression.expression : firstArg;
      const baseTexts = [];
      if (first && ts.isArrayLiteralExpression(first)) for (const el of first.elements) if (ts.isStringLiteral(el) || ts.isNoSubstitutionTemplateLiteral(el)) baseTexts.push(el.text);
      if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) baseTexts.push(first.text);
      if (baseTexts.flatMap(tokensOf).includes('btn')) out.base = 'btn';
      if (second && ts.isObjectLiteralExpression(second)) {
        for (const prop of second.properties) {
          if (!ts.isPropertyAssignment(prop) || !ts.isObjectLiteralExpression(prop.initializer)) continue;
          const name = prop.name.getText();
          for (const inner of prop.initializer.properties) {
            if (!ts.isPropertyAssignment(inner) || inner.name.getText() !== 'variant') continue;
            if (name === 'variants' && ts.isObjectLiteralExpression(inner.initializer)) {
              for (const v of inner.initializer.properties) {
                if (!ts.isPropertyAssignment(v)) continue;
                const value = ts.isStringLiteral(v.initializer) || ts.isNoSubstitutionTemplateLiteral(v.initializer) ? v.initializer.text : '';
                // A variant with no btn- class of its own (ghost) narrows by nothing.
                out.variants[v.name.getText().replace(/['"]/g, '')] = tokensOf(value).find((token) => token.startsWith('btn-')) ?? null;
              }
            }
            if (name === 'defaultVariants' && ts.isStringLiteral(inner.initializer)) out.defaultVariant = inner.initializer.text;
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * The other static class literals written beside a ring literal in the same call (cn('a', 'b'),
 * cva([...])) or the same array: each as its token list. The join counts them toward the row when
 * every token of one of them is on the stop (see the maximal-key rule in joinResults).
 */
function siblingLiterals(node) {
  const parent = node.parent;
  let around = [];
  if (parent && ts.isCallExpression(parent) && parent.arguments.includes(node)) around = parent.arguments;
  else if (parent && ts.isArrayLiteralExpression(parent)) around = parent.elements;
  return around
    .filter((other) => other !== node && (ts.isStringLiteral(other) || ts.isNoSubstitutionTemplateLiteral(other)))
    .map((other) => [...new Set(tokensOf(other.text))])
    .filter((tokens) => tokens.length > 0);
}

/**
 * The whole tokens of a template expression's fixed text: the head's and each span's, less every
 * token that touches a substitution (the head's last token when the head does not end in
 * whitespace; a span's first token when it does not start in whitespace; a span's last token when
 * it is not the last span and does not end in whitespace). Sorted, each once.
 */
function fixedTokensOf(node) {
  const out = new Set();
  const head = node.head.text;
  const headTokens = tokensOf(head);
  if (headTokens.length > 0 && !/\s$/.test(head)) headTokens.pop();
  headTokens.forEach((token) => out.add(token));
  node.templateSpans.forEach((span, index) => {
    const text = span.literal.text;
    const spanTokens = tokensOf(text);
    const last = index === node.templateSpans.length - 1;
    if (spanTokens.length > 0 && !/^\s/.test(text)) spanTokens.shift();
    if (spanTokens.length > 0 && !last && !/\s$/.test(text)) spanTokens.pop();
    spanTokens.forEach((token) => out.add(token));
  });
  return [...out].sort();
}

/**
 * The rows of one set of files. files: [{ path, text }] (path relative to the repo root, with
 * forward slashes). Returns { rows: Map(id -> row), dynamic: Map(path -> count) }.
 */
export function extractRows(files, buttonVariants) {
  const rows = new Map();
  const dynamic = new Map();
  const addDynamic = (file, kind, counters) => {
    counters[kind] = (counters[kind] ?? 0) + 1;
    const id = `${file}|${kind}|dynamic#${counters[kind]}`;
    rows.set(id, { id, path: file, kind, dynamic: true });
    dynamic.set(file, (dynamic.get(file) ?? 0) + 1);
    return rows.get(id);
  };
  for (const { path: file, text } of files) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
    const counters = {};
    const visit = (node) => {
      // ring rows
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        if (holdsRingToken(node.text)) {
          const key = [...new Set(tokensOf(node.text))].sort();
          const id = `${file}|ring|${key.join(' ')}`;
          const siblings = siblingLiterals(node);
          const before = rows.get(id);
          if (!before) rows.set(id, { id, path: file, kind: 'ring', key, siblings });
          else for (const literal of siblings) if (!before.siblings.some((other) => other.join(' ') === literal.join(' '))) before.siblings.push(literal);
        }
      } else if (ts.isTemplateExpression(node)) {
        const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
        // A dynamic ring row also keeps the whole tokens of its fixed text (fixedTokens), which the
        // join lets compete for a stop (the dynamic-competes marker there). It is never counted in M.
        if (parts.some(holdsRingToken)) addDynamic(file, 'ring', counters).fixedTokens = fixedTokensOf(node);
      }
      // button and checkbox rows
      const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      if (opening) {
        const tag = opening.tagName.getText();
        const attrs = attrsOf(opening);
        if (tag === 'Button') {
          const label = staticAttr(attrs.get('aria-label')) ?? (ts.isJsxElement(node) && !attrs.has('aria-label') ? childrenText(node) : null);
          if (!label) addDynamic(file, 'button', counters);
          else {
            const narrowing = [];
            // Open: a className or variant written as an expression, so the row's classes at run time
            // are not all known here (the join never drops an open row for a closed one; D62 continuation).
            const open = (attrs.has('className') && staticAttr(attrs.get('className')) === undefined) || (attrs.has('variant') && staticAttr(attrs.get('variant')) === undefined);
            if (buttonVariants?.base) narrowing.push(buttonVariants.base);
            if (attrs.has('variant')) {
              const variant = staticAttr(attrs.get('variant'));
              const token = variant === undefined ? null : buttonVariants?.variants?.[variant];
              if (token) narrowing.push(token);
            } else {
              const token = buttonVariants?.variants?.[buttonVariants?.defaultVariant ?? ''];
              if (token) narrowing.push(token);
            }
            const className = staticAttr(attrs.get('className'));
            if (className !== undefined) narrowing.push(...tokensOf(className));
            const key = collapse(label);
            const id = `${file}|button|${key}`;
            // Two Buttons of one file with one label are one row; the looser narrowing is kept.
            const before = rows.get(id);
            if (!before) rows.set(id, { id, path: file, kind: 'button', key, narrowing: [...new Set(narrowing)], open });
            else {
              before.narrowing = before.narrowing.filter((token) => narrowing.includes(token));
              before.open = before.open || open;
            }
          }
        }
        if (staticAttr(attrs.get('type')) === 'checkbox') {
          const key = staticAttr(attrs.get('aria-label')) ?? staticAttr(attrs.get('id')) ?? staticAttr(attrs.get('name'));
          if (!key) addDynamic(file, 'checkbox', counters);
          else {
            const id = `${file}|checkbox|${collapse(key)}`;
            if (!rows.has(id)) rows.set(id, { id, path: file, kind: 'checkbox', key: collapse(key) });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { rows, dynamic };
}

function walkSource(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Test support is not product code: it quotes ring strings and renders nothing.
      if (entry.name === 'test-utils' || entry.name === '__tests__' || entry.name === '__mocks__') continue;
      walkSource(full, out);
    } else if (SOURCE_EXTS.some((ext) => entry.name.endsWith(ext)) && !/\.test\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function listTree(root = ROOT) {
  const files = walkSource(path.join(root, 'src'))
    .map((full) => ({ path: path.relative(root, full).split(path.sep).join('/'), text: fs.readFileSync(full, 'utf8') }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const buttonVariants = readButtonVariants(fs.readFileSync(path.join(root, BUTTON_SOURCE), 'utf8'));
  if (!buttonVariants.base || Object.keys(buttonVariants.variants).length === 0 || !buttonVariants.defaultVariant) {
    throw new Error(`could not read the Button variant map from ${BUTTON_SOURCE} (base ${buttonVariants.base}, default ${buttonVariants.defaultVariant})`);
  }
  return extractRows(files, buttonVariants);
}

// DECISION Phase 89.6-45 (dynamic-leftovers): dynamic rows are listed by file and unmatched stops by surface OVER guessing a match by a fuzzy label — a wrong match marks a row present that the walk never measured. Changing this is a decision, not a cleanup.
const dynamicLines = ({ dynamic }) => [...dynamic.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([file, count]) => `dynamic: ${file} ${count}`);

function listLines({ rows, dynamic }, { withRows = false } = {}) {
  const all = [...rows.values()];
  const count = (kind) => all.filter((row) => row.kind === kind && !row.dynamic).length;
  const lines = [
    `ring rows: ${count('ring')}`,
    `button rows: ${count('button')}`,
    `checkbox rows: ${count('checkbox')}`,
    `dynamic rows: ${all.filter((row) => row.dynamic).length}`,
    `total rows: ${all.filter((row) => !row.dynamic).length}`,
  ];
  lines.push(...dynamicLines({ dynamic }));
  if (withRows) for (const row of all) lines.push(`row: ${row.id}`);
  return lines;
}

// ---------- the join ----------

const stopName = (surface, stop, cell) => `${surface}#${stop.n}@${cell}`;
const labelOf = (stop) => collapse(stop.ariaLabel || stop.text || '');
/** What a stop is, in a few words, for a line a person reads: its tag, role and the start of its label. */
const whatOf = (stop) => `${stop.tag ?? '?'}${stop.role ? `[${stop.role}]` : ''} "${labelOf(stop).slice(0, 30)}"`;
/** The id of a stop that credited no row: <surface id>|<tag> <first 4 class tokens>. */
const unmatchedId = (surface, stop) => `${surface}|${[stop.tag ?? '?', ...(stop.classes ?? []).slice(0, 4)].join(' ')}`;

/** Read every results file of a folder (already parsed objects are accepted by joinResults too). */
function readResults(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
}

/**
 * Join the walked surfaces to the rows. Returns the printed lines and the facts the close check
 * reads (present, missing, red ids, ambiguous candidates per stop).
 */
export function joinResults(list, rawSurfaces) {
  // Rule (6): the second mask, before anything is matched, printed or used as a key.
  const surfaces = rawSurfaces.map(maskDeep);
  const staticRows = [...list.rows.values()].filter((row) => !row.dynamic);
  const ringRows = staticRows.filter((row) => row.kind === 'ring').map((row) => ({ row, key: row.key.map(mask), siblings: (row.siblings ?? []).map((literal) => literal.map(mask)) }));
  // Dynamic ring rows with a whole ring token in their fixed text: candidates by those tokens, never credited.
  const dynamicRingRows = [...list.rows.values()]
    .filter((row) => row.dynamic && row.kind === 'ring' && (row.fixedTokens ?? []).some((token) => RING_TOKEN.test(token)))
    .map((row) => ({ row, key: row.fixedTokens.map(mask), siblings: [], dynamic: true }));
  const buttonRows = staticRows.filter((row) => row.kind === 'button').map((row) => ({ row, key: mask(row.key), narrowing: row.narrowing.map(mask), open: row.open === true }));
  const checkboxRows = staticRows.filter((row) => row.kind === 'checkbox').map((row) => ({ row, key: mask(row.key) }));

  const present = new Set();
  const red = new Map(); // "id rule cell" -> true
  const ambiguous = []; // { stop, kind, ids }
  const unmatched = new Map(); // line -> count
  const unreached = [];
  const walkLines = [];
  const dateLines = [];
  const checkboxLines = [];
  const checkboxSeen = new Set();
  const g2Skipped = [];
  const stopLines = new Map(); // "surface|label|rule" -> { cells, sample }
  let stopsMeasured = 0;
  let msTotal = 0;
  const stopNames = new Set();

  for (const surface of surfaces) {
    const id = String(surface.id ?? '?');
    if (surface.unreached) {
      unreached.push(`unreached: ${id} ${surface.unreached}`);
      continue;
    }
    if (surface.broke) unreached.push(`unreached: ${id} broke: ${String(surface.broke).slice(0, 200)}`);
    const cells = Array.isArray(surface.cells) ? surface.cells : [];
    // The stop count of each cell, and how each cell's walk ended: a cell with no stops, or fewer
    // than its neighbours, says why (no-stops, left-scope, closed, returned, body, walk-cap).
    // AMENDED Phase 89.6-45 (D62): the enumerating walk ends enumerated or closed, and also says how
    // many elements each cell listed, how many rendered late, and how many listed gave no stop.
    const enumerated = cells.some((cell) => cell.listed !== undefined);
    const perCell = (field) => cells.map((cell) => (Array.isArray(cell[field]) ? cell[field].length : (cell[field] ?? '?'))).join(',');
    walkLines.push(
      `surface: ${id} stops ${cells.map((cell) => (cell.stops ?? []).length).join(',') || 'none'} ms ${surface.ms ?? '?'}${cells.length > 0 ? ` walk ${cells.map((cell) => cell.walk ?? '?').join(',')}` : ''}${enumerated ? ` listed ${perCell('listed')} late ${perCell('late')} skipped ${perCell('skipped')}` : ''}`,
    );
    msTotal += Number(surface.ms) || 0;
    // A date or time input keeps the focus across its inner fields (the Tab walk read the next field
    // as a stop already seen): each one the walk measured is named, for the first cell that has any,
    // so a reader can see it was read as ONE stop (Phase 89.6-45 D62).
    const dated = cells.map((cell) => ({ cell: cell.cell, stops: (cell.stops ?? []).filter((s) => s.tag === 'input' && /^(date|time|datetime-local|month|week)$/.test(String(s.type ?? ''))) })).find((entry) => entry.stops.length > 0);
    if (dated) dateLines.push(`date-inputs: ${id} ${dated.cell} ${dated.stops.map((s) => `#${s.n} ${s.type}`).join(', ')}`);
    // The checkbox ring's pixel read (Phase 89.6-49, see the checkbox-ring-read marker in the census
    // spec): one line per checkbox stop, for the first cell that read it, as the ambiguous lines are.
    for (const cell of cells) {
      for (const stop of cell.stops ?? []) {
        if (!stop.checkboxRing) continue;
        const key = `${id}#${stop.n}`;
        if (checkboxSeen.has(key)) continue;
        checkboxSeen.add(key);
        checkboxLines.push(`checkbox-ring: ${stopName(id, stop, cell.cell)} best ${stop.checkboxRing.best ?? 'none'} ground ${stop.checkboxRing.ground ?? 'none'}`);
      }
    }
    for (const cell of cells) {
      if (cell.walk === 'walk-cap') red.set(`${id}|walk ${'walk-cap'} ${cell.cell}`, { id: `${id}|walk`, rule: 'walk-cap', cell: cell.cell });
      for (const stop of cell.stops ?? []) {
        stopsMeasured += 1;
        const name = stopName(id, stop, cell.cell);
        stopNames.add(name);
        const classes = new Set(stop.ringHostClasses ?? stop.classes ?? []);
        const ownClasses = new Set(stop.classes ?? []);
        const credited = [];

        // (1) ring rows: every key token in the class list, maximal keys only.
        // AMENDED Phase 89.6-45 (D62, research Q3 finding 1): a candidate is dropped only when
        // another candidate's KEY strictly holds everything the candidate explains on this stop: its
        // key PLUS every literal written beside it in the same cn() call or array whose tokens are
        // all on the stop. On the key alone a row whose ring is one cn() argument lost to another
        // file's longer literal: Input.tsx's one-token ring literal could never be a candidate
        // (every input stop also holds the two-token key Button.tsx shares) and NextGameNightCard's
        // button was credited to MemberChipStack.tsx. The literals beside a row only keep it from
        // being dropped; they never break a tie, OVER judging maximal on the widened sets (built
        // first, in 5cf6778): CI runs 46215293169 and 46215303198 then credited the Friends and
        // group-home tabs to Tabs.tsx, which only Profile imports, because those tabs carry one of
        // TabsTrigger's other literals. Identical keys stay ambiguous; a ledger disambiguation names
        // the one stop that is a row's own.
        // AMENDED Phase 89.6-48 (D63): dynamic ring rows join the candidates by their fixed tokens; see the dynamic-competes marker.
        // DECISION Phase 89.6-48 (dynamic-competes): a dynamic ring row (a template literal with a substitution) competes for a stop by the whole tokens of its fixed text OVER leaving it out of the join. Left out, a static literal in another file whose tokens are all on a stop the dynamic literal drew was credited with it (CI run 46222134171: R07-library's owner chips, drawn by src/app/components/GroupLibrary.js ("shrink-0 max-w-full wrap-break-word px-3 py-1 min-h-11"), credited src/app/groupPlanning/page.js's chip row). A dynamic row is never counted in M and never credited; it only takes back a credit a static row cannot prove. Changing this is a decision, not a cleanup.
        let ringCandidates = [...ringRows, ...dynamicRingRows]
          .filter((candidate) => candidate.key.every((token) => classes.has(token)))
          .map((candidate) => {
            const tokens = new Set(candidate.key);
            for (const literal of candidate.siblings) if (literal.every((token) => classes.has(token))) for (const token of literal) tokens.add(token);
            return { ...candidate, tokens };
          });
        ringCandidates = ringCandidates.filter(
          (candidate) => !ringCandidates.some((other) => other !== candidate && other.key.length > candidate.tokens.size && [...candidate.tokens].every((token) => other.key.includes(token))),
        );
        // One static row left: credited. One dynamic row left: no credit and no ambiguous line (the
        // stop falls to unmatched:). Two or more: one ambiguous line naming every id left.
        if (ringCandidates.length === 1 && !ringCandidates[0].dynamic) credited.push(ringCandidates[0].row.id);
        else if (ringCandidates.length > 1) ambiguous.push({ stop: name, kind: 'ring', ids: ringCandidates.map((candidate) => candidate.row.id), what: whatOf(stop) });

        // (2) button rows: the accessible name, narrowed by the row's tokens.
        const label = labelOf(stop);
        if (label !== '') {
          // AMENDED Phase 89.6-45 (D62 continuation): maximal narrowing, as rule (1) keeps maximal
          // keys: a CLOSED candidate (static className and variant) whose narrowing tokens are a
          // strict subset of another candidate's is dropped, since the other one's extra tokens are
          // on the stop and a closed row cannot draw them. An open candidate (className or variant an
          // expression) is never dropped: its tokens at run time are unknown (CI runs 46218593244 and
          // 46218600560: the group invite page's own Go Home lost to two closed rows). An equal tie
          // stays ambiguous.
          let buttonCandidates = buttonRows.filter((candidate) => candidate.key === label && candidate.narrowing.every((token) => ownClasses.has(token)));
          buttonCandidates = buttonCandidates.filter(
            (candidate) =>
              candidate.open ||
              !buttonCandidates.some((other) => other !== candidate && other.narrowing.length > candidate.narrowing.length && candidate.narrowing.every((token) => other.narrowing.includes(token))),
          );
          if (buttonCandidates.length === 1) credited.push(buttonCandidates[0].row.id);
          else if (buttonCandidates.length > 1) ambiguous.push({ stop: name, kind: 'button', ids: buttonCandidates.map((candidate) => candidate.row.id), what: whatOf(stop) });
        }

        // (3) checkbox rows: the aria-label, id or name.
        if (stop.kind === 'checkbox' || stop.type === 'checkbox') {
          const names = [stop.ariaLabel, stop.id, stop.name].filter(Boolean).map(collapse);
          const checkboxCandidates = checkboxRows.filter((candidate) => names.includes(candidate.key));
          if (checkboxCandidates.length === 1) credited.push(checkboxCandidates[0].row.id);
          else if (checkboxCandidates.length > 1) ambiguous.push({ stop: name, kind: 'checkbox', ids: checkboxCandidates.map((candidate) => candidate.row.id), what: whatOf(stop) });
        }

        for (const rowId of credited) present.add(rowId);
        // Unmatched: no row of any kind was a candidate (an ambiguous stop is listed as ambiguous).
        if (credited.length === 0 && !ambiguous.some((entry) => entry.stop === name)) {
          const line = `unmatched: ${id} ${stop.tag ?? '?'} ${label || '(no label)'} ${[...ownClasses].slice(0, 4).join(' ')}`.trimEnd();
          unmatched.set(line, (unmatched.get(line) ?? 0) + 1);
        }

        // (5) red lines: one per failed rule per credited row id, or the unmatched id.
        // The unmatched id is built from the stop's tag and first class tokens, never its words: a
        // label can carry today's date or a seeded name, and a route keyed by it would go stale
        // (and read unrouted) on the next day's run. The words stay on the unmatched: and stop: lines.
        const ids = credited.length > 0 ? credited : [unmatchedId(id, stop)];
        for (const failure of stop.failures ?? []) {
          // Rule 10's G2 covers standalone text controls only: an icon-only control (a kebab, a
          // close X) and a link inside a sentence are named and not held to it.
          if (failure.rule === 'G2' && (stop.textInk === false || stop.inProse === true)) {
            g2Skipped.push(`g2-skipped: ${name} ${stop.textInk === false ? 'icon-only' : 'in-prose'}`);
            continue;
          }
          for (const rowId of ids) {
            red.set(`${rowId} ${failure.rule} ${cell.cell}`, { id: rowId, rule: failure.rule, cell: cell.cell });
            // One detail line per red id and rule: how many stops, where, and one stop's numbers.
            const key = `${rowId} ${failure.rule}`;
            const entry = stopLines.get(key) ?? { id: rowId, rule: failure.rule, count: 0, surfaces: new Set(), cells: new Set(), sample: stop, label, first: name };
            entry.count += 1;
            entry.surfaces.add(id);
            entry.cells.add(cell.cell);
            stopLines.set(key, entry);
          }
        }
      }
    }
  }

  const missing = staticRows.filter((row) => !present.has(row.id)).map((row) => row.id);
  const lines = [];
  lines.push(`rows present: ${staticRows.length - missing.length} of ${staticRows.length}`);
  lines.push(`stops measured: ${stopsMeasured} on ${surfaces.length} surfaces in ${msTotal} ms${stopsMeasured > 0 ? ` (${Math.round(msTotal / stopsMeasured)} ms per stop, reaches included)` : ''}`);
  lines.push(...walkLines);
  for (const entry of red.values()) lines.push(`red: ${entry.id} ${entry.rule} ${entry.cell}`);
  for (const entry of stopLines.values()) {
    const surfacesHit = [...entry.surfaces];
    const where = surfacesHit.length > 8 ? `${surfacesHit.slice(0, 8).join(',')} +${surfacesHit.length - 8} more` : surfacesHit.join(',');
    lines.push(`stop: ${entry.id} ${entry.rule} | ${entry.count} stops on ${where} in ${entry.cells.size} cells | e.g. ${entry.first} ${entry.sample.tag} "${entry.label.slice(0, 40)}" | ${numbersOf(entry.sample)}`);
  }
  lines.push(...dateLines);
  lines.push(...checkboxLines);
  lines.push(...g2Skipped);
  lines.push(...unreached);
  for (const [line, count] of unmatched) lines.push(count > 1 ? `${line} (x${count})` : line);
  const seenAmbiguous = new Set();
  for (const entry of ambiguous) {
    // One line per stop of the first cell that showed it; the close check reads them all.
    const key = `${entry.stop.replace(/@.*$/, '')}|${entry.ids.join(';')}`;
    if (seenAmbiguous.has(key)) continue;
    seenAmbiguous.add(key);
    lines.push(`ambiguous: ${entry.stop} ${entry.ids.join(' ; ')} | ${entry.what}`);
  }
  for (const rowId of missing) lines.push(`missing: ${rowId}`);
  lines.push(...dynamicLines(list));
  return { lines, present, missing, red: [...red.values()], ambiguous, staticRows, stops: stopNames };
}

/** The numbers of one stop, for a stop: line. */
function numbersOf(stop) {
  if (stop.notHouse) return `NOT THE HOUSE RING: ${String(stop.notHouse).replace(/\s+/g, ' ').slice(0, 160)}`;
  if (stop.kind === 'checkbox') return `checkbox outline-style ${stop.outlineStyle ?? '?'} box-shadow ${String(stop.boxShadow ?? '?').slice(0, 60)}`;
  const i = stop.inkToRing;
  const clip = stop.clippedBy ? `${String(stop.clippedBy.by).slice(0, 70)} ${JSON.stringify(stop.clippedBy.over)}` : 'null';
  return `radius ${stop.radius} ringRadius ${stop.ringRadius} ratio ${stop.ratio} bandRatio ${stop.bandRatio} inkToRing L${i?.left} R${i?.right} clippedBy ${clip}`;
}

// ---------- the close check ----------

// DECISION Phase 89.6-45 (close): --close fails on an unexplained missing row or an unrouted red stop OVER a presence-only count — nothing exits the census into thin air (R10); a route must name a scheduled plan or phase or carry the owner's dated words. Changing this is a decision, not a cleanup.
//
// The ledger (scripts/ring-census-ledger.json) has three maps, each keyed by an id this script prints:
//   reasons          a row no non-writing reach can render: "owner YYYY-MM-DD: ...", "Phase N: ...",
//                    or "89.6-NN: stage <state> for <row>" (NN is never 46: plan 46 stages nothing)
//   disambiguations  a row missing only because its stop was ambiguous: the ONE measured stop that
//                    is its own, "<surface id>#<n>@<cell id>", among that stop's ambiguous
//                    candidates, and named by no other row (it then counts as present)
//   routed           a red id: "89.6-NN: ...", "Phase N: ..." or "owner YYYY-MM-DD: ..."; a route to
//                    plan 46 is one of the route forms below
const OWNER_WORDS = /^owner \d{4}-\d{2}-\d{2}: \S/;
const PHASE_WORDS = /^Phase \d+(?:\.\d+)*: \S/;
const PLAN_WORDS = /^89\.6-(\d+): \S/;
const STAGE_WORDS = /^89\.6-(\d+): stage \S.* for \S/;
const STOP_NAME = /^\S.*#\d+@\S+$/;
const ROW_ID = /^src\/[^|]+\|(?:ring|button|checkbox)\|/;
const PLAN_46_ROUTES = [
  /^89\.6-46: G1 radius at \S+$/,
  /^89\.6-46: G4 inset at \S+$/,
  /^89\.6-46: BP-5 scroll padding at \S+$/,
  /^89\.6-46: G2 side room at \S+$/,
  /^89\.6-46: house ring at \S+$/,
  /^89\.6-46: checkbox browser ring at \S+$/,
  /^89\.6-46: contrast floor (?:ratio|band-ratio) \S+ \S+ at \S+$/,
  /^89\.6-46: owner look item — \S/,
];

const validReason = (reason) => {
  if (typeof reason !== 'string' || reason.startsWith('89.6-46:')) return false;
  if (OWNER_WORDS.test(reason) || PHASE_WORDS.test(reason)) return true;
  const stage = reason.match(STAGE_WORDS);
  return stage !== null && stage[1] !== '46';
};
const validRoute = (route) => {
  if (typeof route !== 'string') return false;
  // An id red for two rules carries one form per rule, joined by "; ".
  if (route.startsWith('89.6-46:')) return route.split('; ').every((part) => PLAN_46_ROUTES.some((form) => form.test(part)));
  return PLAN_WORDS.test(route) || PHASE_WORDS.test(route) || OWNER_WORDS.test(route);
};

/** The close check over one join and one ledger: its lines, and whether every gap is explained. */
export function closeCheck(joined, ledger) {
  const problems = [];
  const reasons = ledger.reasons ?? {};
  const routed = ledger.routed ?? {};
  const disambiguations = ledger.disambiguations ?? {};
  const staticIds = new Set(joined.staticRows.map((row) => row.id));
  const candidatesOf = new Map();
  for (const entry of joined.ambiguous) {
    const set = candidatesOf.get(entry.stop) ?? new Set();
    for (const id of entry.ids) set.add(id);
    candidatesOf.set(entry.stop, set);
  }

  // Disambiguations: one measured stop credits one row.
  const namedBy = new Map();
  for (const [row, stopNamed] of Object.entries(disambiguations)) {
    const rows = namedBy.get(stopNamed) ?? [];
    rows.push(row);
    namedBy.set(stopNamed, rows);
  }
  const disambiguated = new Set();
  for (const [row, stopNamed] of Object.entries(disambiguations)) {
    if (!staticIds.has(row)) problems.push(`a disambiguation names a row the list no longer produces: ${row}`);
    else if (joined.present.has(row)) problems.push(`a stale disambiguation: the row is credited by its own match: ${row}`);
    else if (typeof stopNamed !== 'string' || !STOP_NAME.test(stopNamed)) problems.push(`a disambiguation is not <surface id>#<n>@<cell id>: ${row}`);
    else if (!joined.stops.has(stopNamed)) problems.push(`a disambiguation names a stop the walk did not measure (${stopNamed}): ${row}`);
    else if (!(candidatesOf.get(stopNamed)?.has(row) ?? false)) problems.push(`a disambiguation names a stop (${stopNamed}) whose ambiguous candidates do not include the row: ${row}`);
    else if ((namedBy.get(stopNamed) ?? []).length > 1) problems.push(`two rows name one stop (${stopNamed}); one stop credits one row: ${row}`);
    else disambiguated.add(row);
  }

  // Reasons.
  for (const [row, reason] of Object.entries(reasons)) {
    if (!staticIds.has(row)) problems.push(`a reason names a row the list no longer produces: ${row}`);
    else if (joined.present.has(row)) problems.push(`a stale reason: the row is credited by its own match: ${row}`);
    else if (!validReason(reason)) problems.push(`a reason is not in the grammar (owner YYYY-MM-DD: , Phase N: , or 89.6-NN: stage <state> for <row>, never 89.6-46): ${row}`);
  }

  // Missing rows.
  const stillMissing = joined.missing.filter((row) => !disambiguated.has(row));
  for (const row of stillMissing) {
    if (!(row in reasons)) problems.push(`a missing row with no reason and no disambiguation: ${row}`);
  }

  // Red stops and their routes.
  const redIds = new Set(joined.red.map((entry) => entry.id));
  const unrouted = new Set();
  for (const entry of joined.red) {
    if (entry.rule === 'walk-cap') problems.push(`a walk hit the Tab cap (a census-spec defect, fixed in the spec, never routed): ${entry.id} ${entry.cell}`);
    else if (!(entry.id in routed)) unrouted.add(entry.id);
  }
  for (const id of unrouted) problems.push(`a red id with no route: ${id}`);
  for (const [key, route] of Object.entries(routed)) {
    if (!validRoute(route)) problems.push(`a route does not name a scheduled plan or phase or the owner's dated words, or is not a plan 46 route form: ${key}`);
    if (ROW_ID.test(key) && !staticIds.has(key)) problems.push(`a route names a row the list no longer produces: ${key}`);
    else if (!redIds.has(key)) problems.push(`a stale route: its stops are no longer red: ${key}`);
  }

  const total = joined.staticRows.length;
  const present = total - stillMissing.length;
  const lines = problems.map((problem) => `close: ${problem}`);
  lines.push(`rows present: ${present} of ${total}`);
  const notOwner = stillMissing.filter((row) => !(typeof reasons[row] === 'string' && reasons[row].startsWith('owner ')));
  if (present === total || notOwner.length === 0) lines.push('AC-8: met');
  else {
    const prefixes = [...new Set(notOwner.map((row) => (typeof reasons[row] === 'string' ? reasons[row].split(':')[0] : 'no reason')))].sort();
    lines.push(`AC-8: open — ${notOwner.length} rows (${prefixes.join(', ')})`);
  }
  lines.push(`close: ${problems.length} problems (${stillMissing.filter((row) => !(row in reasons)).length} missing rows unexplained, ${unrouted.size} red ids unrouted)`);
  lines.push(problems.length === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
  return { pass: problems.length === 0, lines };
}

// ---------- the self-test ----------

const FIXTURE_BUTTON = `
const buttonVariants = cva(['btn', 'focus:outline-hidden focus-visible:focus-ring'].join(' '), {
  variants: { variant: { primary: 'btn-primary', danger: 'btn-danger', ghost: 'bg-transparent' } },
  defaultVariants: { variant: 'primary' },
});
`;

const FIXTURE_FILES = [
  {
    path: 'src/app/a.js',
    text: `
// A comment quoting 'underline focus-visible:focus-ring' is not a row.
export const A = () => (
  <div>
    <a href="/x" className="underline rounded-sm focus-visible:focus-ring">Don't go</a>
    <input type="file" className="sr-only peer" />
    <label className="border-2 rounded-md peer-focus-visible:focus-ring">Attach</label>
    <Button variant="primary">Save</Button>
    <Button>{label}</Button>
    <input type="checkbox" id="agree" />
  </div>
);
`,
  },
];

const stop = (n, fields) => ({ n, tag: 'button', type: '', role: '', ariaLabel: '', id: '', name: '', classes: [], text: '', kind: 'house', failures: [], ...fields });
const FIXTURE_STOPS = [
  stop(1, { tag: 'a', classes: ['underline', 'rounded-sm', 'focus-visible:focus-ring'], text: "Don't go" }),
  stop(2, { tag: 'input', type: 'file', classes: ['sr-only', 'peer'], ringHostClasses: ['border-2', 'rounded-md', 'peer-focus-visible:focus-ring'], text: 'Attach' }),
  stop(3, { classes: ['btn', 'btn-primary'], text: 'Save' }),
  stop(4, { tag: 'input', type: 'checkbox', kind: 'checkbox', id: 'agree' }),
  stop(5, { tag: 'a', classes: ['text-sm'], text: 'Nobody lists me' }),
];
const surfaceOf = (stops, id = 'R17') => [{ id, ms: 1000, cells: [{ cell: '320x568-dark-200', walk: 'returned', stops }] }];

function selfTest() {
  const failures = [];
  const check = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  };
  const variants = readButtonVariants(FIXTURE_BUTTON);
  check('the variant map', variants, { base: 'btn', variants: { primary: 'btn-primary', danger: 'btn-danger', ghost: null }, defaultVariant: 'primary' });

  const list = extractRows(FIXTURE_FILES, variants);
  check('the list', listLines(list), ['ring rows: 2', 'button rows: 1', 'checkbox rows: 1', 'dynamic rows: 1', 'total rows: 4', 'dynamic: src/app/a.js 1']);
  check(
    'the row ids',
    [...list.rows.keys()],
    [
      'src/app/a.js|ring|focus-visible:focus-ring rounded-sm underline',
      'src/app/a.js|ring|border-2 peer-focus-visible:focus-ring rounded-md',
      'src/app/a.js|button|Save',
      'src/app/a.js|button|dynamic#1',
      'src/app/a.js|checkbox|agree',
    ],
  );

  const joined = joinResults(list, surfaceOf(FIXTURE_STOPS));
  check('the join: every static row present', joined.lines[0], 'rows present: 4 of 4');
  check(
    'the join: the stop nobody lists',
    joined.lines.filter((line) => line.startsWith('unmatched:')),
    ['unmatched: R17 a Nobody lists me text-sm'],
  );
  // The peer form is matched on the ring host's classes: without them the row is missing.
  const withoutHost = FIXTURE_STOPS.map((s) => (s.n === 2 ? { ...s, ringHostClasses: undefined } : s));
  check('the join: the peer stop read by its own classes', joinResults(list, surfaceOf(withoutHost)).lines[0], 'rows present: 3 of 4');

  // The red lines use the credited row id, or the unmatched id.
  const redStops = [
    stop(1, { tag: 'a', classes: ['underline', 'rounded-sm', 'focus-visible:focus-ring'], text: "Don't go", failures: [{ rule: 'G1-radius', message: 'x' }] }),
    stop(2, { tag: 'a', classes: ['text-sm'], text: 'Nobody lists me', failures: [{ rule: 'cut', message: 'x' }] }),
  ];
  check(
    'the join: red lines',
    joinResults(list, surfaceOf(redStops)).lines.filter((line) => line.startsWith('red:')),
    ['red: src/app/a.js|ring|focus-visible:focus-ring rounded-sm underline G1-radius 320x568-dark-200', 'red: R17|a text-sm cut 320x568-dark-200'],
  );
  check(
    'the join: an unreached surface',
    joinResults(list, [{ id: 'R99', unreached: 'no reach' }]).lines.filter((line) => line.startsWith('unreached:')),
    ['unreached: R99 no reach'],
  );
  // ---- Task 2: dynamic rows by file, ambiguity, narrowing, the second mask, G2 for standalone text only ----
  const linesOf = (lines, prefix) => lines.filter((line) => line.startsWith(prefix));
  const file = (path, text) => ({ path, text });

  const twoDynamic = extractRows([file('src/app/dyn.js', 'export const D = () => (<div><Button>{a}</Button><Button aria-label={b}>x</Button></div>);')], variants);
  check('two dynamic Buttons: listed by file', linesOf(listLines(twoDynamic), 'dynamic:'), ['dynamic: src/app/dyn.js 2']);
  const dynamicRing = extractRows([file('src/app/ringdyn.js', 'export const c = `px-2 focus-visible:focus-ring ${extra}`;')], variants);
  check('a ring literal with a substitution: a dynamic row, never in M', listLines(dynamicRing), ['ring rows: 0', 'button rows: 0', 'checkbox rows: 0', 'dynamic rows: 1', 'total rows: 0', 'dynamic: src/app/ringdyn.js 1']);
  check('the join lists dynamic rows by file too', linesOf(joinResults(dynamicRing, []).lines, 'dynamic:'), ['dynamic: src/app/ringdyn.js 1']);

  // (v) the same ring literal in two files: ambiguous, neither credited.
  const twins = extractRows([file('src/app/one.js', "const a = 'rounded-sm focus-visible:focus-ring';"), file('src/app/two.js', "const b = 'focus-visible:focus-ring rounded-sm';")], variants);
  const twinJoin = joinResults(twins, surfaceOf([stop(1, { tag: 'a', classes: ['rounded-sm', 'focus-visible:focus-ring'], text: 'x' })]));
  check('(v) identical ring keys in two files: none credited', twinJoin.lines[0], 'rows present: 0 of 2');
  check(
    '(v) identical ring keys in two files: one ambiguous line with both ids',
    linesOf(twinJoin.lines, 'ambiguous:'),
    ['ambiguous: R17#1@320x568-dark-200 src/app/one.js|ring|focus-visible:focus-ring rounded-sm ; src/app/two.js|ring|focus-visible:focus-ring rounded-sm | a "x"'],
  );
  // (vii) a bare literal and a longer one that contains it: only the longer one is credited.
  const nested = extractRows([file('src/app/bare.js', "const a = 'focus-visible:focus-ring';"), file('src/app/long.js', "const b = 'underline focus-visible:focus-ring';")], variants);
  const nestedJoin = joinResults(nested, surfaceOf([stop(1, { tag: 'a', classes: ['underline', 'focus-visible:focus-ring'], text: 'x' })]));
  check('(vii) a strict subset key is dropped', [nestedJoin.lines[0], [...nestedJoin.present]], ['rows present: 1 of 2', ['src/app/long.js|ring|focus-visible:focus-ring underline']]);
  // (xi) the maximal-key rule with split cn() literals (D62, research Q3 finding 1). A row whose ring
  // literal is ONE argument of a cn() call is not dropped for another file's longer literal when the
  // stop also carries the row's other literals of that call. Input-shaped: the ring is its own
  // one-token literal after a literal holding focus:outline-hidden; a Button-shaped base literal in
  // another file holds the two tokens. The input stop is Input's, never Button's.
  const inputFiles = [
    file('src/components/ui/Input.tsx', "const controlClass = cn('block w-full p-2', 'focus:outline-hidden focus-visible:border-input', 'focus-visible:focus-ring');"),
    file('src/components/ui/Btn.tsx', "const base = ['btn inline-flex', 'focus:outline-hidden focus-visible:focus-ring'].join(' ');"),
  ];
  const inputJoin = joinResults(
    extractRows(inputFiles, variants),
    surfaceOf([stop(1, { tag: 'input', classes: ['block', 'w-full', 'p-2', 'focus:outline-hidden', 'focus-visible:border-input', 'focus-visible:focus-ring'] })]),
  );
  // The Input row is now a candidate (so a ledger disambiguation can credit it); Btn.tsx's key does not
  // hold Input's widened tokens, so neither drops the other.
  check('(xi) an Input-shaped stop names the Input ring row among its candidates', [[...inputJoin.present], linesOf(inputJoin.lines, 'ambiguous:').map((line) => line.includes('src/components/ui/Input.tsx|ring|focus-visible:focus-ring'))], [[], [true]]);
  // (xii) NextGameNightCard-shaped: its ring literal is one cn() argument and the other holds
  // active:opacity-75; a MemberChipStack-shaped literal in another file holds active:opacity-75 plus
  // the ring. The card's stop is the card's.
  const cardFiles = [
    file('src/app/components/Card.tsx', "const C = () => <button className={cn('block w-full min-h-11 text-left active:opacity-75', 'focus:outline-hidden focus-visible:focus-ring')} />;"),
    file('src/app/components/Chips.tsx', "const S = () => <span className={cn('inline-flex min-h-11 rounded-full', 'active:opacity-75 focus:outline-hidden focus-visible:focus-ring')} />;"),
  ];
  const cardJoin = joinResults(
    extractRows(cardFiles, variants),
    surfaceOf([stop(1, { classes: ['block', 'w-full', 'min-h-11', 'text-left', 'active:opacity-75', 'focus:outline-hidden', 'focus-visible:focus-ring'], text: 'Next game night' })]),
  );
  check('(xii) a card-shaped stop is never credited to the chip stack; the card row is a candidate', [[...cardJoin.present], linesOf(cardJoin.lines, 'ambiguous:').map((line) => line.includes('src/app/components/Card.tsx|ring|'))], [[], [true]]);
  // The chip stack's own stop still credits the chip stack (the card's other literal is not on it).
  const chipJoin = joinResults(
    extractRows(cardFiles, variants),
    surfaceOf([stop(1, { tag: 'span', classes: ['inline-flex', 'min-h-11', 'rounded-full', 'active:opacity-75', 'focus:outline-hidden', 'focus-visible:focus-ring'] })]),
  );
  check('(xii) a chip-stack stop still credits the chip stack', [...chipJoin.present], ['src/app/components/Chips.tsx|ring|active:opacity-75 focus-visible:focus-ring focus:outline-hidden']);
  // (xiv) a literal beside a ring literal never breaks a tie between identical keys. CI runs
  // 46215293169 and 46215303198 credited the Friends and group-home tab buttons (R04, R07) to
  // Tabs.tsx, which only the Profile page imports: those tabs come from a source the list does not
  // hold as a static ring row, and they happen to carry one of TabsTrigger's other literals. Two
  // identical keys stay ambiguous whatever else is on the stop.
  const tieFiles = [
    file('src/components/ui/TabsLike.tsx', "const T = () => <b className={cn('border-b-2 border-transparent', 'focus:outline-hidden focus-visible:focus-ring-inset')} />;"),
    file('src/app/components/CardLike.tsx', "const C = () => <b className={cn('flex-1 px-3', 'focus:outline-hidden focus-visible:focus-ring-inset')} />;"),
  ];
  const tieJoin = joinResults(extractRows(tieFiles, variants), surfaceOf([stop(1, { classes: ['inline-flex', 'border-b-2', 'border-transparent', 'focus:outline-hidden', 'focus-visible:focus-ring-inset'], text: 'Friends' })]));
  check('(xiv) identical keys stay ambiguous though one has a literal beside it on the stop', [[...tieJoin.present], linesOf(tieJoin.lines, 'ambiguous:').length], [[], 1]);
  // (xvi) a dynamic ring row competes for a stop by the whole tokens of its fixed text (Phase 89.6-48,
  // D63). D63-shaped: a static ring literal of 15 tokens as one branch of a conditional className
  // (groupPlanning/page.js's Switch poll chip), and a template literal whose fixed head holds 16
  // tokens, the ring among them, before its substitution (GroupLibrary.js's owner chip). CI run
  // 46222134171 credited the static row from a stop the template drew (R07-library).
  const d63Files = [
    file(
      'src/app/planning.js',
      "export const P = ({ pressed }) => <button className={pressed ? 'max-w-full px-3 py-1 min-h-11 min-w-11 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring bg-btn-primary text-btn-primary-text' : 'max-w-full px-3 py-1 min-h-11 min-w-11 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring bg-surface-muted text-content-secondary hover:text-content-primary'} />;",
    ),
    file(
      'src/app/library.js',
      "export const L = ({ on }) => <button className={`shrink-0 max-w-full wrap-break-word px-3 py-1 min-h-11 md:min-h-0 min-w-11 md:min-w-0 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring ${on ? 'bg-btn-primary text-btn-primary-text' : 'bg-surface-muted text-content-secondary hover:text-content-primary'}`} />;",
    ),
  ];
  const d63List = extractRows(d63Files, variants);
  const libraryHead = 'shrink-0 max-w-full wrap-break-word px-3 py-1 min-h-11 md:min-h-0 min-w-11 md:min-w-0 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring'.split(' ');
  const libraryJoin = joinResults(d63List, surfaceOf([stop(1, { classes: [...libraryHead, 'bg-surface-muted', 'text-content-secondary', 'hover:text-content-primary'], text: 'Alice' })], 'R07-library'));
  const unpressedId = 'src/app/planning.js|ring|active:opacity-75 bg-surface-muted focus-visible:focus-ring focus:outline-hidden font-bold hover:text-content-primary max-w-full min-h-11 min-w-11 px-3 py-1 rounded-full text-content-secondary text-sm transition-colors';
  check(
    '(xvi) a: a stop the template literal drew credits no ring row; one ambiguous line names the static row and the dynamic one',
    [[...libraryJoin.present], linesOf(libraryJoin.lines, 'ambiguous:').map((line) => [line.includes(unpressedId), line.includes('src/app/library.js|ring|dynamic#1')])],
    [[], [[true, true]]],
  );
  const planningJoin = joinResults(
    d63List,
    surfaceOf([stop(1, { classes: 'max-w-full px-3 py-1 min-h-11 min-w-11 rounded-full text-sm font-bold active:opacity-75 transition-colors focus:outline-hidden focus-visible:focus-ring bg-surface-muted text-content-secondary hover:text-content-primary'.split(' '), text: 'Poll' })], 'R08'),
  );
  check('(xvi) b: the static row keeps the credit of its own stop', [planningJoin.lines.find((line) => line.startsWith('rows present:')), [...planningJoin.present]], ['rows present: 1 of 2', [unpressedId]]);
  // MemberChipStack-shaped: another file's static key of three tokens, a strict subset of the
  // template's fixed tokens. The dynamic row out-ranks it by the maximal rule and is never credited.
  const chipFiles = [
    file('src/app/components/Stack.tsx', "export const S = () => <span className={cn('inline-flex min-h-11', 'active:opacity-75 focus:outline-hidden focus-visible:focus-ring')} />;"),
    d63Files[1],
  ];
  const chipStackJoin = joinResults(extractRows(chipFiles, variants), surfaceOf([stop(1, { classes: [...libraryHead, 'bg-surface-muted'], text: 'Bob' })], 'R07-library'));
  check(
    '(xvi) c: a dynamic row out-ranks a static subset key: nothing credited, no ambiguous line, one unmatched line',
    [[...chipStackJoin.present], linesOf(chipStackJoin.lines, 'ambiguous:').length, linesOf(chipStackJoin.lines, 'unmatched:').length],
    [[], 0, 1],
  );
  // A template literal whose only ring token touches a substitution has no whole ring token: it never
  // competes, so an existing static credit stands (kept whole, its fixed tokens would hold the static key).
  const touchFiles = [file('src/app/one.js', "const a = 'rounded-sm focus-visible:focus-ring';"), file('src/app/touch.js', 'const t = `rounded-sm px-2 focus-visible:focus-ring${suffix}`;')];
  const touchJoin = joinResults(extractRows(touchFiles, variants), surfaceOf([stop(1, { tag: 'a', classes: ['rounded-sm', 'px-2', 'focus-visible:focus-ring'], text: 'x' })]));
  check('(xvi) d: a ring token touching a substitution never competes; the static credit stands', [...touchJoin.present], ['src/app/one.js|ring|focus-visible:focus-ring rounded-sm']);
  // Partial tokens: the head's last token when the head does not end in whitespace, a span's first
  // token when it does not start in whitespace, and a span's last token when it is not the last span
  // and does not end in whitespace.
  const partial = extractRows([file('src/app/partial.js', 'const p = `focus-visible:focus-ring a b${x}c d ${y} e f${z}g h`;')], variants);
  check('(xvi) e: partial tokens are dropped from the fixed tokens', partial.rows.get('src/app/partial.js|ring|dynamic#1')?.fixedTokens, ['a', 'd', 'e', 'focus-visible:focus-ring', 'h']);

  // (xvii) the checkbox ring's pixel read (Phase 89.6-49): each checkbox stop with a reading prints
  // one checkbox-ring: line, once per stop for the first cell that read it, masked like every line;
  // a reading under 3:1 carries a ratio failure, which prints a red: line for the credited row.
  const ringStop = (best, failures) => stop(1, { tag: 'input', type: 'checkbox', kind: 'checkbox', id: 'agree', checkboxRing: { best, ground: '#ffffff', tones: ['#101010'] }, failures });
  const lowRing = joinResults(list, [
    {
      id: 'R17',
      ms: 1000,
      cells: [
        { cell: '320x568-dark-200', walk: 'enumerated', stops: [ringStop(2.1, [{ rule: 'ratio', message: 'checkbox ring, pixel read: best 2.1 against #ffffff' }])] },
        { cell: '320x568-light-200', walk: 'enumerated', stops: [ringStop(2.1, [{ rule: 'ratio', message: 'checkbox ring, pixel read: best 2.1 against #ffffff' }])] },
      ],
    },
  ]);
  check(
    '(xvii) a: a ring under 3:1 prints one checkbox-ring: line and its red: lines for the credited row',
    [linesOf(lowRing.lines, 'checkbox-ring:'), linesOf(lowRing.lines, 'red:')],
    [
      ['checkbox-ring: R17#1@320x568-dark-200 best 2.1 ground #ffffff'],
      ['red: src/app/a.js|checkbox|agree ratio 320x568-dark-200', 'red: src/app/a.js|checkbox|agree ratio 320x568-light-200'],
    ],
  );
  const highRing = joinResults(list, surfaceOf([ringStop(4.5, [])]));
  check('(xvii) b: a ring at 4.5:1 prints its checkbox-ring: line and no red: line', [linesOf(highRing.lines, 'checkbox-ring:'), linesOf(highRing.lines, 'red:')], [['checkbox-ring: R17#1@320x568-dark-200 best 4.5 ground #ffffff'], []]);
  const maskedRing = joinResults(list, surfaceOf([stop(1, { tag: 'input', type: 'checkbox', kind: 'checkbox', id: 'agree', checkboxRing: { best: 3.2, ground: 'a@b.co', tones: [] }, failures: [] })]));
  check('(xvii) c: the line is masked like every line', linesOf(maskedRing.lines, 'checkbox-ring:'), ['checkbox-ring: R17#1@320x568-dark-200 best 3.2 ground [masked]']);
  // (i) two files with a static Cancel Button and one Cancel stop.
  const cancels = extractRows([file('src/app/c1.js', 'export const A = () => <Button>Cancel</Button>;'), file('src/app/c2.js', 'export const B = () => <Button>Cancel</Button>;')], variants);
  const cancelStops = surfaceOf([stop(1, { classes: ['btn', 'btn-primary'], text: 'Cancel' })]);
  const cancelJoin = joinResults(cancels, cancelStops);
  check('(i) two Cancel rows, one Cancel stop', [cancelJoin.lines[0], linesOf(cancelJoin.lines, 'ambiguous:').length], ['rows present: 0 of 2', 1]);
  // (xiii) the maximal rule for Button rows too (D62 continuation, Rule 1): two "Leave Group" Buttons
  // of one variant, one with className="ml-auto". A stop carrying ml-auto is the className one (its
  // narrowing is a strict superset of the other's); a stop without it can only be the other. The
  // plain tie of (i) stays ambiguous. CI showed the D13 "Leave Group" stop renumbered between two
  // runs of one head, so a disambiguation naming it could not hold.
  const leaves = extractRows(
    [file('src/app/settings.js', 'export const A = () => <Button variant="danger">Leave Group</Button>;'), file('src/app/members.js', 'export const B = () => <Button variant="danger" className="ml-auto">Leave Group</Button>;')],
    variants,
  );
  const leaveOf = (classes) => [...joinResults(leaves, surfaceOf([stop(1, { classes, text: 'Leave Group' })])).present];
  check('(xiii) a Leave Group stop with ml-auto credits the className Button row', leaveOf(['btn', 'btn-danger', 'ml-auto']), ['src/app/members.js|button|Leave Group']);
  check('(xiii) a Leave Group stop without ml-auto credits the plain Button row', leaveOf(['btn', 'btn-danger']), ['src/app/settings.js|button|Leave Group']);
  // (xv) a Button whose className or variant is an expression is open: its classes at run time are
  // unknown, so a closed row with more static tokens never drops it. CI runs 46218593244 and
  // 46218600560 credited the group invite page's own Go Home (R11-preview-failed) to nobody but the
  // accept and restore pages, whose static className="w-full text-center" it also renders.
  const homes = extractRows(
    [
      file('src/app/invite/group/page.js', "export const G = () => <Button asChild variant={failed ? 'secondary' : 'primary'} className={failed ? 'w-full text-center mt-3' : 'w-full text-center'}>Go Home</Button>;"),
      file('src/app/restore/page.tsx', 'export const R = () => <Button asChild variant="primary" className="w-full text-center">Go Home</Button>;'),
    ],
    variants,
  );
  const homeJoin = joinResults(homes, surfaceOf([stop(1, { tag: 'a', classes: ['btn', 'btn-primary', 'w-full', 'text-center'], text: 'Go Home' })]));
  check('(xv) an open Button row is never dropped for a closed row with more tokens', [[...homeJoin.present], linesOf(homeJoin.lines, 'ambiguous:').length], [[], 1]);
  // (vi) a Button stop credits its Button row and the Button ring row: two kinds, no ambiguity.
  const saveFiles = [file('src/components/ui/Button.tsx', FIXTURE_BUTTON), file('src/app/save.js', 'export const S = () => <Button>Save</Button>;')];
  const saveJoin = joinResults(extractRows(saveFiles, variants), surfaceOf([stop(1, { classes: ['btn', 'btn-primary', 'focus:outline-hidden', 'focus-visible:focus-ring'], text: 'Save' })]));
  check('(vi) a Button stop credits one row per kind', [saveJoin.lines[0], linesOf(saveJoin.lines, 'ambiguous:')], ['rows present: 2 of 2', []]);
  // (viii) a ghost Button narrows by no variant token; a primary one of the same label needs btn-primary.
  const ghostFiles = [file('src/app/g.js', 'export const G = () => <Button variant="ghost">More</Button>;'), file('src/app/p.js', 'export const P = () => <Button>More</Button>;')];
  const ghostJoin = joinResults(extractRows(ghostFiles, variants), surfaceOf([stop(1, { classes: ['btn', 'bg-transparent'], text: 'More' })]));
  check('(viii) a ghost Button row is matched with no btn- token', [...ghostJoin.present], ['src/app/g.js|button|More']);

  // Rule (6): raw, unmasked stops come out masked on every line and in every id.
  const raw = surfaceOf([
    stop(1, { tag: 'select', ariaLabel: 'Role for a@b.co', id: 'a@b.co', name: '+1 202 555 0123', classes: ['x'], failures: [{ rule: 'cut', message: 'm' }] }),
    stop(2, { tag: 'a', text: '+1 202 555 0123', id: '+1 202 555 0123', name: 'a@b.co', classes: ['y'], failures: [{ rule: 'G1-radius', message: 'm' }] }),
    stop(3, { classes: ['btn', 'btn-primary'], text: 'Cancel', ariaLabel: '', id: 'a@b.co' }),
  ]);
  const rawJoin = joinResults(cancels, raw);
  const leaked = rawJoin.lines.filter((line) => line.includes('a@b.co') || /202\D*555\D*0123/.test(line));
  check('rule (6): nothing unmasked on any line', leaked, []);
  check(
    'rule (6): the masked forms',
    [...linesOf(rawJoin.lines, 'unmatched:'), ...linesOf(rawJoin.lines, 'red:')],
    [
      'unmatched: R17 select Role for [masked] x',
      'unmatched: R17 a [masked] y',
      'red: R17|select x cut 320x568-dark-200',
      'red: R17|a y G1-radius 320x568-dark-200',
    ],
  );
  check('rule (6): a class token is masked in the unmatched id', joinResults(cancels, surfaceOf([stop(1, { tag: 'a', classes: ['a@b.co'], text: 'x', failures: [{ rule: 'cut', message: 'm' }] })])).red.map((entry) => entry.id), ['R17|a [masked]']);
  check('rule (6): the ids the close check reads', rawJoin.red.map((entry) => entry.id), ['R17|select x', 'R17|a y']);

  // G2 covers standalone text controls only.
  const g2 = [{ rule: 'G2', message: 'm' }];
  const g2Join = joinResults(
    list,
    surfaceOf([
      stop(1, { ariaLabel: 'More actions', classes: ['p-1'], textInk: false, inProse: false, failures: g2 }),
      stop(2, { tag: 'a', text: 'terms', classes: ['underline'], textInk: true, inProse: true, failures: g2 }),
      stop(3, { text: 'Remove', classes: ['text-sm'], textInk: true, inProse: false, textControl: true, failures: g2 }),
    ]),
  );
  check(
    'G2: icon-only and in-prose stops are skipped, a standalone text stop is red',
    [...linesOf(g2Join.lines, 'g2-skipped:'), ...linesOf(g2Join.lines, 'red:')],
    ['g2-skipped: R17#1@320x568-dark-200 icon-only', 'g2-skipped: R17#2@320x568-dark-200 in-prose', 'red: R17|button text-sm G2 320x568-dark-200'],
  );

  // ---- Task 3: the close check ----
  const closeOf = (rowList, surfaces, ledger) => {
    const result = closeCheck(joinResults(rowList, surfaces), { reasons: {}, routed: {}, disambiguations: {}, ...ledger });
    return { pass: result.pass, lines: result.lines };
  };
  const verdict = (result) => (result.pass ? 'PASS' : 'FAIL');
  const C1 = 'src/app/c1.js|button|Cancel';
  const C2 = 'src/app/c2.js|button|Cancel';
  const CANCEL_STOP = 'R17#1@320x568-dark-200';
  const OWNER = 'owner 2026-11-23: one Cancel is enough';
  check('(i) close: two missing Cancel rows, nothing in the ledger', verdict(closeOf(cancels, cancelStops, {})), 'FAIL');
  check('(ii) close: a free-text reason', verdict(closeOf(cancels, cancelStops, { reasons: { [C1]: 'because', [C2]: 'because' } })), 'FAIL');
  const three = closeOf(cancels, cancelStops, { disambiguations: { [C1]: CANCEL_STOP }, reasons: { [C2]: OWNER } });
  check('(iii) close: one row disambiguated, one in the owner words', [verdict(three), ...three.lines.filter((line) => /^(rows present|AC-8|RESULT):/.test(line))], ['PASS', 'rows present: 1 of 2', 'AC-8: met', 'RESULT: PASS']);
  check('(iv) close: two rows name one stop', verdict(closeOf(cancels, cancelStops, { disambiguations: { [C1]: CANCEL_STOP, [C2]: CANCEL_STOP } })), 'FAIL');
  check('(ix) close: a reason handed to plan 46', verdict(closeOf(cancels, cancelStops, { disambiguations: { [C1]: CANCEL_STOP }, reasons: { [C2]: '89.6-46: stage the second dialog for Cancel' } })), 'FAIL');
  const ten = closeOf(cancels, cancelStops, { disambiguations: { [C1]: CANCEL_STOP }, reasons: { [C2]: 'Phase 91: the second dialog opens only after a write' } });
  check('(x) close: a Phase reason passes and leaves AC-8 open', [verdict(ten), ...ten.lines.filter((line) => line.startsWith('AC-8:'))], ['PASS', 'AC-8: open — 1 rows (Phase 91)']);
  const staged = closeOf(cancels, cancelStops, { disambiguations: { [C1]: CANCEL_STOP }, reasons: { [C2]: '89.6-48: stage the second dialog for Cancel' } });
  check('close: a staging reason naming another plan passes and leaves AC-8 open', [verdict(staged), ...staged.lines.filter((line) => line.startsWith('AC-8:'))], ['PASS', 'AC-8: open — 1 rows (89.6-48)']);
  check('close: a disambiguation that is not a stop name', verdict(closeOf(cancels, cancelStops, { disambiguations: { [C1]: 'the first Cancel' }, reasons: { [C2]: OWNER } })), 'FAIL');
  check('close: a disambiguation naming a stop the walk never measured', verdict(closeOf(cancels, cancelStops, { disambiguations: { [C1]: 'R17#9@320x568-dark-200' }, reasons: { [C2]: OWNER } })), 'FAIL');
  const withSave = extractRows([file('src/app/c1.js', 'export const A = () => <Button>Cancel</Button>;'), file('src/app/c2.js', 'export const B = () => <Button>Cancel</Button>;'), file('src/app/s.js', 'export const S = () => <Button>Save</Button>;')], variants);
  check(
    'close: a disambiguation naming a stop that was never a candidate for that row',
    verdict(closeOf(withSave, cancelStops, { disambiguations: { [C1]: CANCEL_STOP, 'src/app/s.js|button|Save': CANCEL_STOP }, reasons: { [C2]: OWNER } })),
    'FAIL',
  );
  // The clean fixture: every row present, nothing red.
  const clean = closeOf(list, surfaceOf(FIXTURE_STOPS), {});
  check('close: the clean fixture', [verdict(clean), ...clean.lines.filter((line) => /^(rows present|AC-8|RESULT):/.test(line))], ['PASS', 'rows present: 4 of 4', 'AC-8: met', 'RESULT: PASS']);
  check('close: a reason for a row its own match credits is stale', verdict(closeOf(list, surfaceOf(FIXTURE_STOPS), { reasons: { 'src/app/a.js|button|Save': OWNER } })), 'FAIL');
  check('close: a disambiguation for a row its own match credits is stale', verdict(closeOf(list, surfaceOf(FIXTURE_STOPS), { disambiguations: { 'src/app/a.js|button|Save': 'R17#3@320x568-dark-200' } })), 'FAIL');
  check('close: a ledger key for a row the list no longer produces', verdict(closeOf(list, surfaceOf(FIXTURE_STOPS), { reasons: { 'src/app/gone.js|button|Gone': OWNER } })), 'FAIL');
  // Red stops and their routes.
  const RING_A = 'src/app/a.js|ring|focus-visible:focus-ring rounded-sm underline';
  const redRow = surfaceOf(FIXTURE_STOPS.map((s) => (s.n === 1 ? { ...s, failures: [{ rule: 'G1-radius', message: 'm' }] } : s)));
  check('close: a red row with no route', verdict(closeOf(list, redRow, {})), 'FAIL');
  check('close: a red row routed by name', verdict(closeOf(list, redRow, { routed: { [RING_A]: '89.6-46: G1 radius at src/app/a.js' } })), 'PASS');
  check('close: a route that names nobody', verdict(closeOf(list, redRow, { routed: { [RING_A]: 'accepted' } })), 'FAIL');
  check('close: a plan 46 route outside the route forms', verdict(closeOf(list, redRow, { routed: { [RING_A]: '89.6-46: tidy it up at src/app/a.js' } })), 'FAIL');
  check('close: one route form per failing rule, joined', verdict(closeOf(list, redRow, { routed: { [RING_A]: '89.6-46: G1 radius at src/app/a.js; 89.6-46: BP-5 scroll padding at src/app/a.js' } })), 'PASS');
  check('close: a joined route with one part outside the forms', verdict(closeOf(list, redRow, { routed: { [RING_A]: '89.6-46: G1 radius at src/app/a.js; and tidy it' } })), 'FAIL');
  check('close: a route to a phase', verdict(closeOf(list, redRow, { routed: { [RING_A]: 'Phase 91: the ring rule for this control' } })), 'PASS');
  check('close: a route whose row is no longer red is stale', verdict(closeOf(list, surfaceOf(FIXTURE_STOPS), { routed: { [RING_A]: '89.6-46: G1 radius at src/app/a.js' } })), 'FAIL');
  const capped = [{ id: 'R17', ms: 1, cells: [{ cell: '320x568-dark-200', walk: 'walk-cap', stops: FIXTURE_STOPS }] }];
  check('close: a walk that hit the cap is never routed', verdict(closeOf(list, capped, { routed: { 'R17|walk': '89.6-46: house ring at src/app/a.js' } })), 'FAIL');
  const exampleStops = (failures) => surfaceOf([...FIXTURE_STOPS.filter((s) => s.n !== 5), stop(5, { tag: 'a', classes: ['text-sm'], text: 'Example label', failures })]);
  const exampleRoute = { routed: { 'R17|a text-sm': '89.6-46: G1 radius at src/example.js' } };
  check('close: a red unmatched stop routed by its unmatched id', verdict(closeOf(list, exampleStops([{ rule: 'G1-radius', message: 'm' }]), exampleRoute)), 'PASS');
  check('close: the same route once the stop is no longer red is stale', verdict(closeOf(list, exampleStops([]), exampleRoute)), 'FAIL');

  // How each cell's walk ended is printed beside its stop count: a cell with no stops says why.
  const walked = joinResults(list, [{ id: 'D25', ms: 10, cells: [{ cell: '320x568-dark-200', walk: 'no-stops', stops: [] }, { cell: '375x667-dark-100', walk: 'left-scope', stops: FIXTURE_STOPS.slice(0, 1) }] }]);
  check('the surface line names how each walk ended', walked.lines.filter((line) => line.startsWith('surface:')), ['surface: D25 stops 0,1 ms 10 walk no-stops,left-scope']);
  // Each date or time input the walk measured is named on a date-inputs: line (D62: read as one stop each).
  const datedJoin = joinResults(list, [{ id: 'D22', ms: 1, cells: [{ cell: '320x568-dark-200', walk: 'enumerated', listed: 2, late: 0, skipped: [], stops: [stop(1, { tag: 'input', type: 'text' }), stop(2, { tag: 'input', type: 'datetime-local' })] }] }]);
  check('a date or time input is named on a date-inputs: line', linesOf(datedJoin.lines, 'date-inputs:'), ['date-inputs: D22 320x568-dark-200 #2 datetime-local']);
  // The enumerating walk (D62): each cell also says how many elements it listed, how many rendered late and how many gave no stop.
  const enumeratedWalk = joinResults(list, [
    { id: 'R16-specific', ms: 10, cells: [{ cell: '320x568-dark-200', walk: 'enumerated', listed: 9, late: 1, skipped: ['div[tablist] returned'], stops: FIXTURE_STOPS.slice(0, 1) }, { cell: '375x667-dark-100', walk: 'closed', listed: 3, late: 0, skipped: [], stops: [] }] },
  ]);
  check('the surface line names the listed, late and skipped counts of an enumerated walk', enumeratedWalk.lines.filter((line) => line.startsWith('surface:')), [
    'surface: R16-specific stops 1,0 ms 10 walk enumerated,closed listed 9,3 late 1,0 skipped 1,0',
  ]);

  check('the mask: an address', mask('Role for a@b.co'), 'Role for [masked]');
  check('the mask: a spaced number', mask('+1 202 555 0123'), '[masked]');
  check('the mask: short numbers stay', mask('320x568-dark-200 radius 13.21'), '320x568-dark-200 radius 13.21');

  if (failures.length > 0) {
    for (const failure of failures) console.log(`SELF-TEST FAIL: ${failure}`);
    return 1;
  }
  console.log('SELF-TEST PASS');
  return 0;
}

// ---------- the command line ----------

function main(argv) {
  const has = (flag) => argv.includes(flag);
  const valueOf = (flag) => {
    const at = argv.indexOf(flag);
    return at === -1 ? undefined : argv[at + 1];
  };
  if (has('--self-test')) return selfTest();
  if (has('--list')) {
    for (const line of listLines(listTree(), { withRows: has('--rows') })) console.log(line);
    return 0;
  }
  if (has('--join')) {
    const dir = valueOf('--results');
    if (!dir) {
      console.error('ring-census: --join needs --results <dir>');
      return 2;
    }
    const joined = joinResults(listTree(), readResults(path.resolve(dir)));
    for (const line of joined.lines) console.log(line);
    if (!has('--close')) return 0;
    const ledgerPath = path.resolve(valueOf('--ledger') ?? path.join(ROOT, 'scripts', 'ring-census-ledger.json'));
    const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    const closed = closeCheck(joined, ledger);
    for (const line of closed.lines) console.log(line);
    return closed.pass ? 0 : 1;
  }
  console.error('usage: ring-census.mjs --list [--rows] | --join --results <dir> [--close [--ledger <file>]] | --self-test');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
