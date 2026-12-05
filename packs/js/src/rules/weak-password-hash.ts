import type { Argument, Expression } from 'oxc-parser';
import {
  isStringLiteral,
  memberName,
  type Rule,
  resolveCallee,
  type ScanContext,
  source,
  unwrap,
} from './ast.js';

const WEAK = /^(?:md5|sha1|sha-1|md4)$/i;
const PASSWORD = /pass(?:word|wd|phrase)?|pwd|contrase/i;
/** Paquetes que exportan una función de hash débil por defecto. */
const WEAK_PACKAGES = new Set([
  'md5',
  'sha1',
  'js-md5',
  'js-sha1',
  'crypto-js/md5',
  'crypto-js/sha1',
  'blueimp-md5',
]);

const isWeakCreateHash = (
  node: Expression | Argument | null | undefined,
  ctx: ScanContext,
): boolean => {
  const n = unwrap(node);
  if (n?.type !== 'CallExpression') return false;
  const target = resolveCallee(n, ctx);
  const isCreateHash =
    target?.module === 'crypto'
      ? target.name === 'createHash'
      : memberName(n.callee) === 'createHash';
  const alg = unwrap(n.arguments[0]);
  return isCreateHash && isStringLiteral(alg) && WEAK.test(alg.value);
};

export const weakPasswordHash: Rule = {
  id: 'js/weak-password-hash',
  severity: 'high',
  cwe: 'CWE-916',
  message:
    'Usa MD5 o SHA1 para una contraseña: esos hashes se rompen por fuerza bruta en segundos.',
  fix: 'Usa un hash lento con sal: await bcrypt.hash(password, 12) o crypto.scrypt(password, salt, 64).',
  visitor: (ctx) => {
    const weakVars = new Set<string>();
    const pw = (node: Expression | Argument | null | undefined) => {
      const n = unwrap(node);
      return !!n && PASSWORD.test(source(ctx, n));
    };
    return {
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier' || !node.init) return;
        if (isWeakCreateHash(node.init, ctx)) weakVars.add(node.id.name);
        // `const passwordHash = createHash('md5').update(x).digest('hex')`
        if (
          PASSWORD.test(node.id.name) &&
          /createHash\(\s*['"`](?:md5|sha-?1|md4)['"`]/i.test(source(ctx, node.init))
        )
          ctx.report(weakPasswordHash, node);
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);
        // createHash('md5').update(password) o h.update(password)
        if (
          memberName(callee) === 'update' &&
          callee?.type === 'MemberExpression' &&
          pw(node.arguments[0])
        ) {
          const obj = unwrap(callee.object);
          if (isWeakCreateHash(obj, ctx) || (obj?.type === 'Identifier' && weakVars.has(obj.name)))
            return ctx.report(weakPasswordHash, node);
        }
        // md5(password), CryptoJS.MD5(password)
        const target = resolveCallee(node, ctx);
        const weakLib =
          (target && WEAK_PACKAGES.has(target.module)) ||
          (target?.module === 'crypto-js' && /^(?:MD5|SHA1)$/.test(target.name));
        if (weakLib && pw(node.arguments[0])) ctx.report(weakPasswordHash, node);
      },
    };
  },
};
