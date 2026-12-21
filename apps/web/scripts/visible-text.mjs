import { parseSync } from 'vite';

const visible = /^(?:alt|aria-label|aria-description|placeholder|title|.*[Ll]abel|tooltip|description)$/;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const icon = /^(?:M3Icon|M3eIcon|m3e-icon)$/;

function hasCopy(node) {
  switch (node?.type) {
    case 'Literal':
      return typeof node.value === 'string' && Boolean(node.value.trim());
    case 'TemplateLiteral':
      return node.quasis.some(({ value }) => value.cooked?.trim()) || node.expressions.some(hasCopy);
    case 'ConditionalExpression':
      return hasCopy(node.consequent) || hasCopy(node.alternate);
    case 'LogicalExpression':
      return hasCopy(node.right) || (node.operator !== '&&' && hasCopy(node.left));
    case 'BinaryExpression':
      return node.operator === '+' && (hasCopy(node.left) || hasCopy(node.right));
    case 'JSXExpressionContainer':
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
      return hasCopy(node.expression);
    default:
      return false;
  }
}

// Parse the same TSX as the production build. Keep source offsets for diagnostics.
export function inlineCopyOffsets(file, source) {
  const { program, errors } = parseSync(file, source);
  if (errors.length) throw new Error(`${file} ${errors.map((error) => error.message).join('\n')}`);
  const offsets = [];
  function visit(node, parent) {
    if (!node?.type) return;
    const attr =
      node.type === 'JSXAttribute' ? node.name.name : node.type === 'Property' ? (node.key.name ?? node.key.value) : '';
    const children = parent?.type === 'JSXElement' || parent?.type === 'JSXFragment';
    const content =
      node.type === 'JSXText' ? Boolean(node.value.trim()) : node.type === 'JSXExpressionContainer' && hasCopy(node);
    const text = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : '';
    const callee = node.type === 'CallExpression' ? source.slice(node.callee.start, node.callee.end) : '';
    if (
      (children && content && !icon.test(parent.openingElement?.name.name)) ||
      (visible.test(attr) && attr !== 'floatLabel' && hasCopy(node.value)) ||
      (typeof text === 'string' && cjk.test(text)) ||
      (/^(?:showSnackbar|setError)$|\.(?:fillText|strokeText)$/.test(callee) && hasCopy(node.arguments[0]))
    ) {
      offsets.push(node.start);
      return;
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) visit(item, node);
      } else if (child && typeof child === 'object') visit(child, node);
    }
  }
  visit(program);
  return offsets;
}
