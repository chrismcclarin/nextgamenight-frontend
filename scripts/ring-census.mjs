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
//   (2) button: the static Button rows whose key is the stop's accessible name and whose
//       narrowing tokens are all in the stop's class list. One row: credited. More: ambiguous.
//   (3) checkbox: the checkbox rows whose key is the stop's aria-label, id or name.
// A red line is printed per failed rule per credited row id; a stop that credited no row uses the
// id <surface id>|<masked label>.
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
          if (!rows.has(id)) rows.set(id, { id, path: file, kind: 'ring', key });
        }
      } else if (ts.isTemplateExpression(node)) {
        const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
        if (parts.some(holdsRingToken)) addDynamic(file, 'ring', counters);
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
            if (!before) rows.set(id, { id, path: file, kind: 'button', key, narrowing: [...new Set(narrowing)] });
            else before.narrowing = before.narrowing.filter((token) => narrowing.includes(token));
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
  const ringRows = staticRows.filter((row) => row.kind === 'ring').map((row) => ({ row, key: row.key.map(mask) }));
  const buttonRows = staticRows.filter((row) => row.kind === 'button').map((row) => ({ row, key: mask(row.key), narrowing: row.narrowing.map(mask) }));
  const checkboxRows = staticRows.filter((row) => row.kind === 'checkbox').map((row) => ({ row, key: mask(row.key) }));

  const present = new Set();
  const red = new Map(); // "id rule cell" -> true
  const ambiguous = []; // { stop, kind, ids }
  const unmatched = new Map(); // line -> count
  const unreached = [];
  const walkLines = [];
  const g2Skipped = [];
  const stopLines = new Map(); // "surface|label|rule" -> { cells, sample }
  let stopsMeasured = 0;
  let msTotal = 0;

  for (const surface of surfaces) {
    const id = String(surface.id ?? '?');
    if (surface.unreached) {
      unreached.push(`unreached: ${id} ${surface.unreached}`);
      continue;
    }
    if (surface.broke) unreached.push(`unreached: ${id} broke: ${String(surface.broke).slice(0, 200)}`);
    const cells = Array.isArray(surface.cells) ? surface.cells : [];
    walkLines.push(`surface: ${id} stops ${cells.map((cell) => (cell.stops ?? []).length).join(',') || 'none'} ms ${surface.ms ?? '?'}`);
    msTotal += Number(surface.ms) || 0;
    for (const cell of cells) {
      if (cell.walk === 'walk-cap') red.set(`${id}|walk ${'walk-cap'} ${cell.cell}`, { id: `${id}|walk`, rule: 'walk-cap', cell: cell.cell });
      for (const stop of cell.stops ?? []) {
        stopsMeasured += 1;
        const name = stopName(id, stop, cell.cell);
        const classes = new Set(stop.ringHostClasses ?? stop.classes ?? []);
        const ownClasses = new Set(stop.classes ?? []);
        const credited = [];

        // (1) ring rows: every key token in the class list, maximal keys only.
        let ringCandidates = ringRows.filter((candidate) => candidate.key.every((token) => classes.has(token)));
        ringCandidates = ringCandidates.filter(
          (candidate) => !ringCandidates.some((other) => other !== candidate && other.key.length > candidate.key.length && candidate.key.every((token) => other.key.includes(token))),
        );
        if (ringCandidates.length === 1) credited.push(ringCandidates[0].row.id);
        else if (ringCandidates.length > 1) ambiguous.push({ stop: name, kind: 'ring', ids: ringCandidates.map((candidate) => candidate.row.id) });

        // (2) button rows: the accessible name, narrowed by the row's tokens.
        const label = labelOf(stop);
        if (label !== '') {
          const buttonCandidates = buttonRows.filter((candidate) => candidate.key === label && candidate.narrowing.every((token) => ownClasses.has(token)));
          if (buttonCandidates.length === 1) credited.push(buttonCandidates[0].row.id);
          else if (buttonCandidates.length > 1) ambiguous.push({ stop: name, kind: 'button', ids: buttonCandidates.map((candidate) => candidate.row.id) });
        }

        // (3) checkbox rows: the aria-label, id or name.
        if (stop.kind === 'checkbox' || stop.type === 'checkbox') {
          const names = [stop.ariaLabel, stop.id, stop.name].filter(Boolean).map(collapse);
          const checkboxCandidates = checkboxRows.filter((candidate) => names.includes(candidate.key));
          if (checkboxCandidates.length === 1) credited.push(checkboxCandidates[0].row.id);
          else if (checkboxCandidates.length > 1) ambiguous.push({ stop: name, kind: 'checkbox', ids: checkboxCandidates.map((candidate) => candidate.row.id) });
        }

        for (const rowId of credited) present.add(rowId);
        // Unmatched: no row of any kind was a candidate (an ambiguous stop is listed as ambiguous).
        if (credited.length === 0 && !ambiguous.some((entry) => entry.stop === name)) {
          const line = `unmatched: ${id} ${stop.tag ?? '?'} ${label || '(no label)'} ${[...ownClasses].slice(0, 4).join(' ')}`.trimEnd();
          unmatched.set(line, (unmatched.get(line) ?? 0) + 1);
        }

        // (5) red lines: one per failed rule per credited row id, or the unmatched id.
        const ids = credited.length > 0 ? credited : [`${id}|${label || '(no label)'}`];
        for (const failure of stop.failures ?? []) {
          // Rule 10's G2 covers standalone text controls only: an icon-only control (a kebab, a
          // close X) and a link inside a sentence are named and not held to it.
          if (failure.rule === 'G2' && (stop.textInk === false || stop.inProse === true)) {
            g2Skipped.push(`g2-skipped: ${name} ${stop.textInk === false ? 'icon-only' : 'in-prose'}`);
            continue;
          }
          for (const rowId of ids) red.set(`${rowId} ${failure.rule} ${cell.cell}`, { id: rowId, rule: failure.rule, cell: cell.cell });
          const key = `${id}|${stop.tag}|${label}|${failure.rule}`;
          const entry = stopLines.get(key) ?? { surface: id, tag: stop.tag, label, rule: failure.rule, cells: [], sample: stop, first: name };
          entry.cells.push(cell.cell);
          stopLines.set(key, entry);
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
  for (const entry of stopLines.values()) lines.push(`stop: ${entry.first} ${entry.rule} in ${[...new Set(entry.cells)].length} cells | ${entry.tag} "${entry.label}" | ${numbersOf(entry.sample)}`);
  lines.push(...g2Skipped);
  lines.push(...unreached);
  for (const [line, count] of unmatched) lines.push(count > 1 ? `${line} (x${count})` : line);
  const seenAmbiguous = new Set();
  for (const entry of ambiguous) {
    // One line per stop of the first cell that showed it; the close check reads them all.
    const key = `${entry.stop.replace(/@.*$/, '')}|${entry.ids.join(';')}`;
    if (seenAmbiguous.has(key)) continue;
    seenAmbiguous.add(key);
    lines.push(`ambiguous: ${entry.stop} ${entry.ids.join(' ; ')}`);
  }
  for (const rowId of missing) lines.push(`missing: ${rowId}`);
  lines.push(...dynamicLines(list));
  return { lines, present, missing, red: [...red.values()], ambiguous, staticRows };
}

/** The numbers of one stop, for a stop: line. */
function numbersOf(stop) {
  if (stop.notHouse) return `NOT THE HOUSE RING: ${String(stop.notHouse).replace(/\s+/g, ' ').slice(0, 160)}`;
  if (stop.kind === 'checkbox') return `checkbox outline-style ${stop.outlineStyle ?? '?'} box-shadow ${String(stop.boxShadow ?? '?').slice(0, 60)}`;
  const i = stop.inkToRing;
  const clip = stop.clippedBy ? `${String(stop.clippedBy.by).slice(0, 70)} ${JSON.stringify(stop.clippedBy.over)}` : 'null';
  return `radius ${stop.radius} ringRadius ${stop.ringRadius} ratio ${stop.ratio} bandRatio ${stop.bandRatio} inkToRing L${i?.left} R${i?.right} clippedBy ${clip}`;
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
    ['red: src/app/a.js|ring|focus-visible:focus-ring rounded-sm underline G1-radius 320x568-dark-200', 'red: R17|Nobody lists me cut 320x568-dark-200'],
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
    ['ambiguous: R17#1@320x568-dark-200 src/app/one.js|ring|focus-visible:focus-ring rounded-sm ; src/app/two.js|ring|focus-visible:focus-ring rounded-sm'],
  );
  // (vii) a bare literal and a longer one that contains it: only the longer one is credited.
  const nested = extractRows([file('src/app/bare.js', "const a = 'focus-visible:focus-ring';"), file('src/app/long.js', "const b = 'underline focus-visible:focus-ring';")], variants);
  const nestedJoin = joinResults(nested, surfaceOf([stop(1, { tag: 'a', classes: ['underline', 'focus-visible:focus-ring'], text: 'x' })]));
  check('(vii) a strict subset key is dropped', [nestedJoin.lines[0], [...nestedJoin.present]], ['rows present: 1 of 2', ['src/app/long.js|ring|focus-visible:focus-ring underline']]);
  // (i) two files with a static Cancel Button and one Cancel stop.
  const cancels = extractRows([file('src/app/c1.js', 'export const A = () => <Button>Cancel</Button>;'), file('src/app/c2.js', 'export const B = () => <Button>Cancel</Button>;')], variants);
  const cancelStops = surfaceOf([stop(1, { classes: ['btn', 'btn-primary'], text: 'Cancel' })]);
  const cancelJoin = joinResults(cancels, cancelStops);
  check('(i) two Cancel rows, one Cancel stop', [cancelJoin.lines[0], linesOf(cancelJoin.lines, 'ambiguous:').length], ['rows present: 0 of 2', 1]);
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
      'red: R17|Role for [masked] cut 320x568-dark-200',
      'red: R17|[masked] G1-radius 320x568-dark-200',
    ],
  );
  check('rule (6): the ids the close check reads', rawJoin.red.map((entry) => entry.id), ['R17|Role for [masked]', 'R17|[masked]']);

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
    ['g2-skipped: R17#1@320x568-dark-200 icon-only', 'g2-skipped: R17#2@320x568-dark-200 in-prose', 'red: R17|Remove G2 320x568-dark-200'],
  );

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
    return 0;
  }
  console.error('usage: ring-census.mjs --list [--rows] | --join --results <dir> | --self-test');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
