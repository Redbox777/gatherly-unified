const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.dirname(require.resolve('react-native-svg/package.json'));
const sourcePath = path.join(packageRoot, 'src/css/css.tsx');
const source = fs.readFileSync(sourcePath, 'utf8');
const start = source.indexOf('function removeSubsets(');
if (start < 0) {
  throw new Error('react-native-svg CSS adapter removeSubsets() was not found');
}
const endMarker = '\n}\n';
const end = source.indexOf(endMarker, start);
if (end < 0) {
  throw new Error('Could not locate the end of react-native-svg removeSubsets()');
}
const original = source.slice(start, end + 2);
if (original.includes('const safeAncestors = new Set<XmlAST>()')) {
  process.stdout.write('react-native-svg subset traversal patch already applied.\\n');
  process.exit(0);
}
if (!original.includes('nodes.includes(ancestor)') || !original.includes('nodes.splice(idx, 1)')) {
  throw new Error('react-native-svg removeSubsets() changed unexpectedly; refusing an unsafe automatic patch');
}
const replacement = `function removeSubsets(nodes: Array<XmlAST | string>): Array<XmlAST | string> {
  const unique = new Set(nodes);
  const descendants = new Set<XmlAST>();
  const safeAncestors = new Set<XmlAST>();

  // Memoize paths so shared branches are traversed only once.
  for (const node of unique) {
    let ancestor = typeof node === 'object' ? node.parent : null;
    const path: XmlAST[] = [];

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
      descendants.add(node as XmlAST);
      for (const item of path) descendants.add(item);
    } else {
      for (const item of path) safeAncestors.add(item);
    }
  }

  return Array.from(unique).filter((node) => !descendants.has(node as XmlAST));
}`;
const updated = source.slice(0, start) + replacement + source.slice(end + 2);
fs.writeFileSync(sourcePath, updated, 'utf8');
process.stdout.write('Applied linear-time ancestor filtering patch to react-native-svg.\\n');
