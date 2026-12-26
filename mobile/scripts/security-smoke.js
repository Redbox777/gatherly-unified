const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const svgCssSource = path.join(
  path.dirname(require.resolve('react-native-svg/package.json')),
  'src/css/css.tsx'
);
const backupPluginPath = path.join(__dirname, '..', 'withMavikaBackupRules.js');
const backupPluginSource = fs.readFileSync(backupPluginPath, 'utf8');
for (const requiredRule of [
  'android:fullBackupContent',
  'android:dataExtractionRules',
  'domain="database" path="RKStorage"',
  'domain="sharedpref" path="SecureStore"',
  '<device-transfer>',
]) {
  assert(backupPluginSource.includes(requiredRule), `MAVIKA backup exclusion rule is missing: ${requiredRule}`);
}

const source = fs.readFileSync(svgCssSource, 'utf8');
assert(
  source.includes('const unique = new Set(nodes)') &&
    source.includes('const safeAncestors = new Set<XmlAST>()') || source.includes('const safeAncestors = new Set<XmlAST>();'),
  'react-native-svg CSS adapter security patch was not applied'
);

async function main() {
const { default: cssSelect } = await import('css-select');
const fingerprintModule = await import('@expo/fingerprint');
const fingerprint = await fingerprintModule.createFingerprintAsync(process.cwd());
assert.equal(typeof fingerprint.hash, 'string', 'Expo fingerprint generation failed with patched minimatch');
assert(fingerprint.hash.length > 0, 'Expo fingerprint hash is empty');
const root = { tag: 'svg', props: {}, parent: null, children: [] };
const circle = {
  tag: 'circle',
  props: { id: 'mavika-security-smoke' },
  parent: root,
  children: [],
};
root.children.push(circle);

const adapter = {
  isTag: (node) => typeof node === 'object' && node !== null,
  getParent: (node) => (typeof node === 'object' && node.parent) || null,
  getChildren: (node) => (typeof node === 'object' && node.children) || [],
  getSiblings: (node) => (node.parent && node.parent.children) || [],
  getName: (node) => node.tag,
  getText: () => '',
  getAttributeValue: (node, name) => node.props[name] ?? null,
  hasAttrib: (node, name) => Object.prototype.hasOwnProperty.call(node.props, name),
  removeSubsets: (nodes) => {
    const unique = new Set(nodes);
    const descendants = new Set();
    const safeAncestors = new Set();
    for (const node of unique) {
      let ancestor = typeof node === 'object' ? node.parent : null;
      const path = [];
      while (
        ancestor &&
        !unique.has(ancestor) &&
        !descendants.has(ancestor) &&
        !safeAncestors.has(ancestor)
      ) {
        path.push(ancestor);
        ancestor = ancestor.parent;
      }
      if (ancestor && (unique.has(ancestor) || descendants.has(ancestor))) {
        descendants.add(node);
        for (const item of path) descendants.add(item);
      } else {
        for (const item of path) safeAncestors.add(item);
      }
    }
    return Array.from(unique).filter((node) => !descendants.has(node));
  },
  existsOne: (predicate, nodes) =>
    nodes.some((node) =>
      typeof node === 'object' &&
      (predicate(node) || adapter.existsOne(predicate, node.children))
    ),
  findOne: (predicate, nodes) => {
    for (const node of nodes) {
      if (typeof node !== 'object') continue;
      if (predicate(node)) return node;
      const nested = adapter.findOne(predicate, node.children);
      if (nested) return nested;
    }
    return null;
  },
  findAll: (predicate, nodes, result = []) => {
    for (const node of nodes) {
      if (typeof node !== 'object') continue;
      if (predicate(node)) result.push(node);
      if (node.children.length) adapter.findAll(predicate, node.children, result);
    }
    return result;
  },
};

const selected = cssSelect('circle#mavika-security-smoke', root, {
  xmlMode: true,
  adapter,
});
assert.equal(selected.length, 1, 'css-select 7 custom adapter query failed');
assert.equal(selected[0], circle, 'css-select returned the wrong SVG node');

const deepRoot = { tag: 'svg', props: {}, parent: null, children: [] };
let parent = deepRoot;
for (let i = 0; i < 120; i++) {
  const child = { tag: 'g', props: {}, parent, children: [] };
  parent.children.push(child);
  parent = child;
}
const leaf = {
  tag: 'circle',
  props: { id: 'deep-leaf' },
  parent,
  children: [],
};
parent.children.push(leaf);
const deepResult = cssSelect('#deep-leaf', deepRoot, { xmlMode: true, adapter });
assert.equal(deepResult.length, 1, 'deep SVG tree selector traversal failed');

const subsetResult = adapter.removeSubsets([deepRoot, parent, leaf, parent, leaf]);
assert.deepEqual(subsetResult, [deepRoot], 'ancestor filtering or duplicate removal failed');

process.stdout.write('SVG selector security smoke test passed.\\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

assert(backupPluginSource.includes('mavika-attachments'), "Android backup rules must exclude app-owned encrypted attachment files.");
