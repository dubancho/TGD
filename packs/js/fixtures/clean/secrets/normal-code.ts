export const tokenType = 'Bearer';
export const passwordMinLength = 12;
export const tokenizer = 'whitespace';
export const secretsManagerRegion = 'us-east-1';
export function isTokenExpired(expiresAt: number): boolean {
  return Date.now() > expiresAt;
}
