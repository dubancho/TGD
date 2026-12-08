import { isDynamic, memberName, propertyName, type Rule, source, unwrap } from './ast.js';

const HTML_PROPS = new Set(['innerHTML', 'outerHTML']);
const SANITIZED = /\b(?:sanitize|purify|escapeHtml|escape)\w*\s*\(/i;

export const xss: Rule = {
  id: 'js/xss',
  severity: 'high',
  cwe: 'CWE-79',
  message:
    'Inserts HTML built from variable data (innerHTML, document.write or dangerouslySetInnerHTML): it allows XSS.',
  fix: 'Use textContent or plain JSX ({value}); if you really need HTML, sanitize it: DOMPurify.sanitize(value).',
  visitor: (ctx) => {
    const unsafe = (value: Parameters<typeof isDynamic>[0]) => {
      const v = unwrap(value);
      return !!v && isDynamic(v, ctx) && !SANITIZED.test(source(ctx, v));
    };
    return {
      AssignmentExpression(node) {
        if (HTML_PROPS.has(memberName(node.left as never) ?? '') && unsafe(node.right))
          ctx.report(xss, node);
      },
      CallExpression(node) {
        const name = memberName(node.callee);
        if (name === 'insertAdjacentHTML' && unsafe(node.arguments[1])) ctx.report(xss, node);
        if (
          (name === 'write' || name === 'writeln') &&
          /^document\b/.test(source(ctx, node.callee)) &&
          unsafe(node.arguments[0])
        )
          ctx.report(xss, node);
      },
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'dangerouslySetInnerHTML')
          return;
        if (node.value?.type !== 'JSXExpressionContainer') return;
        const obj = unwrap(
          node.value.expression.type === 'JSXEmptyExpression' ? null : node.value.expression,
        );
        if (obj?.type !== 'ObjectExpression') return;
        for (const p of obj.properties)
          if (p.type === 'Property' && propertyName(p.key) === '__html' && unsafe(p.value))
            ctx.report(xss, node);
      },
    };
  },
};
