import { Document, isScalar, parseDocument, Scalar } from 'yaml';
import { adaptNewlines, patchSource } from './edit.ts';
import type { Diagnostic } from './types.ts';

export type YamlScalarValue = string | number | boolean | null;
export type YamlSourceDocument = ReturnType<typeof parseYamlSource>;

export function parseYamlSource(source: string) {
  const document = parseDocument(source, { keepSourceTokens: true });
  const issue = (entry: { message: string; code: string; linePos?: { line: number }[] }, severity: Diagnostic['severity']): Diagnostic =>
    ({ severity, message: entry.message, code: entry.code, line: entry.linePos?.[0]?.line });
  return {
    source,
    document,
    diagnostics: [...document.errors.map(error => issue(error, 'error')), ...document.warnings.map(warning => issue(warning, 'warning'))],
  };
}

function renderScalar(node: Scalar, value: YamlScalarValue): string {
  const replacement = new Scalar(value);
  if (typeof value === 'string') {
    const block = node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED;
    replacement.type = !block && /[\r\n]/.test(value) ? Scalar.QUOTE_DOUBLE : node.type;
  }
  const wrapper = new Document({ value: replacement });
  return wrapper.toString({ lineWidth: 0 }).slice('value: '.length).replace(/\n$/, '');
}

/**
 * Edits one existing scalar and preserves the rest of the original YAML,
 * including comments, anchors and map ordering. Aliases are separate nodes.
 */
export function setYamlScalar(source: string, path: readonly (string | number)[], value: YamlScalarValue): string {
  const { document, diagnostics } = parseYamlSource(source);
  if (diagnostics.some(diagnostic => diagnostic.severity === 'error')) throw new Error('Repair YAML syntax before making structured edits.');
  const node = document.getIn(path, true);
  if (!isScalar(node) || !node.range || !node.srcToken) throw new Error('The YAML path does not identify a scalar with source.');
  if (node.value === value) return source;
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Use a finite YAML number.');

  const [start, end] = node.range;
  const token = node.srcToken;
  let text = renderScalar(node, value);
  if (token.type === 'block-scalar') {
    const header = token.props[0];
    if (header.type !== 'block-scalar-header') throw new Error('YAML block scalar is missing its source header.');
    const bodyStart = token.offset + header.source.length;
    const afterHeader = source.slice(bodyStart, end - token.source.length);
    const newline = afterHeader.match(/\r\n|\n|\r/)?.[0] ?? '\n';
    const split = text.indexOf('\n');
    if (split !== -1) {
      const body = text.slice(split + 1).replace(/^(?=\S|[ \t])/gm, ' '.repeat(token.indent));
      text = text.slice(0, split) + afterHeader + adaptNewlines(body, newline) + newline;
    } else {
      text += afterHeader;
    }
    if (!afterHeader.endsWith(newline) && split === -1 && end < source.length) text += newline;
  }

  const result = patchSource(source, [{ start, end, text }]);
  const updated = parseYamlSource(result);
  if (updated.diagnostics.some(diagnostic => diagnostic.severity === 'error') || updated.document.getIn(path) !== value) {
    throw new Error('This scalar value cannot be represented safely with the current YAML layout.');
  }
  return result;
}
