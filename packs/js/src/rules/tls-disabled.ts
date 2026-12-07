import { memberName, propertyName, type Rule, source, unwrap } from './ast.js';

const OPTIONS = new Set(['rejectUnauthorized', 'strictSSL']);
const ENV =
  /^process\.env(?:\.NODE_TLS_REJECT_UNAUTHORIZED|\[\s*['"`]NODE_TLS_REJECT_UNAUTHORIZED['"`]\s*\])$/;

const isOff = (value: Parameters<typeof unwrap>[0]) => {
  const v = unwrap(value);
  return v?.type === 'Literal' && (v.value === false || v.value === 0 || v.value === '0');
};

export const tlsDisabled: Rule = {
  id: 'js/tls-disabled',
  severity: 'high',
  cwe: 'CWE-295',
  message:
    'Desactiva la verificación de certificados TLS: cualquiera en la red puede interceptar la conexión.',
  fix: "No la desactives. Si el servidor usa una CA propia, pásala: { ca: fs.readFileSync('ca.pem') } o NODE_EXTRA_CA_CERTS=ca.pem.",
  visitor: (ctx) => ({
    Property(node) {
      if (
        node.kind === 'init' &&
        OPTIONS.has(propertyName(node.key) ?? '') &&
        isOff(node.value as never)
      )
        ctx.report(tlsDisabled, node);
    },
    AssignmentExpression(node) {
      const left = node.left;
      const isEnv =
        left.type === 'MemberExpression' && ENV.test(source(ctx, left).replace(/\s+/g, ''));
      const isOption = OPTIONS.has(memberName(left as never) ?? '');
      if ((isEnv || isOption) && isOff(node.right)) ctx.report(tlsDisabled, node);
    },
  }),
};
